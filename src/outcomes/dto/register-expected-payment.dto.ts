import {
  IsString,
  IsEnum,
  IsOptional,
  IsInt,
  Min,
  Max,
  Matches,
  IsEmail,
  IsObject,
} from 'class-validator';
import { Type } from 'class-transformer';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { KeyEnvironment, PaymentProviderType } from '@prisma/client';

export class RegisterExpectedPaymentDto {
  @ApiProperty({ example: 'ps_ref_15000_abc' })
  @IsString()
  @Matches(/^[A-Za-z0-9._-]{1,128}$/, {
    message: 'reference must contain only alphanumeric, dot, underscore, or hyphen characters',
  })
  reference!: string;

  @ApiProperty({ example: 1500000, description: 'Expected amount in integer minor units' })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  expectedAmountMinor!: number;

  @ApiPropertyOptional({ example: 'NGN', default: 'NGN' })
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

  @ApiPropertyOptional({ example: 30, minimum: 1, maximum: 1440 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(1440)
  expiresInMinutes?: number;

  @ApiPropertyOptional({ example: 'customer@example.com' })
  @IsOptional()
  @IsEmail()
  customerEmail?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsObject()
  metadata?: Record<string, any>;
}
