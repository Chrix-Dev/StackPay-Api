import { IsDateString, IsOptional, IsString, MaxLength } from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class SnoozeIncidentDto {
  @ApiProperty({ example: '2026-12-12T12:00:00.000Z' })
  @IsDateString()
  snoozedUntil!: string;

  @ApiPropertyOptional({ example: 'Waiting for bank settlement confirmation' })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string;
}
