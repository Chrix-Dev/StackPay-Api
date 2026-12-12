import { IsString, MinLength, MaxLength } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';

export class TriggerRecoveryDto {
  @ApiProperty({ description: 'Active workspace webhook ID to receive the signed recovery event' })
  @IsString()
  webhookId!: string;

  @ApiProperty({ example: 'Verified customer paid 15,000 NGN on Paystack; triggering idempotent fulfilment retry.' })
  @IsString()
  @MinLength(5)
  @MaxLength(500)
  reason!: string;
}
