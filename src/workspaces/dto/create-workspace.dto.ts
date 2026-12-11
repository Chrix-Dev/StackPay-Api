import { IsString, MinLength, MaxLength } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';

export class CreateWorkspaceDto {
  @ApiProperty({ example: 'Acme Payments Ltd' })
  @IsString()
  @MinLength(2)
  @MaxLength(80)
  name!: string;
}
