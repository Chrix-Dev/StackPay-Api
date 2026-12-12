import { IsString, MinLength, MaxLength } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';

export class ResolveIncidentDto {
  @ApiProperty({ example: 'Verified customer subscription was activated manually after Paystack confirmation' })
  @IsString()
  @MinLength(3)
  @MaxLength(1000)
  resolutionNote!: string;
}
