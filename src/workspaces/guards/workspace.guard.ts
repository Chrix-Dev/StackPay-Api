import {
  Injectable,
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { WorkspaceRole } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { WORKSPACE_ROLES_KEY } from '../decorators/workspace-roles.decorator';

@Injectable()
export class WorkspaceGuard implements CanActivate {
  constructor(
    private readonly prisma: PrismaService,
    private readonly reflector: Reflector,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest();
    const user = request.user;

    if (!user?.id) {
      throw new UnauthorizedException('Authentication required');
    }

    const requiredRoles = this.reflector.getAllAndOverride<WorkspaceRole[]>(
      WORKSPACE_ROLES_KEY,
      [context.getHandler(), context.getClass()],
    );

    const headerWorkspaceId =
      typeof request.headers?.['x-workspace-id'] === 'string'
        ? request.headers['x-workspace-id'].trim()
        : undefined;
    const paramWorkspaceId =
      typeof request.params?.workspaceId === 'string'
        ? request.params.workspaceId.trim()
        : undefined;

    if (
      headerWorkspaceId &&
      paramWorkspaceId &&
      headerWorkspaceId !== paramWorkspaceId
    ) {
      throw new ForbiddenException('Conflicting workspace identifiers in request');
    }

    const requestedWorkspaceId = paramWorkspaceId || headerWorkspaceId;

    // Path 1: API key authentication — derive workspace strictly from the verified API key
    if (user.apiKeyId) {
      if (!user.workspaceId) {
        throw new ForbiddenException('API key is not bound to a workspace');
      }

      if (requestedWorkspaceId && requestedWorkspaceId !== user.workspaceId) {
        throw new ForbiddenException('API key is not authorized for this workspace');
      }

      if (
        requiredRoles &&
        requiredRoles.length > 0 &&
        !requiredRoles.includes(WorkspaceRole.MEMBER)
      ) {
        throw new ForbiddenException(
          'Workspace management actions require an authenticated member session',
        );
      }

      request.workspace = {
        id: user.workspaceId,
        role: WorkspaceRole.MEMBER,
        viaApiKey: true,
      };
      return true;
    }

    // Path 2: JWT authentication — derive workspace strictly from DB WorkspaceMember check
    const membership = requestedWorkspaceId
      ? await this.prisma.workspaceMember.findUnique({
          where: {
            workspaceId_developerId: {
              workspaceId: requestedWorkspaceId,
              developerId: user.id,
            },
          },
          include: {
            workspace: {
              select: { id: true, name: true, slug: true, plan: true },
            },
          },
        })
      : await this.prisma.workspaceMember.findFirst({
          where: { developerId: user.id },
          orderBy: { createdAt: 'asc' },
          include: {
            workspace: {
              select: { id: true, name: true, slug: true, plan: true },
            },
          },
        });

    if (!membership) {
      throw new ForbiddenException(
        requestedWorkspaceId
          ? 'You do not have access to this workspace'
          : 'No workspace membership found for this account',
      );
    }

    if (
      requiredRoles &&
      requiredRoles.length > 0 &&
      !requiredRoles.includes(membership.role)
    ) {
      throw new ForbiddenException('Insufficient workspace permissions');
    }

    request.workspace = {
      id: membership.workspaceId,
      role: membership.role,
      plan: membership.workspace.plan,
      slug: membership.workspace.slug,
      name: membership.workspace.name,
    };

    return true;
  }
}
