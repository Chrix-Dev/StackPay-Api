import {
  Controller,
  Post,
  Param,
  Body,
  Req,
  Headers as NestHeaders,
  HttpCode,
  UseGuards,
  type RawBodyRequest,
} from '@nestjs/common';
import type { Request } from 'express';
import { AuthGuard } from '@nestjs/passport';
import { ApiTags, ApiBearerAuth } from '@nestjs/swagger';
import { WorkspaceRole } from '@prisma/client';
import { WorkspaceGuard } from '../workspaces/guards/workspace.guard';
import { WorkspaceRoles } from '../workspaces/decorators/workspace-roles.decorator';
import { IngestionService } from './ingestion.service';

@ApiTags('Ingestion')
@Controller('api/v1')
export class IngestionController {
  constructor(private readonly ingestionService: IngestionService) {}

  @Post('ingest/webhooks/paystack/:connectionId')
  @HttpCode(200)
  handlePaystackWebhook(
    @Param('connectionId') connectionId: string,
    @NestHeaders('x-paystack-signature') signature: string | undefined,
    @Req() req: RawBodyRequest<Request>,
    @Body() payload: any,
  ) {
    return this.ingestionService.handlePaystackWebhook(
      connectionId,
      signature,
      payload,
      req.rawBody,
    );
  }

  @Post('connections/:id/sync')
  @ApiBearerAuth()
  @UseGuards(AuthGuard('jwt'), WorkspaceGuard)
  @WorkspaceRoles(WorkspaceRole.OWNER, WorkspaceRole.ADMIN)
  triggerConnectionSync(@Req() req: any, @Param('id') id: string) {
    return this.ingestionService.enqueueConnectionPoll(req.workspace.id, id);
  }
}
