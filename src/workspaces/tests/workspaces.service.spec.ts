import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { WorkspaceRole } from '@prisma/client';
import { WorkspacesService } from '../workspaces.service';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditLogService } from '../../common/audit-log.service';

describe('WorkspacesService', () => {
  const mockPrisma = {
    workspace: {
      create: jest.fn(),
      findUnique: jest.fn(),
      update: jest.fn(),
    },
    workspaceMember: {
      findMany: jest.fn(),
      findUnique: jest.fn(),
      findFirst: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
      delete: jest.fn(),
      count: jest.fn(),
    },
    developer: {
      findUnique: jest.fn(),
    },
    $transaction: jest.fn(),
  } as unknown as PrismaService;

  const mockAuditLog = { log: jest.fn() } as unknown as AuditLogService;
  let service: WorkspacesService;

  beforeEach(() => {
    jest.clearAllMocks();
    service = new WorkspacesService(mockPrisma, mockAuditLog);
  });

  it('should create workspace with creator as OWNER and write audit log', async () => {
    (mockPrisma.$transaction as jest.Mock).mockImplementation(async (cb: any) =>
      cb({
        workspace: {
          create: jest.fn().mockResolvedValue({
            id: 'ws-1',
            name: 'PayOps',
            slug: 'payops-a1b2c3',
            plan: 'FREE',
          }),
        },
        workspaceMember: {
          create: jest.fn().mockResolvedValue({ id: 'm-1' }),
        },
      }),
    );

    const result = await service.createWorkspace('dev-1', { name: 'PayOps' });

    expect(result.id).toBe('ws-1');
    expect(result.role).toBe(WorkspaceRole.OWNER);
    expect(mockAuditLog.log).toHaveBeenCalledWith(
      'dev-1',
      'WORKSPACE_CREATED',
      expect.objectContaining({ name: 'PayOps' }),
      expect.objectContaining({ workspaceId: 'ws-1' }),
    );
  });

  it('should forbid ADMIN from adding a member with ADMIN or OWNER role', async () => {
    await expect(
      service.addMember('ws-1', 'admin-1', WorkspaceRole.ADMIN, {
        email: 'new@test.com',
        role: WorkspaceRole.ADMIN,
      }),
    ).rejects.toThrow(ForbiddenException);
  });

  it('should prevent demoting the last OWNER of a workspace', async () => {
    (mockPrisma.workspaceMember.findFirst as jest.Mock).mockResolvedValue({
      id: 'm-owner',
      workspaceId: 'ws-1',
      developerId: 'dev-1',
      role: WorkspaceRole.OWNER,
    });
    (mockPrisma.workspaceMember.count as jest.Mock).mockResolvedValue(1);

    await expect(
      service.updateMemberRole(
        'ws-1',
        'm-owner',
        'dev-1',
        WorkspaceRole.OWNER,
        WorkspaceRole.MEMBER,
      ),
    ).rejects.toThrow(BadRequestException);
  });

  it('should prevent removing the last OWNER of a workspace', async () => {
    (mockPrisma.workspaceMember.findFirst as jest.Mock).mockResolvedValue({
      id: 'm-owner',
      workspaceId: 'ws-1',
      developerId: 'dev-1',
      role: WorkspaceRole.OWNER,
    });
    (mockPrisma.workspaceMember.count as jest.Mock).mockResolvedValue(1);

    await expect(
      service.removeMember('ws-1', 'm-owner', 'dev-1', WorkspaceRole.OWNER),
    ).rejects.toThrow(BadRequestException);
  });

  it('should return 404 when attempting to remove a member belonging to another workspace', async () => {
    (mockPrisma.workspaceMember.findFirst as jest.Mock).mockResolvedValue(null);

    await expect(
      service.removeMember('ws-a', 'member-in-ws-b', 'dev-a', WorkspaceRole.OWNER),
    ).rejects.toThrow(NotFoundException);
  });
});
