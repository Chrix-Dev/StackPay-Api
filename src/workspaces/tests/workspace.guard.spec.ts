import { ExecutionContext, ForbiddenException, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { WorkspaceRole } from '@prisma/client';
import { WorkspaceGuard } from '../guards/workspace.guard';
import { PrismaService } from '../../prisma/prisma.service';
import { KeysController } from '../../keys/keys.controller';

describe('WorkspaceGuard (multi-tenant isolation)', () => {
  const mockPrisma = {
    workspaceMember: {
      findUnique: jest.fn(),
      findFirst: jest.fn(),
    },
  } as unknown as PrismaService;

  let reflector: Reflector;
  let guard: WorkspaceGuard;

  function makeContext(opts: {
    user?: any;
    headers?: Record<string, string>;
    params?: Record<string, string>;
    handler?: (...args: any[]) => any;
    controllerClass?: any;
  }) {
    const request: any = {
      user: opts.user,
      headers: opts.headers ?? {},
      params: opts.params ?? {},
    };

    const dummyHandler = opts.handler ?? (() => {});
    class DummyController {}

    const ctx = {
      getHandler: () => dummyHandler,
      getClass: () => opts.controllerClass ?? DummyController,
      switchToHttp: () => ({
        getRequest: () => request,
      }),
    } as unknown as ExecutionContext;

    return { ctx, request };
  }

  beforeEach(() => {
    jest.clearAllMocks();
    reflector = new Reflector();
    guard = new WorkspaceGuard(mockPrisma, reflector);
  });

  it('should reject unauthenticated requests', async () => {
    const { ctx } = makeContext({});
    await expect(guard.canActivate(ctx)).rejects.toThrow(UnauthorizedException);
  });

  it('should reject JWT user supplying a workspaceId they do not belong to', async () => {
    (mockPrisma.workspaceMember.findUnique as jest.Mock).mockResolvedValue(null);

    const { ctx } = makeContext({
      user: { id: 'dev-a' },
      headers: { 'x-workspace-id': 'ws-b' },
    });

    await expect(guard.canActivate(ctx)).rejects.toThrow(ForbiddenException);
  });

  it('should reject conflicting workspaceId in route param vs header', async () => {
    const { ctx } = makeContext({
      user: { id: 'dev-a' },
      params: { workspaceId: 'ws-a' },
      headers: { 'x-workspace-id': 'ws-b' },
    });

    await expect(guard.canActivate(ctx)).rejects.toThrow(ForbiddenException);
  });

  it('should enforce @WorkspaceRoles on handler (reject MEMBER from OWNER/ADMIN createKey)', async () => {
    (mockPrisma.workspaceMember.findUnique as jest.Mock).mockResolvedValue({
      workspaceId: 'ws-a',
      developerId: 'dev-member',
      role: WorkspaceRole.MEMBER,
      workspace: { id: 'ws-a', name: 'Acme', slug: 'acme', plan: 'FREE' },
    });

    const { ctx } = makeContext({
      user: { id: 'dev-member' },
      headers: { 'x-workspace-id': 'ws-a' },
      handler: KeysController.prototype.createKey,
      controllerClass: KeysController,
    });

    await expect(guard.canActivate(ctx)).rejects.toThrow(ForbiddenException);
  });

  it('should allow OWNER on OWNER/ADMIN route and attach verified req.workspace', async () => {
    (mockPrisma.workspaceMember.findUnique as jest.Mock).mockResolvedValue({
      workspaceId: 'ws-a',
      developerId: 'dev-owner',
      role: WorkspaceRole.OWNER,
      workspace: { id: 'ws-a', name: 'Acme', slug: 'acme', plan: 'STARTER' },
    });

    const { ctx, request } = makeContext({
      user: { id: 'dev-owner' },
      headers: { 'x-workspace-id': 'ws-a' },
      handler: KeysController.prototype.createKey,
      controllerClass: KeysController,
    });

    await expect(guard.canActivate(ctx)).resolves.toBe(true);
    expect(request.workspace).toEqual({
      id: 'ws-a',
      role: WorkspaceRole.OWNER,
      plan: 'STARTER',
      slug: 'acme',
      name: 'Acme',
    });
  });

  it('should reject API key attempting to target a different workspace', async () => {
    const { ctx } = makeContext({
      user: { id: 'dev-a', apiKeyId: 'key-a', workspaceId: 'ws-a' },
      headers: { 'x-workspace-id': 'ws-b' },
    });

    await expect(guard.canActivate(ctx)).rejects.toThrow(ForbiddenException);
  });

  it('should reject API key attempting workspace management routes requiring OWNER/ADMIN', async () => {
    const { ctx } = makeContext({
      user: { id: 'dev-a', apiKeyId: 'key-a', workspaceId: 'ws-a' },
      handler: KeysController.prototype.createKey,
      controllerClass: KeysController,
    });

    await expect(guard.canActivate(ctx)).rejects.toThrow(ForbiddenException);
  });
});
