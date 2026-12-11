import {
  Injectable,
  NotFoundException,
  ForbiddenException,
  ConflictException,
  BadRequestException,
} from '@nestjs/common';
import { WorkspaceRole } from '@prisma/client';
import * as crypto from 'crypto';
import { PrismaService } from '../prisma/prisma.service';
import { AuditLogService } from '../common/audit-log.service';
import { CreateWorkspaceDto } from './dto/create-workspace.dto';
import { UpdateWorkspaceDto } from './dto/update-workspace.dto';
import { AddMemberDto } from './dto/add-member.dto';

@Injectable()
export class WorkspacesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditLog: AuditLogService,
  ) {}

  private buildSlug(name: string): string {
    const base = name
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 40);
    const suffix = crypto.randomBytes(3).toString('hex');
    return `${base || 'workspace'}-${suffix}`;
  }

  async listWorkspaces(developerId: string) {
    const memberships = await this.prisma.workspaceMember.findMany({
      where: { developerId },
      orderBy: { createdAt: 'asc' },
      include: {
        workspace: {
          select: {
            id: true,
            name: true,
            slug: true,
            plan: true,
            createdAt: true,
            updatedAt: true,
          },
        },
      },
    });

    return memberships.map((m) => ({
      ...m.workspace,
      role: m.role,
      joinedAt: m.createdAt,
    }));
  }

  async createWorkspace(developerId: string, dto: CreateWorkspaceDto) {
    const name = dto.name.trim();
    const slug = this.buildSlug(name);

    const workspace = await this.prisma.$transaction(async (tx) => {
      const created = await tx.workspace.create({
        data: { name, slug },
      });

      await tx.workspaceMember.create({
        data: {
          workspaceId: created.id,
          developerId,
          role: WorkspaceRole.OWNER,
        },
      });

      return created;
    });

    await this.auditLog.log(
      developerId,
      'WORKSPACE_CREATED',
      { name: workspace.name, slug: workspace.slug },
      { workspaceId: workspace.id, resourceType: 'Workspace', resourceId: workspace.id },
    );

    return {
      ...workspace,
      role: WorkspaceRole.OWNER,
    };
  }

  async getWorkspace(workspaceId: string, role: WorkspaceRole) {
    const workspace = await this.prisma.workspace.findUnique({
      where: { id: workspaceId },
      select: {
        id: true,
        name: true,
        slug: true,
        plan: true,
        createdAt: true,
        updatedAt: true,
        _count: {
          select: {
            members: true,
            apiKeys: true,
            webhooks: true,
          },
        },
      },
    });

    if (!workspace) {
      throw new NotFoundException('Workspace not found');
    }

    return { ...workspace, role };
  }

  async updateWorkspace(
    workspaceId: string,
    actorDeveloperId: string,
    dto: UpdateWorkspaceDto,
  ) {
    const updated = await this.prisma.workspace.update({
      where: { id: workspaceId },
      data: { name: dto.name.trim() },
      select: {
        id: true,
        name: true,
        slug: true,
        plan: true,
        updatedAt: true,
      },
    });

    await this.auditLog.log(
      actorDeveloperId,
      'WORKSPACE_UPDATED',
      { name: updated.name },
      { workspaceId, resourceType: 'Workspace', resourceId: workspaceId },
    );

    return updated;
  }

  async listMembers(workspaceId: string) {
    const members = await this.prisma.workspaceMember.findMany({
      where: { workspaceId },
      orderBy: { createdAt: 'asc' },
      include: {
        developer: {
          select: {
            id: true,
            email: true,
            firstName: true,
            lastName: true,
          },
        },
      },
    });

    return members.map((m) => ({
      id: m.id,
      role: m.role,
      joinedAt: m.createdAt,
      user: m.developer,
    }));
  }

  async addMember(
    workspaceId: string,
    actorDeveloperId: string,
    actorRole: WorkspaceRole,
    dto: AddMemberDto,
  ) {
    const targetRole = dto.role ?? WorkspaceRole.MEMBER;

    if (
      actorRole !== WorkspaceRole.OWNER &&
      targetRole !== WorkspaceRole.MEMBER
    ) {
      throw new ForbiddenException('Only workspace owners can assign ADMIN or OWNER roles');
    }

    const email = dto.email.trim().toLowerCase();
    const targetUser = await this.prisma.developer.findUnique({
      where: { email },
      select: { id: true, email: true, firstName: true, lastName: true, isVerified: true },
    });

    if (!targetUser || !targetUser.isVerified) {
      throw new NotFoundException('Verified user with this email was not found');
    }

    const existing = await this.prisma.workspaceMember.findUnique({
      where: {
        workspaceId_developerId: {
          workspaceId,
          developerId: targetUser.id,
        },
      },
    });

    if (existing) {
      throw new ConflictException('User is already a member of this workspace');
    }

    const membership = await this.prisma.workspaceMember.create({
      data: {
        workspaceId,
        developerId: targetUser.id,
        role: targetRole,
      },
    });

    await this.auditLog.log(
      actorDeveloperId,
      'WORKSPACE_MEMBER_ADDED',
      { targetDeveloperId: targetUser.id, role: targetRole },
      { workspaceId, resourceType: 'WorkspaceMember', resourceId: membership.id },
    );

    return {
      id: membership.id,
      role: membership.role,
      joinedAt: membership.createdAt,
      user: {
        id: targetUser.id,
        email: targetUser.email,
        firstName: targetUser.firstName,
        lastName: targetUser.lastName,
      },
    };
  }

  async updateMemberRole(
    workspaceId: string,
    memberId: string,
    actorDeveloperId: string,
    actorRole: WorkspaceRole,
    newRole: WorkspaceRole,
  ) {
    const member = await this.prisma.workspaceMember.findFirst({
      where: { id: memberId, workspaceId },
    });

    if (!member) {
      throw new NotFoundException('Workspace member not found');
    }

    if (
      actorRole !== WorkspaceRole.OWNER &&
      (member.role === WorkspaceRole.OWNER || newRole !== WorkspaceRole.MEMBER)
    ) {
      throw new ForbiddenException('Only workspace owners can change admin or owner roles');
    }

    if (member.role === WorkspaceRole.OWNER && newRole !== WorkspaceRole.OWNER) {
      const ownerCount = await this.prisma.workspaceMember.count({
        where: { workspaceId, role: WorkspaceRole.OWNER },
      });
      if (ownerCount <= 1) {
        throw new BadRequestException('Workspace must have at least one owner');
      }
    }

    const updated = await this.prisma.workspaceMember.update({
      where: { id: member.id },
      data: { role: newRole },
    });

    await this.auditLog.log(
      actorDeveloperId,
      'WORKSPACE_MEMBER_ROLE_UPDATED',
      { memberId: member.id, previousRole: member.role, newRole },
      { workspaceId, resourceType: 'WorkspaceMember', resourceId: member.id },
    );

    return {
      id: updated.id,
      workspaceId: updated.workspaceId,
      developerId: updated.developerId,
      role: updated.role,
    };
  }

  async removeMember(
    workspaceId: string,
    memberId: string,
    actorDeveloperId: string,
    actorRole: WorkspaceRole,
  ) {
    const member = await this.prisma.workspaceMember.findFirst({
      where: { id: memberId, workspaceId },
    });

    if (!member) {
      throw new NotFoundException('Workspace member not found');
    }

    if (
      actorRole !== WorkspaceRole.OWNER &&
      member.role !== WorkspaceRole.MEMBER &&
      member.developerId !== actorDeveloperId
    ) {
      throw new ForbiddenException('Only workspace owners can remove admins or owners');
    }

    if (member.role === WorkspaceRole.OWNER) {
      const ownerCount = await this.prisma.workspaceMember.count({
        where: { workspaceId, role: WorkspaceRole.OWNER },
      });
      if (ownerCount <= 1) {
        throw new BadRequestException('Cannot remove the last owner of a workspace');
      }
    }

    await this.prisma.workspaceMember.delete({ where: { id: member.id } });

    await this.auditLog.log(
      actorDeveloperId,
      'WORKSPACE_MEMBER_REMOVED',
      { memberId: member.id, removedDeveloperId: member.developerId },
      { workspaceId, resourceType: 'WorkspaceMember', resourceId: member.id },
    );

    return { message: 'Member removed from workspace' };
  }
}
