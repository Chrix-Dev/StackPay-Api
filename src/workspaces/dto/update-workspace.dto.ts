import { IsString, MinLength, MaxLength } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';

export class UpdateWorkspaceDto {
  @ApiProperty({ example: 'Acme Payments Nigeria' })
  @IsString()
  @MinLength(2)
  @MaxLength(80)
  name!: string;
}
