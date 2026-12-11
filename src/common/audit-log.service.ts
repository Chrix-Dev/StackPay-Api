import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';

export interface AuditLogContext {
  workspaceId?: string | null;
  resourceType?: string;
  resourceId?: string;
  ipAddress?: string;
}

@Injectable()
export class AuditLogService {
  constructor(private prisma: PrismaService) {}

  async log(
    developerId: string,
    action: string,
    metadata?: Record<string, any>,
    context?: AuditLogContext,
  ) {
    await this.prisma.auditLog.create({
      data: {
        developerId,
        action,
        metadata: metadata ?? undefined,
        workspaceId: context?.workspaceId ?? undefined,
        resourceType: context?.resourceType ?? undefined,
        resourceId: context?.resourceId ?? undefined,
        ipAddress: context?.ipAddress ?? undefined,
      },
    });
  }

  async getLogs(developerId: string, workspaceId?: string) {
    return this.prisma.auditLog.findMany({
      where: workspaceId ? { workspaceId } : { developerId },
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
  }
}