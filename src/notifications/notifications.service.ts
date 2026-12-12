import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectQueue } from '@nestjs/bull';
import type { Queue } from 'bull';
import {
  Incident,
  IncidentSeverity,
  IncidentStatus,
  IncidentType,
  NotificationChannel,
  NotificationStatus,
  WorkspaceRole,
} from '@prisma/client';
import * as crypto from 'crypto';
import { PrismaService } from '../prisma/prisma.service';
import { EmailService } from '../common/email.service';
import { AuditLogService } from '../common/audit-log.service';
import { UpdateNotificationPreferencesDto } from './dto/update-notification-preferences.dto';

const SEVERITY_RANK: Record<IncidentSeverity, number> = {
  [IncidentSeverity.LOW]: 1,
  [IncidentSeverity.MEDIUM]: 2,
  [IncidentSeverity.HIGH]: 3,
  [IncidentSeverity.CRITICAL]: 4,
};

@Injectable()
export class NotificationsService {
  private readonly logger = new Logger(NotificationsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly emailService: EmailService,
    private readonly auditLog: AuditLogService,
    private readonly config: ConfigService,
    @InjectQueue('notifications') private readonly notificationsQueue: Queue,
  ) {}

  private get appUrl(): string {
    return (
      this.config.get<string>('APP_URL')?.replace(/\/+$/, '') ??
      'http://localhost:5173'
    );
  }

  private async resolveEffectiveRecipients(
    workspaceId: string,
    configuredEmails: string[],
  ): Promise<string[]> {
    if (configuredEmails.length > 0) {
      return Array.from(
        new Set(configuredEmails.map((e) => e.trim().toLowerCase()).filter(Boolean)),
      );
    }

    const owners = await this.prisma.workspaceMember.findMany({
      where: { workspaceId, role: WorkspaceRole.OWNER },
      include: { developer: { select: { email: true, isVerified: true } } },
    });

    return owners
      .filter((o) => o.developer?.isVerified && o.developer?.email)
      .map((o) => o.developer.email.toLowerCase());
  }

  async getPreferences(workspaceId: string) {
    const pref = await this.prisma.notificationPreference.findUnique({
      where: { workspaceId },
    });

    const configured = pref?.recipientEmails ?? [];
    const effectiveRecipients = await this.resolveEffectiveRecipients(
      workspaceId,
      configured,
    );

    return {
      workspaceId,
      emailEnabled: pref?.emailEnabled ?? true,
      recipientEmails: configured,
      effectiveRecipients,
      minSeverity: pref?.minSeverity ?? IncidentSeverity.MEDIUM,
      notifyOnIncidentOpened: pref?.notifyOnIncidentOpened ?? true,
      notifyOnIncidentResolved: pref?.notifyOnIncidentResolved ?? false,
      mutedIncidentTypes: pref?.mutedIncidentTypes ?? [],
      slackConnected: false, // Phase 6 expansion
    };
  }

  async updatePreferences(
    developerId: string,
    workspaceId: string,
    dto: UpdateNotificationPreferencesDto,
  ) {
    const normalizedEmails =
      dto.recipientEmails !== undefined
        ? Array.from(
            new Set(
              dto.recipientEmails.map((e) => e.trim().toLowerCase()).filter(Boolean),
            ),
          )
        : undefined;

    await this.prisma.notificationPreference.upsert({
      where: { workspaceId },
      create: {
        workspaceId,
        emailEnabled: dto.emailEnabled ?? true,
        recipientEmails: normalizedEmails ?? [],
        minSeverity: dto.minSeverity ?? IncidentSeverity.MEDIUM,
        notifyOnIncidentOpened: dto.notifyOnIncidentOpened ?? true,
        notifyOnIncidentResolved: dto.notifyOnIncidentResolved ?? false,
        mutedIncidentTypes: dto.mutedIncidentTypes ?? [],
      },
      update: {
        ...(dto.emailEnabled !== undefined ? { emailEnabled: dto.emailEnabled } : {}),
        ...(normalizedEmails !== undefined ? { recipientEmails: normalizedEmails } : {}),
        ...(dto.minSeverity !== undefined ? { minSeverity: dto.minSeverity } : {}),
        ...(dto.notifyOnIncidentOpened !== undefined
          ? { notifyOnIncidentOpened: dto.notifyOnIncidentOpened }
          : {}),
        ...(dto.notifyOnIncidentResolved !== undefined
          ? { notifyOnIncidentResolved: dto.notifyOnIncidentResolved }
          : {}),
        ...(dto.mutedIncidentTypes !== undefined
          ? { mutedIncidentTypes: dto.mutedIncidentTypes }
          : {}),
      },
    });

    await this.auditLog.log(
      developerId,
      'NOTIFICATION_PREFERENCES_UPDATED',
      {
        emailEnabled: dto.emailEnabled,
        minSeverity: dto.minSeverity,
        recipientCount: normalizedEmails?.length,
      },
      { workspaceId, resourceType: 'NotificationPreference', resourceId: workspaceId },
    );

    return this.getPreferences(workspaceId);
  }

  async listDeliveries(workspaceId: string, limit = 50) {
    return this.prisma.notificationDelivery.findMany({
      where: { workspaceId },
      orderBy: { createdAt: 'desc' },
      take: Math.min(Math.max(limit, 1), 100),
      select: {
        id: true,
        incidentId: true,
        channel: true,
        eventType: true,
        recipient: true,
        subject: true,
        status: true,
        attempts: true,
        lastError: true,
        sentAt: true,
        createdAt: true,
      },
    });
  }

  async enqueueIncidentAlert(
    incident: Pick<
      Incident,
      'id' | 'workspaceId' | 'providerReference' | 'type' | 'severity' | 'title' | 'description'
    >,
    eventType: 'incident.opened' | 'incident.resolved',
  ): Promise<{ enqueuedCount: number; skippedReason?: string }> {
    const pref = await this.prisma.notificationPreference.findUnique({
      where: { workspaceId: incident.workspaceId },
    });

    const emailEnabled = pref?.emailEnabled ?? true;
    const minSeverity = pref?.minSeverity ?? IncidentSeverity.MEDIUM;
    const notifyOpened = pref?.notifyOnIncidentOpened ?? true;
    const notifyResolved = pref?.notifyOnIncidentResolved ?? false;
    const mutedTypes: IncidentType[] = pref?.mutedIncidentTypes ?? [];

    if (!emailEnabled) {
      return { enqueuedCount: 0, skippedReason: 'email_disabled' };
    }
    if (eventType === 'incident.opened' && !notifyOpened) {
      return { enqueuedCount: 0, skippedReason: 'opened_alerts_disabled' };
    }
    if (eventType === 'incident.resolved' && !notifyResolved) {
      return { enqueuedCount: 0, skippedReason: 'resolved_alerts_disabled' };
    }
    if (mutedTypes.includes(incident.type)) {
      return { enqueuedCount: 0, skippedReason: 'incident_type_muted' };
    }
    if (SEVERITY_RANK[incident.severity] < SEVERITY_RANK[minSeverity]) {
      return { enqueuedCount: 0, skippedReason: 'below_min_severity' };
    }

    const recipients = await this.resolveEffectiveRecipients(
      incident.workspaceId,
      pref?.recipientEmails ?? [],
    );

    if (recipients.length === 0) {
      return { enqueuedCount: 0, skippedReason: 'no_recipients' };
    }

    const incidentUrl = `${this.appUrl}/incidents/${incident.id}`;
    const subject =
      eventType === 'incident.opened'
        ? `[StackPay ${incident.severity}] ${incident.title}`
        : `[StackPay RESOLVED] ${incident.title}`;

    const bodyText = [
      subject,
      '',
      `Reference: ${incident.providerReference}`,
      `Type: ${incident.type}`,
      `Severity: ${incident.severity}`,
      '',
      incident.description,
      '',
      `Investigate in StackPay: ${incidentUrl}`,
    ].join('\n');

    const bodyHtml = `
      <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; color: #0f172a;">
        <h2 style="margin-bottom: 8px;">${subject}</h2>
        <p><strong>Reference:</strong> ${incident.providerReference}</p>
        <p><strong>Type:</strong> ${incident.type} &nbsp;|&nbsp; <strong>Severity:</strong> ${incident.severity}</p>
        <p>${incident.description}</p>
        <p style="margin-top: 16px;">
          <a href="${incidentUrl}" style="background: #4f46e5; color: #ffffff; padding: 10px 16px; border-radius: 6px; text-decoration: none; font-weight: 600;">
            Open Incident in StackPay
          </a>
        </p>
      </div>
    `;

    let enqueuedCount = 0;

    for (const recipient of recipients) {
      const dedupKey = `${eventType}:${incident.id}:${recipient}`;

      let deliveryId: string | null = null;
      try {
        const delivery = await this.prisma.notificationDelivery.create({
          data: {
            workspaceId: incident.workspaceId,
            incidentId: incident.id,
            channel: NotificationChannel.EMAIL,
            eventType,
            recipient,
            subject,
            bodyText,
            bodyHtml,
            dedupKey,
            status: NotificationStatus.PENDING,
          },
        });
        deliveryId = delivery.id;
      } catch (err: any) {
        // Deduplicated by unique (workspaceId, dedupKey)
        if (err?.code === 'P2002') {
          continue;
        }
        throw err;
      }

      if (deliveryId) {
        await this.notificationsQueue.add(
          'send-email',
          { deliveryId, workspaceId: incident.workspaceId },
          {
            attempts: 3,
            backoff: { type: 'exponential', delay: 5000 },
            removeOnComplete: 100,
            removeOnFail: 100,
          },
        );
        enqueuedCount += 1;
      }
    }

    return { enqueuedCount };
  }

  async sendTestNotification(
    developerId: string,
    workspaceId: string,
    fallbackEmail: string,
  ) {
    const prefs = await this.getPreferences(workspaceId);
    const recipients =
      prefs.effectiveRecipients.length > 0
        ? prefs.effectiveRecipients
        : [fallbackEmail.toLowerCase()];

    const target = recipients[0];
    const subject = '[StackPay] Test Notification Alert';
    const bodyText =
      'This is a test alert from StackPay confirming your workspace notification channel is active.';
    const bodyHtml = `<p>${bodyText}</p>`;

    const delivery = await this.prisma.notificationDelivery.create({
      data: {
        workspaceId,
        channel: NotificationChannel.EMAIL,
        eventType: 'notification.test',
        recipient: target,
        subject,
        bodyText,
        bodyHtml,
        dedupKey: `test:${crypto.randomUUID()}`,
        status: NotificationStatus.PENDING,
      },
    });

    await this.processDelivery(delivery.id);

    await this.auditLog.log(
      developerId,
      'NOTIFICATION_TEST_SENT',
      { recipient: target, deliveryId: delivery.id },
      { workspaceId, resourceType: 'NotificationDelivery', resourceId: delivery.id },
    );

    return { message: `Test notification dispatched to ${target}`, deliveryId: delivery.id };
  }

  async processDelivery(deliveryId: string): Promise<void> {
    const delivery = await this.prisma.notificationDelivery.findUnique({
      where: { id: deliveryId },
      include: { incident: { select: { id: true, status: true } } },
    });

    if (!delivery || delivery.status === NotificationStatus.SENT) {
      return;
    }

    // Respect snooze/resolve before dispatching delayed incident.opened alerts
    if (
      delivery.eventType === 'incident.opened' &&
      delivery.incident &&
      (delivery.incident.status === IncidentStatus.SNOOZED ||
        delivery.incident.status === IncidentStatus.RESOLVED)
    ) {
      await this.prisma.notificationDelivery.update({
        where: { id: delivery.id },
        data: { status: NotificationStatus.SUPPRESSED },
      });
      return;
    }

    const attempts = delivery.attempts + 1;

    try {
      const result = await this.emailService.send({
        to: delivery.recipient,
        subject: delivery.subject,
        text: delivery.bodyText,
        html: delivery.bodyHtml,
      });

      if (!result.delivered) {
        await this.prisma.notificationDelivery.update({
          where: { id: delivery.id },
          data: {
            attempts,
            status: NotificationStatus.FAILED,
            lastError: `Provider (${result.provider}) did not confirm delivery`,
          },
        });
        throw new Error(`Email delivery failed for notification ${delivery.id}`);
      }

      await this.prisma.notificationDelivery.update({
        where: { id: delivery.id },
        data: {
          attempts,
          status: NotificationStatus.SENT,
          sentAt: new Date(),
          lastError: null,
        },
      });
    } catch (error: any) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.warn(`Notification delivery ${delivery.id} failed: ${message}`);

      await this.prisma.notificationDelivery.update({
        where: { id: delivery.id },
        data: {
          attempts,
          status: NotificationStatus.FAILED,
          lastError: message.slice(0, 500),
        },
      });

      throw error;
    }
  }
}
