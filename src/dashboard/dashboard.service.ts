import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { AuditLogService } from '../common/audit-log.service';

@Injectable()
export class DashboardService {
  constructor(
    private prisma: PrismaService,
    private auditLog: AuditLogService,
  ) {}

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