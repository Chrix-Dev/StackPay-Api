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
import { WorkspaceGuard } from '../workspaces/guards/workspace.guard';
import { WorkspaceRoles } from '../workspaces/decorators/workspace-roles.decorator';
import { ProviderConnectionsService } from './provider-connections.service';
import { CreateConnectionDto } from './dto/create-connection.dto';
import { RotateConnectionSecretDto } from './dto/rotate-connection-secret.dto';
import { UpdateConnectionStatusDto } from './dto/update-connection-status.dto';

@ApiTags('Provider Connections')
@ApiBearerAuth()
@UseGuards(AuthGuard('jwt'), WorkspaceGuard)
@Controller('api/v1/connections')
export class ProviderConnectionsController {
  constructor(
    private readonly connectionsService: ProviderConnectionsService,
  ) {}

  @Get()
  listConnections(@Req() req: any) {
    return this.connectionsService.listConnections(req.workspace.id);
  }

  @Post()
  @WorkspaceRoles(WorkspaceRole.OWNER, WorkspaceRole.ADMIN)
  createConnection(@Req() req: any, @Body() dto: CreateConnectionDto) {
    return this.connectionsService.createConnection(
      req.user.id,
      req.workspace.id,
      dto,
    );
  }

  @Get(':id')
  getConnection(@Req() req: any, @Param('id') id: string) {
    return this.connectionsService.getConnection(req.workspace.id, id);
  }

  @Post(':id/rotate')
  @WorkspaceRoles(WorkspaceRole.OWNER, WorkspaceRole.ADMIN)
  rotateSecret(
    @Req() req: any,
    @Param('id') id: string,
    @Body() dto: RotateConnectionSecretDto,
  ) {
    return this.connectionsService.rotateSecret(
      req.user.id,
      req.workspace.id,
      id,
      dto,
    );
  }

  @Post(':id/health-check')
  @WorkspaceRoles(WorkspaceRole.OWNER, WorkspaceRole.ADMIN)
  checkHealth(@Req() req: any, @Param('id') id: string) {
    return this.connectionsService.checkHealth(
      req.user.id,
      req.workspace.id,
      id,
    );
  }

  @Patch(':id/status')
  @WorkspaceRoles(WorkspaceRole.OWNER, WorkspaceRole.ADMIN)
  updateStatus(
    @Req() req: any,
    @Param('id') id: string,
    @Body() dto: UpdateConnectionStatusDto,
  ) {
    return this.connectionsService.updateStatus(
      req.user.id,
      req.workspace.id,
      id,
      dto.status,
    );
  }

  @Delete(':id')
  @WorkspaceRoles(WorkspaceRole.OWNER, WorkspaceRole.ADMIN)
  deleteConnection(@Req() req: any, @Param('id') id: string) {
    return this.connectionsService.deleteConnection(
      req.user.id,
      req.workspace.id,
      id,
    );
  }
}
