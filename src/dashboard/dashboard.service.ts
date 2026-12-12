import { Injectable, NotFoundException } from '@nestjs/common';
import {
  ApplicationFulfilmentStatus,
  ConnectionStatus,
  IncidentSeverity,
  IncidentStatus,
  PaymentProviderStatus,
} from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { AuditLogService } from '../common/audit-log.service';
import { serializePaymentRecord } from '../ingestion/payment-normalizer.util';

const MONTHLY_TRANSACTION_ALLOWANCES: Record<string, number> = {
  FREE: 500,
  STARTER: 5000,
  GROWTH: 25000,
};

@Injectable()
export class DashboardService {
  constructor(
    private prisma: PrismaService,
    private auditLog: AuditLogService,
  ) {}

  async getOverview(workspaceId: string) {
    const now = new Date();
    const startOfMonthUtc = new Date(
      Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1),
    );

    const [
      openIncidents,
      investigatingIncidents,
      snoozedIncidents,
      resolvedIncidents,
      criticalActiveIncidents,
      highActiveIncidents,
      totalMonitoredPayments,
      monitoredThisMonth,
      succeededPayments,
      paidUnfulfilledPayments,
      connections,
      recentIncidents,
      recentPayments,
    ] = await Promise.all([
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
          status: { in: [IncidentStatus.OPEN, IncidentStatus.INVESTIGATING, IncidentStatus.SNOOZED] },
          severity: IncidentSeverity.CRITICAL,
        },
      }),
      this.prisma.incident.count({
        where: {
          workspaceId,
          status: { in: [IncidentStatus.OPEN, IncidentStatus.INVESTIGATING, IncidentStatus.SNOOZED] },
          severity: IncidentSeverity.HIGH,
        },
      }),
      this.prisma.payment.count({ where: { workspaceId } }),
      this.prisma.payment.count({
        where: { workspaceId, firstSeenAt: { gte: startOfMonthUtc } },
      }),
      this.prisma.payment.count({
        where: { workspaceId, providerStatus: PaymentProviderStatus.SUCCEEDED },
      }),
      this.prisma.payment.count({
        where: {
          workspaceId,
          providerStatus: PaymentProviderStatus.SUCCEEDED,
          applicationStatus: { not: ApplicationFulfilmentStatus.FULFILLED },
        },
      }),
      this.prisma.providerConnection.findMany({
        where: { workspaceId },
        orderBy: { createdAt: 'desc' },
        select: {
          id: true,
          label: true,
          provider: true,
          environment: true,
          status: true,
          secretLast4: true,
          lastSyncedAt: true,
          lastErrorMessage: true,
        },
      }),
      this.prisma.incident.findMany({
        where: {
          workspaceId,
          status: { in: [IncidentStatus.OPEN, IncidentStatus.INVESTIGATING] },
        },
        orderBy: { createdAt: 'desc' },
        take: 5,
        select: {
          id: true,
          paymentId: true,
          providerReference: true,
          type: true,
          severity: true,
          status: true,
          title: true,
          createdAt: true,
        },
      }),
      this.prisma.payment.findMany({
        where: { workspaceId },
        orderBy: { createdAt: 'desc' },
        take: 5,
        select: {
          id: true,
          providerReference: true,
          amountMinor: true,
          currency: true,
          providerStatus: true,
          applicationStatus: true,
          environment: true,
          createdAt: true,
        },
      }),
    ]);

    const connectionCounts = {
      total: connections.length,
      active: connections.filter((c) => c.status === ConnectionStatus.ACTIVE).length,
      degraded: connections.filter((c) => c.status === ConnectionStatus.DEGRADED).length,
      invalidCredentials: connections.filter(
        (c) => c.status === ConnectionStatus.INVALID_CREDENTIALS,
      ).length,
      disabled: connections.filter((c) => c.status === ConnectionStatus.DISABLED).length,
    };

    return {
      workspaceId,
      incidents: {
        open: openIncidents,
        investigating: investigatingIncidents,
        snoozed: snoozedIncidents,
        resolved: resolvedIncidents,
        activeTotal: openIncidents + investigatingIncidents + snoozedIncidents,
        criticalActive: criticalActiveIncidents,
        highActive: highActiveIncidents,
      },
      payments: {
        totalMonitored: totalMonitoredPayments,
        monitoredThisMonth,
        succeeded: succeededPayments,
        paidNotFulfilled: paidUnfulfilledPayments,
      },
      connections: {
        counts: connectionCounts,
        items: connections,
      },
      recentIncidents,
      recentPayments: recentPayments.map((p) => serializePaymentRecord(p)),
    };
  }

  async getUsage(workspaceId: string) {
    const workspace = await this.prisma.workspace.findUnique({
      where: { id: workspaceId },
      select: { id: true, name: true, plan: true },
    });

    if (!workspace) {
      throw new NotFoundException('Workspace not found');
    }

    const now = new Date();
    const periodStart = new Date(
      Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1),
    );
    const periodEnd = new Date(
      Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1),
    );

    // Billable metric: unique provider transactions monitored per month
    // (immune to duplicate webhooks, retries, or repeated polling)
    const uniqueTransactionsMonitored = await this.prisma.payment.count({
      where: {
        workspaceId,
        firstSeenAt: { gte: periodStart, lt: periodEnd },
      },
    });

    const monthlyAllowance =
      MONTHLY_TRANSACTION_ALLOWANCES[workspace.plan] ?? 500;

    return {
      workspaceId: workspace.id,
      plan: workspace.plan,
      metric: 'unique_provider_transactions_monitored',
      periodStart: periodStart.toISOString(),
      periodEnd: periodEnd.toISOString(),
      used: uniqueTransactionsMonitored,
      limit: monthlyAllowance,
      remaining: Math.max(0, monthlyAllowance - uniqueTransactionsMonitored),
      percentUsed:
        monthlyAllowance > 0
          ? Math.min(
              100,
              Math.round((uniqueTransactionsMonitored / monthlyAllowance) * 100),
            )
          : 0,
      billingMode: 'pilot_free',
    };
  }

  async getStats(workspaceId: string) {
    const [
      totalRequests,
      successRequests,
      errorRequests,
      totalKeys,
      totalWebhooks,
    ] = await Promise.all([
      this.prisma.requestLog.count({ where: { workspaceId } }),
      this.prisma.requestLog.count({
        where: { workspaceId, statusCode: { gte: 200, lt: 300 } },
      }),
      this.prisma.requestLog.count({
        where: { workspaceId, statusCode: { gte: 400 } },
      }),
      this.prisma.apiKey.count({ where: { workspaceId, isActive: true } }),
      this.prisma.webhook.count({ where: { workspaceId, isActive: true } }),
    ]);

    const successRate =
      totalRequests > 0
        ? ((successRequests / totalRequests) * 100).toFixed(2)
        : '0.00';

    return {
      workspaceId,
      totalRequests,
      successRequests,
      errorRequests,
      successRate: `${successRate}%`,
      totalKeys,
      totalWebhooks,
    };
  }

  async getLogs(workspaceId: string) {
    return this.prisma.requestLog.findMany({
      where: { workspaceId },
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
  }

  async getLog(workspaceId: string, logId: string) {
    const log = await this.prisma.requestLog.findFirst({
      where: { id: logId, workspaceId },
    });

    if (!log) throw new NotFoundException('Request log not found');
    return log;
  }

  async getAuditLogs(developerId: string, workspaceId: string) {
    return this.auditLog.getLogs(developerId, workspaceId);
  }
}