import { BadRequestException, NotFoundException } from '@nestjs/common';
import { IncidentSeverity, IncidentStatus, IncidentType } from '@prisma/client';
import { IncidentsService } from '../incidents.service';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditLogService } from '../../common/audit-log.service';

describe('IncidentsService (deduplication, lifecycle & tenant isolation)', () => {
  const mockPrisma = {
    incident: {
      findFirst: jest.fn(),
      findMany: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
      updateMany: jest.fn(),
      count: jest.fn(),
    },
    workspaceMember: {
      findUnique: jest.fn(),
    },
    paymentTimelineEvent: {
      upsert: jest.fn(),
      create: jest.fn(),
    },
  } as unknown as PrismaService;

  const mockAuditLog = { log: jest.fn() } as unknown as AuditLogService;
  let service: IncidentsService;

  beforeEach(() => {
    jest.clearAllMocks();
    service = new IncidentsService(mockPrisma, mockAuditLog);
  });

  it('prevents duplicate open incidents for same (workspaceId, providerReference, type)', async () => {
    (mockPrisma.incident.findFirst as jest.Mock).mockResolvedValue({
      id: 'inc-existing',
      workspaceId: 'ws-1',
      paymentId: 'pay-1',
      status: IncidentStatus.OPEN,
    });
    (mockPrisma.incident.update as jest.Mock).mockResolvedValue({
      id: 'inc-existing',
      status: IncidentStatus.OPEN,
    });

    const result = await service.openOrUpdateIncident({
      workspaceId: 'ws-1',
      paymentId: 'pay-1',
      providerReference: 'ps_123',
      type: IncidentType.PAID_NOT_FULFILLED,
      severity: IncidentSeverity.CRITICAL,
      title: 'Paid not fulfilled',
      description: 'Desc',
      evidence: { amount: '1500000' },
    });

    expect(result.created).toBe(false);
    expect(result.incident.id).toBe('inc-existing');
    expect(mockPrisma.incident.create).not.toHaveBeenCalled();
  });

  it('rejects assigning an incident to a user who is not a member of the workspace', async () => {
    (mockPrisma.incident.findFirst as jest.Mock).mockResolvedValue({
      id: 'inc-1',
      workspaceId: 'ws-a',
      paymentId: 'pay-1',
      status: IncidentStatus.OPEN,
    });
    (mockPrisma.workspaceMember.findUnique as jest.Mock).mockResolvedValue(null);

    await expect(
      service.assignIncident('ws-a', 'dev-a', 'inc-1', 'outsider-dev-b'),
    ).rejects.toThrow(BadRequestException);
    expect(mockPrisma.incident.update).not.toHaveBeenCalled();
  });

  it('rejects snoozing with a past timestamp', async () => {
    (mockPrisma.incident.findFirst as jest.Mock).mockResolvedValue({
      id: 'inc-1',
      workspaceId: 'ws-a',
      status: IncidentStatus.OPEN,
    });

    await expect(
      service.snoozeIncident('ws-a', 'dev-a', 'inc-1', {
        snoozedUntil: new Date(Date.now() - 60000).toISOString(),
      }),
    ).rejects.toThrow(BadRequestException);
  });

  it('resolves incident, records timeline action, and writes audit log', async () => {
    (mockPrisma.incident.findFirst as jest.Mock).mockResolvedValue({
      id: 'inc-1',
      workspaceId: 'ws-a',
      paymentId: 'pay-1',
      status: IncidentStatus.INVESTIGATING,
    });
    (mockPrisma.incident.update as jest.Mock).mockResolvedValue({
      id: 'inc-1',
      status: IncidentStatus.RESOLVED,
      resolutionNote: 'Manually activated subscription',
    });

    const res = await service.resolveIncident('ws-a', 'dev-a', 'inc-1', {
      resolutionNote: 'Manually activated subscription',
    });

    expect(res.status).toBe(IncidentStatus.RESOLVED);
    expect(mockPrisma.paymentTimelineEvent.create).toHaveBeenCalledTimes(1);
    expect(mockAuditLog.log).toHaveBeenCalledWith(
      'dev-a',
      'INCIDENT_RESOLVED',
      expect.objectContaining({ incidentId: 'inc-1' }),
      expect.objectContaining({ workspaceId: 'ws-a' }),
    );
  });

  it('enforces cross-workspace isolation on incident read/mutations', async () => {
    (mockPrisma.incident.findFirst as jest.Mock).mockResolvedValue(null);

    await expect(service.getIncidentDetail('ws-a', 'inc-in-ws-b')).rejects.toThrow(
      NotFoundException,
    );
    await expect(
      service.resolveIncident('ws-a', 'dev-a', 'inc-in-ws-b', {
        resolutionNote: 'Trying cross-tenant resolve',
      }),
    ).rejects.toThrow(NotFoundException);
  });
});
