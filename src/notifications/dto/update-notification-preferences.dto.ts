import {
  IsBoolean,
  IsOptional,
  IsArray,
  IsEmail,
  IsEnum,
  ArrayMaxSize,
} from 'class-validator';
import { ApiPropertyOptional } from '@nestjs/swagger';
import { IncidentSeverity, IncidentType } from '@prisma/client';

export class UpdateNotificationPreferencesDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  emailEnabled?: boolean;

  @ApiPropertyOptional({ type: [String], example: ['ops@merchant.com'] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @IsEmail({}, { each: true })
  recipientEmails?: string[];

  @ApiPropertyOptional({ enum: IncidentSeverity })
  @IsOptional()
  @IsEnum(IncidentSeverity)
  minSeverity?: IncidentSeverity;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  notifyOnIncidentOpened?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  notifyOnIncidentResolved?: boolean;

  @ApiPropertyOptional({ enum: IncidentType, isArray: true })
  @IsOptional()
  @IsArray()
  @IsEnum(IncidentType, { each: true })
  mutedIncidentTypes?: IncidentType[];
}
