import {
  Controller,
  Get,
  Post,
  Param,
  Body,
  UseGuards,
  Req,
} from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { ApiTags, ApiBearerAuth } from '@nestjs/swagger';
import { WorkspaceRole } from '@prisma/client';
import { WorkspaceGuard } from '../workspaces/guards/workspace.guard';
import { WorkspaceRoles } from '../workspaces/decorators/workspace-roles.decorator';
import { RecoveryService } from './recovery.service';
import { TriggerRecoveryDto } from './dto/trigger-recovery.dto';

@ApiTags('Safe Manual Recovery')
@ApiBearerAuth()
@UseGuards(AuthGuard('jwt'), WorkspaceGuard)
@Controller('api/v1/incidents/:incidentId/recovery')
export class RecoveryController {
  constructor(private readonly recoveryService: RecoveryService) {}

  @Get()
  listRecoveryActions(
    @Req() req: any,
    @Param('incidentId') incidentId: string,
  ) {
    return this.recoveryService.listRecoveryActions(
      req.workspace.id,
      incidentId,
    );
  }

  @Post()
  @WorkspaceRoles(WorkspaceRole.OWNER, WorkspaceRole.ADMIN)
  triggerSafeRecovery(
    @Req() req: any,
    @Param('incidentId') incidentId: string,
    @Body() dto: TriggerRecoveryDto,
  ) {
    return this.recoveryService.triggerSafeRecovery(
      req.workspace.id,
      req.user.id,
      incidentId,
      dto,
    );
  }
}
