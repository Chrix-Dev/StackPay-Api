import {
  Controller,
  Get,
  Put,
  Post,
  Body,
  Query,
  UseGuards,
  Req,
} from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { ApiTags, ApiBearerAuth } from '@nestjs/swagger';
import { WorkspaceRole } from '@prisma/client';
import { WorkspaceGuard } from '../workspaces/guards/workspace.guard';
import { WorkspaceRoles } from '../workspaces/decorators/workspace-roles.decorator';
import { NotificationsService } from './notifications.service';
import { UpdateNotificationPreferencesDto } from './dto/update-notification-preferences.dto';

@ApiTags('Notifications')
@ApiBearerAuth()
@UseGuards(AuthGuard('jwt'), WorkspaceGuard)
@Controller('api/v1/notifications')
export class NotificationsController {
  constructor(private readonly notificationsService: NotificationsService) {}

  @Get('preferences')
  getPreferences(@Req() req: any) {
    return this.notificationsService.getPreferences(req.workspace.id);
  }

  @Put('preferences')
  @WorkspaceRoles(WorkspaceRole.OWNER, WorkspaceRole.ADMIN)
  updatePreferences(
    @Req() req: any,
    @Body() dto: UpdateNotificationPreferencesDto,
  ) {
    return this.notificationsService.updatePreferences(
      req.user.id,
      req.workspace.id,
      dto,
    );
  }

  @Get('deliveries')
  listDeliveries(@Req() req: any, @Query('limit') limit?: string) {
    const parsedLimit = limit ? Number.parseInt(limit, 10) : 50;
    return this.notificationsService.listDeliveries(
      req.workspace.id,
      Number.isFinite(parsedLimit) ? parsedLimit : 50,
    );
  }

  @Post('test')
  @WorkspaceRoles(WorkspaceRole.OWNER, WorkspaceRole.ADMIN)
  sendTest(@Req() req: any) {
    return this.notificationsService.sendTestNotification(
      req.user.id,
      req.workspace.id,
      req.user.email,
    );
  }
}
