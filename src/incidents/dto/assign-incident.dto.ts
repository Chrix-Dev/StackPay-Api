import { IsString, IsOptional } from 'class-validator';
import { ApiPropertyOptional } from '@nestjs/swagger';

export class AssignIncidentDto {
  @ApiPropertyOptional({
    description: 'Workspace member developer ID to assign (omit or null to unassign)',
  })
  @IsOptional()
  @IsString()
  assigneeDeveloperId?: string | null;
}
