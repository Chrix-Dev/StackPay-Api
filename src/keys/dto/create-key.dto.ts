import { IsString, IsOptional, IsEnum, IsArray, IsIn } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';

export enum KeyEnvironment {
  TEST = 'TEST',
  LIVE = 'LIVE',
}

export const ALLOWED_API_KEY_SCOPES = [
  'outcomes:write',
  'payments:read',
  'incidents:read',
] as const;

export class CreateKeyDto {
  @ApiProperty({ example: 'Production' })
  @IsString()
  name!: string;

  @ApiProperty({ enum: KeyEnvironment, example: KeyEnvironment.TEST, required: false })
  @IsEnum(KeyEnvironment)
  @IsOptional()
  environment?: KeyEnvironment;

  @ApiProperty({
    example: ['outcomes:write', 'payments:read'],
    required: false,
    isArray: true,
    enum: ALLOWED_API_KEY_SCOPES,
  })
  @IsArray()
  @IsIn(ALLOWED_API_KEY_SCOPES, { each: true })
  @IsOptional()
  scopes?: string[];
}