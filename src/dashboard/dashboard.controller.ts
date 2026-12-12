import { Controller, Get, Param, UseGuards, Req } from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { ApiTags, ApiBearerAuth } from '@nestjs/swagger';
import { WorkspaceGuard } from '../workspaces/guards/workspace.guard';
import { DashboardService } from './dashboard.service';

@ApiTags('Dashboard')
@ApiBearerAuth()
@UseGuards(AuthGuard('jwt'), WorkspaceGuard)
@Controller('api/v1/dashboard')
export class DashboardController {
  constructor(private dashboardService: DashboardService) {}

  @Get('overview')
  getOverview(@Req() req: any) {
    return this.dashboardService.getOverview(req.workspace.id);
  }

  @Get('usage')
  getUsage(@Req() req: any) {
    return this.dashboardService.getUsage(req.workspace.id);
  }

  @Get('stats')
  getStats(@Req() req: any) {
    return this.dashboardService.getStats(req.workspace.id);
  }

  @Get('logs')
  getLogs(@Req() req: any) {
    return this.dashboardService.getLogs(req.workspace.id);
  }

  @Get('logs/:id')
  getLog(@Req() req: any, @Param('id') id: string) {
    return this.dashboardService.getLog(req.workspace.id, id);
  }

  @Get('audit-logs')
  getAuditLogs(@Req() req: any) {
    return this.dashboardService.getAuditLogs(req.user.id, req.workspace.id);
  }
}