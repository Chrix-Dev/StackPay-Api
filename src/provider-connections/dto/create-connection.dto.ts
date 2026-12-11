import {
  IsString,
  IsEnum,
  IsOptional,
  MinLength,
  MaxLength,
} from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';
import { KeyEnvironment, PaymentProviderType } from '@prisma/client';

export class CreateConnectionDto {
  @ApiProperty({ example: 'Paystack Live Checkout' })
  @IsString()
  @MinLength(2)
  @MaxLength(80)
  label!: string;

  @ApiProperty({
    enum: PaymentProviderType,
    default: PaymentProviderType.PAYSTACK,
    required: false,
  })
  @IsEnum(PaymentProviderType)
  @IsOptional()
  provider?: PaymentProviderType;

  @ApiProperty({ enum: KeyEnvironment, example: KeyEnvironment.TEST })
  @IsEnum(KeyEnvironment)
  environment!: KeyEnvironment;

  @ApiProperty({ example: 'sk_test_...' })
  @IsString()
  @MinLength(20)
  secretKey!: string;

  @ApiProperty({
    required: false,
    description: 'Optional separate webhook signing secret (defaults to secretKey for Paystack)',
  })
  @IsString()
  @MinLength(10)
  @IsOptional()
  webhookSecret?: string;
}
