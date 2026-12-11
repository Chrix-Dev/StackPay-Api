import {
  Controller,
  Get,
  Post,
  Patch,
  Delete,
  Body,
  Param,
  UseGuards,
  Req,
} from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { ApiTags, ApiBearerAuth } from '@nestjs/swagger';
import { WorkspaceRole } from '@prisma/client';
import { WorkspacesService } from './workspaces.service';
import { WorkspaceGuard } from './guards/workspace.guard';
import { WorkspaceRoles } from './decorators/workspace-roles.decorator';
import { CreateWorkspaceDto } from './dto/create-workspace.dto';
import { UpdateWorkspaceDto } from './dto/update-workspace.dto';
import { AddMemberDto } from './dto/add-member.dto';
import { UpdateMemberRoleDto } from './dto/update-member-role.dto';

@ApiTags('Workspaces')
@ApiBearerAuth()
@UseGuards(AuthGuard('jwt'))
@Controller('api/v1/workspaces')
export class WorkspacesController {
  constructor(private readonly workspacesService: WorkspacesService) {}

  @Get()
  listWorkspaces(@Req() req: any) {
    return this.workspacesService.listWorkspaces(req.user.id);
  }

  @Post()
  createWorkspace(@Req() req: any, @Body() dto: CreateWorkspaceDto) {
    return this.workspacesService.createWorkspace(req.user.id, dto);
  }

  @Get(':workspaceId')
  @UseGuards(WorkspaceGuard)
  getWorkspace(@Req() req: any) {
    return this.workspacesService.getWorkspace(req.workspace.id, req.workspace.role);
  }

  @Patch(':workspaceId')
  @UseGuards(WorkspaceGuard)
  @WorkspaceRoles(WorkspaceRole.OWNER, WorkspaceRole.ADMIN)
  updateWorkspace(@Req() req: any, @Body() dto: UpdateWorkspaceDto) {
    return this.workspacesService.updateWorkspace(
      req.workspace.id,
      req.user.id,
      dto,
    );
  }

  @Get(':workspaceId/members')
  @UseGuards(WorkspaceGuard)
  listMembers(@Req() req: any) {
    return this.workspacesService.listMembers(req.workspace.id);
  }

  @Post(':workspaceId/members')
  @UseGuards(WorkspaceGuard)
  @WorkspaceRoles(WorkspaceRole.OWNER, WorkspaceRole.ADMIN)
  addMember(@Req() req: any, @Body() dto: AddMemberDto) {
    return this.workspacesService.addMember(
      req.workspace.id,
      req.user.id,
      req.workspace.role,
      dto,
    );
  }

  @Patch(':workspaceId/members/:memberId')
  @UseGuards(WorkspaceGuard)
  @WorkspaceRoles(WorkspaceRole.OWNER, WorkspaceRole.ADMIN)
  updateMemberRole(
    @Req() req: any,
    @Param('memberId') memberId: string,
    @Body() dto: UpdateMemberRoleDto,
  ) {
    return this.workspacesService.updateMemberRole(
      req.workspace.id,
      memberId,
      req.user.id,
      req.workspace.role,
      dto.role,
    );
  }

  @Delete(':workspaceId/members/:memberId')
  @UseGuards(WorkspaceGuard)
  @WorkspaceRoles(WorkspaceRole.OWNER, WorkspaceRole.ADMIN)
  removeMember(@Req() req: any, @Param('memberId') memberId: string) {
    return this.workspacesService.removeMember(
      req.workspace.id,
      memberId,
      req.user.id,
      req.workspace.role,
    );
  }
}
