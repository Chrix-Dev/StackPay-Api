import {
  Injectable,
  NotFoundException,
  BadRequestException,
} from '@nestjs/common';
import {
  Incident,
  IncidentSeverity,
  IncidentStatus,
  IncidentType,
  TimelineSource,
} from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { AuditLogService } from '../common/audit-log.service';
import { NotificationsService } from '../notifications/notifications.service';
import { serializePaymentRecord } from '../ingestion/payment-normalizer.util';
import { QueryIncidentsDto } from './dto/query-incidents.dto';
import { SnoozeIncidentDto } from './dto/snooze-incident.dto';
import { ResolveIncidentDto } from './dto/resolve-incident.dto';

const ACTIVE_INCIDENT_STATUSES: IncidentStatus[] = [
  IncidentStatus.OPEN,
  IncidentStatus.INVESTIGATING,
  IncidentStatus.SNOOZED,
];

export interface OpenIncidentInput {
  workspaceId: string;
  paymentId?: string | null;
  expectedPaymentId?: string | null;
  providerReference: string;
  type: IncidentType;
  severity: IncidentSeverity;
  title: string;
  description: string;
  evidence: Record<string, any>;
}

@Injectable()
export class IncidentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditLog: AuditLogService,
    private readonly notificationsService?: NotificationsService,
  ) {}

  private serializeIncident<T extends { payment?: { amountMinor: bigint } | null }>(
    incident: T,
  ): T {
    if (!incident.payment) return incident;
    return {
      ...incident,
      payment: serializePaymentRecord(incident.payment),
    };
  }

  /**
   * Idempotently opens a new incident or updates the evidence on an existing active one.
   * Guaranteed deduplicated by both application query and PostgreSQL partial unique index
   * `Incident_open_dedup_idx`.
   */
  async openOrUpdateIncident(
    input: OpenIncidentInput,
  ): Promise<{ created: boolean; incident: Incident }> {
    const existing = await this.prisma.incident.findFirst({
      where: {
        workspaceId: input.workspaceId,
        providerReference: input.providerReference,
        type: input.type,
        status: { in: ACTIVE_INCIDENT_STATUSES },
      },
    });

    if (existing) {
      const updated = await this.prisma.incident.update({
        where: { id: existing.id },
        data: {
          paymentId: input.paymentId ?? existing.paymentId,
          expectedPaymentId: input.expectedPaymentId ?? existing.expectedPaymentId,
          severity: input.severity,
          title: input.title,
          description: input.description,
          evidence: input.evidence,
        },
      });
      return { created: false, incident: updated };
    }

    let created: Incident;
    try {
      created = await this.prisma.incident.create({
        data: {
          workspaceId: input.workspaceId,
          paymentId: input.paymentId ?? null,
          expectedPaymentId: input.expectedPaymentId ?? null,
          providerReference: input.providerReference,
          type: input.type,
          severity: input.severity,
          status: IncidentStatus.OPEN,
          title: input.title,
          description: input.description,
          evidence: input.evidence,
        },
      });
    } catch (error: any) {
      // Handle concurrent race caught by PostgreSQL partial unique index Incident_open_dedup_idx
      if (error?.code === 'P2002') {
        const raced = await this.prisma.incident.findFirst({
          where: {
            workspaceId: input.workspaceId,
            providerReference: input.providerReference,
            type: input.type,
            status: { in: ACTIVE_INCIDENT_STATUSES },
          },
        });
        if (raced) {
          return { created: false, incident: raced };
        }
      }
      throw error;
    }

    if (created.paymentId) {
      await this.prisma.paymentTimelineEvent.upsert({
        where: {
          paymentId_dedupKey: {
            paymentId: created.paymentId,
            dedupKey: `INCIDENT_OPENED:${created.id}`,
          },
        },
        create: {
          workspaceId: input.workspaceId,
          paymentId: created.paymentId,
          source: TimelineSource.RECONCILIATION_ENGINE,
          eventType: `incident.${input.type.toLowerCase()}`,
          summary: `Incident opened (${input.severity}): ${input.title}`,
          evidence: { incidentId: created.id, ...input.evidence },
          dedupKey: `INCIDENT_OPENED:${created.id}`,
          occurredAt: created.createdAt,
        },
        update: {},
      });
    }

    if (this.notificationsService) {
      await this.notificationsService
        .enqueueIncidentAlert(created, 'incident.opened')
        .catch(() => undefined);
    }

    return { created: true, incident: created };
  }

  async listIncidents(workspaceId: string, query: QueryIncidentsDto) {
    const limit = Math.min(Math.max(query.limit ?? 20, 1), 100);

    const where: Record<string, any> = { workspaceId };
    if (query.status) where.status = query.status;
    if (query.severity) where.severity = query.severity;
    if (query.type) where.type = query.type;
    if (query.assignedToDeveloperId) {
      where.assignedToDeveloperId = query.assignedToDeveloperId;
    }
    if (query.reference) {
      where.providerReference = query.reference.trim();
    }

    const rows = await this.prisma.incident.findMany({
      where,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit + 1,
      ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
      include: {
        payment: {
          select: {
            id: true,
            providerReference: true,
            amountMinor: true,
            currency: true,
            providerStatus: true,
            applicationStatus: true,
            environment: true,
          },
        },
        assignedTo: {
          select: { id: true, email: true, firstName: true, lastName: true },
        },
      },
    });

    const hasMore = rows.length > limit;
    const items = hasMore ? rows.slice(0, limit) : rows;
    const nextCursor = hasMore ? items[items.length - 1].id : null;

    return {
      data: items.map((item) => this.serializeIncident(item)),
      meta: { limit, hasMore, nextCursor },
    };
  }

  async getSummary(workspaceId: string) {
    const [open, investigating, snoozed, resolved, criticalOpen, highOpen] =
      await Promise.all([
        this.prisma.incident.count({
          where: { workspaceId, status: IncidentStatus.OPEN },
        }),
        this.prisma.incident.count({
          where: { workspaceId, status: IncidentStatus.INVESTIGATING },
        }),
        this.prisma.incident.count({
          where: { workspaceId, status: IncidentStatus.SNOOZED },
        }),
        this.prisma.incident.count({
          where: { workspaceId, status: IncidentStatus.RESOLVED },
        }),
        this.prisma.incident.count({
          where: {
            workspaceId,
            status: { in: ACTIVE_INCIDENT_STATUSES },
            severity: IncidentSeverity.CRITICAL,
          },
        }),
        this.prisma.incident.count({
          where: {
            workspaceId,
            status: { in: ACTIVE_INCIDENT_STATUSES },
            severity: IncidentSeverity.HIGH,
          },
        }),
      ]);

    return {
      workspaceId,
      byStatus: { open, investigating, snoozed, resolved },
      activeTotal: open + investigating + snoozed,
      activeBySeverity: { critical: criticalOpen, high: highOpen },
    };
  }

  async getIncidentDetail(workspaceId: string, incidentId: string) {
    const incident = await this.prisma.incident.findFirst({
      where: { id: incidentId, workspaceId },
      include: {
        payment: {
          include: {
            timelineEvents: {
              orderBy: [{ occurredAt: 'asc' }, { createdAt: 'asc' }],
            },
          },
        },
        assignedTo: {
          select: { id: true, email: true, firstName: true, lastName: true },
        },
        resolvedBy: {
          select: { id: true, email: true, firstName: true, lastName: true },
        },
      },
    });

    if (!incident) {
      throw new NotFoundException('Incident not found');
    }

    return this.serializeIncident(incident);
  }

  private async appendUserTimelineEvent(
    workspaceId: string,
    paymentId: string | null,
    eventType: string,
    summary: string,
    evidence: Record<string, any>,
  ) {
    if (!paymentId) return;
    await this.prisma.paymentTimelineEvent.create({
      data: {
        workspaceId,
        paymentId,
        source: TimelineSource.USER_ACTION,
        eventType,
        summary,
        evidence,
        occurredAt: new Date(),
      },
    });
  }

  async markInvestigating(
    workspaceId: string,
    actorDeveloperId: string,
    incidentId: string,
  ) {
    const incident = await this.prisma.incident.findFirst({
      where: { id: incidentId, workspaceId },
    });

    if (!incident) throw new NotFoundException('Incident not found');
    if (incident.status === IncidentStatus.RESOLVED) {
      throw new BadRequestException('Cannot investigate an already resolved incident');
    }

    const updated = await this.prisma.incident.update({
      where: { id: incident.id },
      data: {
        status: IncidentStatus.INVESTIGATING,
        assignedToDeveloperId: incident.assignedToDeveloperId ?? actorDeveloperId,
        snoozedUntil: null,
      },
    });

    await this.appendUserTimelineEvent(
      workspaceId,
      incident.paymentId,
      'incident.investigating',
      `Incident ${incident.id} marked as INVESTIGATING`,
      { incidentId: incident.id, actorDeveloperId },
    );

    await this.auditLog.log(
      actorDeveloperId,
      'INCIDENT_INVESTIGATING',
      { incidentId: incident.id },
      { workspaceId, resourceType: 'Incident', resourceId: incident.id },
    );

    return updated;
  }

  async assignIncident(
    workspaceId: string,
    actorDeveloperId: string,
    incidentId: string,
    assigneeDeveloperId?: string | null,
  ) {
    const incident = await this.prisma.incident.findFirst({
      where: { id: incidentId, workspaceId },
    });

    if (!incident) throw new NotFoundException('Incident not found');

    if (assigneeDeveloperId) {
      const membership = await this.prisma.workspaceMember.findUnique({
        where: {
          workspaceId_developerId: {
            workspaceId,
            developerId: assigneeDeveloperId,
          },
        },
      });
      if (!membership) {
        throw new BadRequestException(
          'Assignee must be an active member of this workspace',
        );
      }
    }

    const updated = await this.prisma.incident.update({
      where: { id: incident.id },
      data: { assignedToDeveloperId: assigneeDeveloperId ?? null },
    });

    await this.appendUserTimelineEvent(
      workspaceId,
      incident.paymentId,
      'incident.assigned',
      assigneeDeveloperId
        ? `Incident ${incident.id} assigned to member ${assigneeDeveloperId}`
        : `Incident ${incident.id} unassigned`,
      { incidentId: incident.id, actorDeveloperId, assigneeDeveloperId: assigneeDeveloperId ?? null },
    );

    await this.auditLog.log(
      actorDeveloperId,
      'INCIDENT_ASSIGNED',
      { incidentId: incident.id, assigneeDeveloperId: assigneeDeveloperId ?? null },
      { workspaceId, resourceType: 'Incident', resourceId: incident.id },
    );

    return updated;
  }

  async snoozeIncident(
    workspaceId: string,
    actorDeveloperId: string,
    incidentId: string,
    dto: SnoozeIncidentDto,
  ) {
    const incident = await this.prisma.incident.findFirst({
      where: { id: incidentId, workspaceId },
    });

    if (!incident) throw new NotFoundException('Incident not found');
    if (incident.status === IncidentStatus.RESOLVED) {
      throw new BadRequestException('Cannot snooze a resolved incident');
    }

    const snoozedUntil = new Date(dto.snoozedUntil);
    if (Number.isNaN(snoozedUntil.getTime()) || snoozedUntil <= new Date()) {
      throw new BadRequestException('snoozedUntil must be a valid future UTC timestamp');
    }

    const updated = await this.prisma.incident.update({
      where: { id: incident.id },
      data: {
        status: IncidentStatus.SNOOZED,
        snoozedUntil,
      },
    });

    await this.appendUserTimelineEvent(
      workspaceId,
      incident.paymentId,
      'incident.snoozed',
      `Incident ${incident.id} snoozed until ${snoozedUntil.toISOString()}`,
      { incidentId: incident.id, actorDeveloperId, snoozedUntil: snoozedUntil.toISOString(), note: dto.note ?? null },
    );

    await this.auditLog.log(
      actorDeveloperId,
      'INCIDENT_SNOOZED',
      { incidentId: incident.id, snoozedUntil: snoozedUntil.toISOString(), note: dto.note ?? null },
      { workspaceId, resourceType: 'Incident', resourceId: incident.id },
    );

    return updated;
  }

  async resolveIncident(
    workspaceId: string,
    actorDeveloperId: string,
    incidentId: string,
    dto: ResolveIncidentDto,
  ) {
    const incident = await this.prisma.incident.findFirst({
      where: { id: incidentId, workspaceId },
    });

    if (!incident) throw new NotFoundException('Incident not found');
    if (incident.status === IncidentStatus.RESOLVED) {
      throw new BadRequestException('Incident is already resolved');
    }

    const now = new Date();
    const updated = await this.prisma.incident.update({
      where: { id: incident.id },
      data: {
        status: IncidentStatus.RESOLVED,
        resolvedAt: now,
        resolvedByDeveloperId: actorDeveloperId,
        resolutionNote: dto.resolutionNote.trim(),
        snoozedUntil: null,
      },
    });

    await this.appendUserTimelineEvent(
      workspaceId,
      incident.paymentId,
      'incident.resolved',
      `Incident ${incident.id} resolved: ${dto.resolutionNote.trim()}`,
      { incidentId: incident.id, actorDeveloperId, resolutionNote: dto.resolutionNote.trim() },
    );

    await this.auditLog.log(
      actorDeveloperId,
      'INCIDENT_RESOLVED',
      { incidentId: incident.id, resolutionNote: dto.resolutionNote.trim() },
      { workspaceId, resourceType: 'Incident', resourceId: incident.id },
    );

    if (this.notificationsService) {
      await this.notificationsService
        .enqueueIncidentAlert(updated, 'incident.resolved')
        .catch(() => undefined);
    }

    return updated;
  }

  async unsnoozeExpiredIncidents(now: Date = new Date()): Promise<number> {
    const result = await this.prisma.incident.updateMany({
      where: {
        status: IncidentStatus.SNOOZED,
        snoozedUntil: { lte: now },
      },
      data: {
        status: IncidentStatus.OPEN,
        snoozedUntil: null,
      },
    });

    return result.count;
  }
}
