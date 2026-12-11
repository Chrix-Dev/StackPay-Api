import { Controller, Get, Post, Patch, Body, Param, UseGuards, Req } from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { ApiTags, ApiBearerAuth } from '@nestjs/swagger';
import { WorkspaceRole } from '@prisma/client';
import { WorkspaceGuard } from '../workspaces/guards/workspace.guard';
import { WorkspaceRoles } from '../workspaces/decorators/workspace-roles.decorator';
import { KeysService } from './keys.service';
import { CreateKeyDto } from './dto/create-key.dto';

@ApiTags('API Keys')
@ApiBearerAuth()
@UseGuards(AuthGuard('jwt'), WorkspaceGuard)
@Controller('api/v1/keys')
export class KeysController {
  constructor(private keysService: KeysService) {}

  @Get()
  listKeys(@Req() req: any) {
    return this.keysService.listKeys(req.workspace.id);
  }

  @Post()
  @WorkspaceRoles(WorkspaceRole.OWNER, WorkspaceRole.ADMIN)
  createKey(@Req() req: any, @Body() dto: CreateKeyDto) {
    return this.keysService.createKey(req.user.id, req.workspace.id, dto);
  }

  @Patch(':id/revoke')
  @WorkspaceRoles(WorkspaceRole.OWNER, WorkspaceRole.ADMIN)
  revokeKey(@Req() req: any, @Param('id') id: string) {
    return this.keysService.revokeKey(req.user.id, req.workspace.id, id);
  }

  @Get(':id/usage')
  getUsage(@Req() req: any, @Param('id') id: string) {
    return this.keysService.getUsage(req.workspace.id, id);
  }

  @Get(':id/quota')
  getQuota(@Req() req: any, @Param('id') id: string) {
    return this.keysService.getQuota(req.workspace.id, id);
  }
}