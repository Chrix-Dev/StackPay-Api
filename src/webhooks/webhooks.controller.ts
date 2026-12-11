import { Controller, Get, Post, Delete, Body, Param, UseGuards, Req } from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { ApiTags, ApiBearerAuth } from '@nestjs/swagger';
import { WorkspaceRole } from '@prisma/client';
import { WorkspaceGuard } from '../workspaces/guards/workspace.guard';
import { WorkspaceRoles } from '../workspaces/decorators/workspace-roles.decorator';
import { WebhooksService } from './webhooks.service';
import { CreateWebhookDto } from './dto/create-webhook.dto';

@ApiTags('Webhooks')
@ApiBearerAuth()
@UseGuards(AuthGuard('jwt'), WorkspaceGuard)
@Controller('api/v1/webhooks')
export class WebhooksController {
  constructor(private webhooksService: WebhooksService) {}

  @Get()
  listWebhooks(@Req() req: any) {
    return this.webhooksService.listWebhooks(req.workspace.id);
  }

  @Post()
  @WorkspaceRoles(WorkspaceRole.OWNER, WorkspaceRole.ADMIN)
  createWebhook(@Req() req: any, @Body() dto: CreateWebhookDto) {
    return this.webhooksService.createWebhook(req.user.id, req.workspace.id, dto);
  }

  @Delete(':id')
  @WorkspaceRoles(WorkspaceRole.OWNER, WorkspaceRole.ADMIN)
  deleteWebhook(@Req() req: any, @Param('id') id: string) {
    return this.webhooksService.deleteWebhook(req.workspace.id, id);
  }

  @Get(':id/deliveries')
  getDeliveries(@Req() req: any, @Param('id') id: string) {
    return this.webhooksService.getDeliveries(req.workspace.id, id);
  }

  @Post(':id/test')
  @WorkspaceRoles(WorkspaceRole.OWNER, WorkspaceRole.ADMIN)
  testWebhook(@Req() req: any, @Param('id') id: string) {
    return this.webhooksService.testWebhook(req.workspace.id, id);
  }
}