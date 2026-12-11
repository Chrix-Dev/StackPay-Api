import { IsString, IsOptional, MinLength } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';

export class RotateConnectionSecretDto {
  @ApiProperty({ example: 'sk_test_new_rotated_key...' })
  @IsString()
  @MinLength(20)
  secretKey!: string;

  @ApiProperty({ required: false })
  @IsString()
  @MinLength(10)
  @IsOptional()
  webhookSecret?: string;
}
