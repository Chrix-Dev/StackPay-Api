import { IsEmail, IsEnum, IsOptional } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';
import { WorkspaceRole } from '@prisma/client';

export class AddMemberDto {
  @ApiProperty({ example: 'ops@acme.com' })
  @IsEmail()
  email!: string;

  @ApiProperty({ enum: WorkspaceRole, required: false, default: WorkspaceRole.MEMBER })
  @IsEnum(WorkspaceRole)
  @IsOptional()
  role?: WorkspaceRole;
}
