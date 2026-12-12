import {
  IsString,
  IsEnum,
  IsOptional,
  IsDateString,
  IsInt,
  Min,
  MaxLength,
  Matches,
  IsObject,
} from 'class-validator';
import { Type } from 'class-transformer';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { KeyEnvironment, OutcomeStatus, PaymentProviderType } from '@prisma/client';

export class ReportOutcomeDto {
  @ApiProperty({ example: 'ps_ref_15000_abc' })
  @IsString()
  @Matches(/^[A-Za-z0-9._-]{1,128}$/, {
    message: 'reference must contain only alphanumeric, dot, underscore, or hyphen characters',
  })
  reference!: string;

  @ApiProperty({ enum: OutcomeStatus, example: OutcomeStatus.FULFILLED })
  @IsEnum(OutcomeStatus)
  status!: OutcomeStatus;

  @ApiPropertyOptional({
    example: 1500000,
    description: 'Fulfilled amount in integer minor units (e.g. kobo for NGN)',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  amountMinor?: number;

  @ApiPropertyOptional({ example: 'NGN' })
  @IsOptional()
  @IsString()
  @Matches(/^[A-Za-z]{3}$/, { message: 'currency must be a 3-letter ISO code' })
  currency?: string;

  @ApiPropertyOptional({ enum: PaymentProviderType, default: PaymentProviderType.PAYSTACK })
  @IsOptional()
  @IsEnum(PaymentProviderType)
  provider?: PaymentProviderType;

  @ApiPropertyOptional({ enum: KeyEnvironment })
  @IsOptional()
  @IsEnum(KeyEnvironment)
  environment?: KeyEnvironment;

  @ApiPropertyOptional({ example: 'idem_outcome_order_9812' })
  @IsOptional()
  @IsString()
  @MaxLength(128)
  idempotencyKey?: string;

  @ApiPropertyOptional({ example: '2026-12-11T23:55:00.000Z' })
  @IsOptional()
  @IsDateString()
  occurredAt?: string;

  @ApiPropertyOptional({ example: 'Subscription activation timed out' })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  failureReason?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsObject()
  metadata?: Record<string, any>;
}
