import { IsIn } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';
import { ConnectionStatus } from '@prisma/client';

export class UpdateConnectionStatusDto {
  @ApiProperty({ enum: [ConnectionStatus.ACTIVE, ConnectionStatus.DISABLED] })
  @IsIn([ConnectionStatus.ACTIVE, ConnectionStatus.DISABLED])
  status!: 'ACTIVE' | 'DISABLED';
}
