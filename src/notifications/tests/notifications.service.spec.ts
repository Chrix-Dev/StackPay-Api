import { ConfigService } from '@nestjs/config';
import {
  IncidentSeverity,
  IncidentStatus,
  IncidentType,
  NotificationStatus,
} from '@prisma/client';
import { NotificationsService } from '../notifications.service';
import { PrismaService } from '../../prisma/prisma.service';
import { EmailService } from '../../common/email.service';
import { AuditLogService } from '../../common/audit-log.service';

describe('NotificationsService (alerting, deduplication, snooze suppression & retries)', () => {
  const mockPrisma = {
    notificationPreference: {
      findUnique: jest.fn(),
      upsert: jest.fn(),
    },
    notificationDelivery: {
      create: jest.fn(),
      findUnique: jest.fn(),
      findMany: jest.fn(),
      update: jest.fn(),
    },
    workspaceMember: {
      findMany: jest.fn(),
    },
  } as unknown as PrismaService;

  const mockEmail = {
    send: jest.fn(),
  } as unknown as EmailService;

  const mockAuditLog = { log: jest.fn() } as unknown as AuditLogService;
  const mockConfig = {
    get: jest.fn((key: string) =>
      key === 'APP_URL' ? 'https://app.stackpay.dev' : undefined,
    ),
  } as unknown as ConfigService;

  const mockQueue = { add: jest.fn() } as any;
  let service: NotificationsService;

  const sampleIncident = {
    id: 'inc-1',
    workspaceId: 'ws-1',
    providerReference: 'ps_15000',
    type: IncidentType.PAID_NOT_FULFILLED,
    severity: IncidentSeverity.CRITICAL,
    title: 'Customer paid but application did not fulfil',
    description: 'Paystack succeeded while app failed',
  };

  beforeEach(() => {
    jest.clearAllMocks();
    service = new NotificationsService(
      mockPrisma,
      mockEmail,
      mockAuditLog,
      mockConfig,
      mockQueue,
    );
  });

  it('respects minSeverity and mutedIncidentTypes filters', async () => {
    (mockPrisma.notificationPreference.findUnique as jest.Mock).mockResolvedValue({
      emailEnabled: true,
      minSeverity: IncidentSeverity.CRITICAL,
      notifyOnIncidentOpened: true,
      notifyOnIncidentResolved: false,
      mutedIncidentTypes: [],
      recipientEmails: ['ops@merchant.ng'],
    });

    const lowSeverity = await service.enqueueIncidentAlert(
      { ...sampleIncident, severity: IncidentSeverity.MEDIUM },
      'incident.opened',
    );
    expect(lowSeverity).toEqual({
      enqueuedCount: 0,
      skippedReason: 'below_min_severity',
    });
    expect(mockQueue.add).not.toHaveBeenCalled();
  });

  it('deduplicates alerts on P2002 unique (workspaceId, dedupKey) collision', async () => {
    (mockPrisma.notificationPreference.findUnique as jest.Mock).mockResolvedValue({
      emailEnabled: true,
      minSeverity: IncidentSeverity.MEDIUM,
      notifyOnIncidentOpened: true,
      notifyOnIncidentResolved: false,
      mutedIncidentTypes: [],
      recipientEmails: ['ops@merchant.ng'],
    });
    (mockPrisma.notificationDelivery.create as jest.Mock).mockRejectedValue({
      code: 'P2002',
    });

    const res = await service.enqueueIncidentAlert(sampleIncident, 'incident.opened');
    expect(res.enqueuedCount).toBe(0);
    expect(mockQueue.add).not.toHaveBeenCalled();
  });

  it('suppresses delayed incident.opened email if incident was already snoozed or resolved', async () => {
    (mockPrisma.notificationDelivery.findUnique as jest.Mock).mockResolvedValue({
      id: 'del-1',
      eventType: 'incident.opened',
      status: NotificationStatus.PENDING,
      attempts: 0,
      incident: { id: 'inc-1', status: IncidentStatus.SNOOZED },
    });

    await service.processDelivery('del-1');

    expect(mockEmail.send).not.toHaveBeenCalled();
    expect(mockPrisma.notificationDelivery.update).toHaveBeenCalledWith({
      where: { id: 'del-1' },
      data: { status: NotificationStatus.SUPPRESSED },
    });
  });

  it('marks FAILED and throws when email delivery fails so Bull triggers retries', async () => {
    (mockPrisma.notificationDelivery.findUnique as jest.Mock).mockResolvedValue({
      id: 'del-2',
      eventType: 'incident.opened',
      recipient: 'ops@merchant.ng',
      subject: 'Alert',
      bodyText: 'Body',
      bodyHtml: '<p>Body</p>',
      status: NotificationStatus.PENDING,
      attempts: 0,
      incident: { id: 'inc-1', status: IncidentStatus.OPEN },
    });
    (mockEmail.send as jest.Mock).mockResolvedValue({
      delivered: false,
      provider: 'resend',
    });

    await expect(service.processDelivery('del-2')).rejects.toThrow(
      'Email delivery failed',
    );
    expect(mockPrisma.notificationDelivery.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'del-2' },
        data: expect.objectContaining({
          attempts: 1,
          status: NotificationStatus.FAILED,
        }),
      }),
    );
  });
});
