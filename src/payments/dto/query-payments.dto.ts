import { IsOptional, IsString, IsEnum, IsInt, Min, Max } from 'class-validator';
import { Type } from 'class-transformer';
import { ApiPropertyOptional } from '@nestjs/swagger';
import {
  ApplicationFulfilmentStatus,
  KeyEnvironment,
  PaymentProviderStatus,
} from '@prisma/client';

export class QueryPaymentsDto {
  @ApiPropertyOptional({ description: 'Cursor (last payment ID from previous page)' })
  @IsOptional()
  @IsString()
  cursor?: string;

  @ApiPropertyOptional({ default: 20, minimum: 1, maximum: 100 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number = 20;

  @ApiPropertyOptional({ enum: KeyEnvironment })
  @IsOptional()
  @IsEnum(KeyEnvironment)
  environment?: KeyEnvironment;

  @ApiPropertyOptional({ enum: PaymentProviderStatus })
  @IsOptional()
  @IsEnum(PaymentProviderStatus)
  providerStatus?: PaymentProviderStatus;

  @ApiPropertyOptional({ enum: ApplicationFulfilmentStatus })
  @IsOptional()
  @IsEnum(ApplicationFulfilmentStatus)
  applicationStatus?: ApplicationFulfilmentStatus;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  providerConnectionId?: string;

  @ApiPropertyOptional({ description: 'Exact provider payment reference' })
  @IsOptional()
  @IsString()
  reference?: string;
}
