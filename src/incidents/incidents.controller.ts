import {
  Controller,
  Get,
  Patch,
  Param,
  Query,
  Body,
  UseGuards,
  Req,
} from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { ApiTags, ApiBearerAuth } from '@nestjs/swagger';
import { WorkspaceGuard } from '../workspaces/guards/workspace.guard';
import { IncidentsService } from './incidents.service';
import { QueryIncidentsDto } from './dto/query-incidents.dto';
import { AssignIncidentDto } from './dto/assign-incident.dto';
import { SnoozeIncidentDto } from './dto/snooze-incident.dto';
import { ResolveIncidentDto } from './dto/resolve-incident.dto';

@ApiTags('Incidents')
@ApiBearerAuth()
@UseGuards(AuthGuard('jwt'), WorkspaceGuard)
@Controller('api/v1/incidents')
export class IncidentsController {
  constructor(private readonly incidentsService: IncidentsService) {}

  @Get()
  listIncidents(@Req() req: any, @Query() query: QueryIncidentsDto) {
    return this.incidentsService.listIncidents(req.workspace.id, query);
  }

  @Get('summary')
  getSummary(@Req() req: any) {
    return this.incidentsService.getSummary(req.workspace.id);
  }

  @Get(':id')
  getIncidentDetail(@Req() req: any, @Param('id') id: string) {
    return this.incidentsService.getIncidentDetail(req.workspace.id, id);
  }

  @Patch(':id/investigate')
  markInvestigating(@Req() req: any, @Param('id') id: string) {
    return this.incidentsService.markInvestigating(
      req.workspace.id,
      req.user.id,
      id,
    );
  }

  @Patch(':id/assign')
  assignIncident(
    @Req() req: any,
    @Param('id') id: string,
    @Body() dto: AssignIncidentDto,
  ) {
    return this.incidentsService.assignIncident(
      req.workspace.id,
      req.user.id,
      id,
      dto.assigneeDeveloperId,
    );
  }

  @Patch(':id/snooze')
  snoozeIncident(
    @Req() req: any,
    @Param('id') id: string,
    @Body() dto: SnoozeIncidentDto,
  ) {
    return this.incidentsService.snoozeIncident(
      req.workspace.id,
      req.user.id,
      id,
      dto,
    );
  }

  @Patch(':id/resolve')
  resolveIncident(
    @Req() req: any,
    @Param('id') id: string,
    @Body() dto: ResolveIncidentDto,
  ) {
    return this.incidentsService.resolveIncident(
      req.workspace.id,
      req.user.id,
      id,
      dto,
    );
  }
}
