import { Injectable, BadRequestException, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { WorkspaceRole } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { EmailService } from '../common/email.service';
import { AuditLogService } from '../common/audit-log.service';
import { RegisterDto } from './dto/register.dto';
import { LoginDto } from './dto/login.dto';
import * as bcrypt from 'bcrypt';
import * as crypto from 'crypto';

export interface SessionMeta {
  userAgent?: string;
  ipAddress?: string;
}

const VERIFY_TOKEN_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours
const RESET_TOKEN_TTL_MS = 60 * 60 * 1000; // 1 hour

@Injectable()
export class AuthService {
  constructor(
    private prisma: PrismaService,
    private jwt: JwtService,
    private emailService: EmailService,
    private auditLog: AuditLogService,
  ) {}

  private generateRefreshToken(): string {
    return crypto.randomBytes(40).toString('hex');
  }

  private hashToken(token: string): string {
    return crypto.createHash('sha256').update(token).digest('hex');
  }

  private buildDefaultWorkspaceSlug(firstName: string): string {
    const base = firstName
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 30);
    return `${base || 'workspace'}-${crypto.randomBytes(4).toString('hex')}`;
  }

  private async issueTokens(
    developerId: string,
    email: string,
    meta?: SessionMeta,
    familyId?: string,
  ) {
    const accessToken = this.jwt.sign(
      { sub: developerId, email },
      { expiresIn: '15m' },
    );

    const refreshToken = this.generateRefreshToken();
    const tokenHash = this.hashToken(refreshToken);
    const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);

    await this.prisma.refreshToken.create({
      data: {
        tokenHash,
        expiresAt,
        developerId,
        familyId: familyId ?? crypto.randomUUID(),
        userAgent: meta?.userAgent?.slice(0, 255),
        ipAddress: meta?.ipAddress?.slice(0, 64),
      },
    });

    return { accessToken, refreshToken };
  }

  async register(dto: RegisterDto) {
    const email = dto.email.trim().toLowerCase();
    const exists = await this.prisma.developer.findUnique({
      where: { email },
    });

    if (exists) throw new BadRequestException('Email already registered');

    const hashed = await bcrypt.hash(dto.password, 10);
    const verifyToken = crypto.randomBytes(32).toString('hex');
    const verifyTokenHash = this.hashToken(verifyToken);
    const verifyTokenExpiresAt = new Date(Date.now() + VERIFY_TOKEN_TTL_MS);

    const firstName = dto.firstName.trim();
    const lastName = dto.lastName.trim();
    const workspaceSlug = this.buildDefaultWorkspaceSlug(firstName);

    const created = await this.prisma.$transaction(async (tx) => {
      const developer = await tx.developer.create({
        data: {
          email,
          password: hashed,
          firstName,
          lastName,
          verifyTokenHash,
          verifyTokenExpiresAt,
        },
      });

      const workspace = await tx.workspace.create({
        data: {
          name: `${firstName}'s Workspace`,
          slug: workspaceSlug,
        },
      });

      await tx.workspaceMember.create({
        data: {
          workspaceId: workspace.id,
          developerId: developer.id,
          role: WorkspaceRole.OWNER,
        },
      });

      return { developer, workspace };
    });

    await this.emailService.sendVerificationEmail(email, verifyToken);

    return {
      message: 'Registration successful. Please verify your email.',
      workspace: {
        id: created.workspace.id,
        name: created.workspace.name,
        slug: created.workspace.slug,
      },
      ...(process.env.NODE_ENV !== 'production' ? { verifyToken } : {}),
    };
  }

  async login(dto: LoginDto, meta?: SessionMeta) {
    const email = dto.email.trim().toLowerCase();
    const developer = await this.prisma.developer.findUnique({
      where: { email },
      include: {
        memberships: {
          orderBy: { createdAt: 'asc' },
          include: {
            workspace: {
              select: { id: true, name: true, slug: true, plan: true },
            },
          },
        },
      },
    });

    if (!developer) throw new UnauthorizedException('Invalid credentials');

    const valid = await bcrypt.compare(dto.password, developer.password);
    if (!valid) throw new UnauthorizedException('Invalid credentials');

    if (!developer.isVerified) {
      throw new UnauthorizedException('Please verify your email first');
    }

    const tokens = await this.issueTokens(developer.id, developer.email, meta);

    return {
      ...tokens,
      developer: {
        id: developer.id,
        email: developer.email,
        firstName: developer.firstName,
        lastName: developer.lastName,
      },
      workspaces: (developer.memberships ?? []).map((m) => ({
        ...m.workspace,
        role: m.role,
      })),
    };
  }

  async verifyEmail(token: string) {
    const tokenHash = this.hashToken(token);

    const developer = await this.prisma.developer.findFirst({
      where: {
        OR: [{ verifyTokenHash: tokenHash }, { verifyToken: token }],
      },
    });

    if (!developer) throw new BadRequestException('Invalid verification token');

    if (
      developer.verifyTokenExpiresAt &&
      developer.verifyTokenExpiresAt < new Date()
    ) {
      throw new BadRequestException('Verification token has expired');
    }

    await this.prisma.developer.update({
      where: { id: developer.id },
      data: {
        isVerified: true,
        verifyToken: null,
        verifyTokenHash: null,
        verifyTokenExpiresAt: null,
      },
    });

    return { message: 'Email verified successfully' };
  }

  async forgotPassword(rawEmail: string) {
    const email = rawEmail.trim().toLowerCase();
    const developer = await this.prisma.developer.findUnique({
      where: { email },
      select: { id: true, email: true, isVerified: true },
    });

    let resetToken: string | undefined;

    if (developer && developer.isVerified) {
      resetToken = crypto.randomBytes(32).toString('hex');
      const passwordResetTokenHash = this.hashToken(resetToken);
      const passwordResetExpiresAt = new Date(Date.now() + RESET_TOKEN_TTL_MS);

      await this.prisma.developer.update({
        where: { id: developer.id },
        data: { passwordResetTokenHash, passwordResetExpiresAt },
      });

      await this.emailService.sendPasswordResetEmail(developer.email, resetToken);
    }

    return {
      message: 'If an account with that email exists, a password reset link has been sent.',
      ...(process.env.NODE_ENV !== 'production' && resetToken ? { resetToken } : {}),
    };
  }

  async resetPassword(token: string, newPassword: string) {
    const passwordResetTokenHash = this.hashToken(token);

    const developer = await this.prisma.developer.findFirst({
      where: { passwordResetTokenHash },
    });

    if (
      !developer ||
      !developer.passwordResetExpiresAt ||
      developer.passwordResetExpiresAt < new Date()
    ) {
      throw new BadRequestException('Invalid or expired password reset token');
    }

    const hashedPassword = await bcrypt.hash(newPassword, 10);

    await this.prisma.$transaction([
      this.prisma.developer.update({
        where: { id: developer.id },
        data: {
          password: hashedPassword,
          passwordResetTokenHash: null,
          passwordResetExpiresAt: null,
        },
      }),
      this.prisma.refreshToken.updateMany({
        where: { developerId: developer.id, revoked: false },
        data: { revoked: true },
      }),
    ]);

    await this.auditLog.log(developer.id, 'PASSWORD_RESET');

    return { message: 'Password reset successfully. Please log in again.' };
  }

  async getMe(developerId: string) {
    const developer = await this.prisma.developer.findUnique({
      where: { id: developerId },
      select: {
        id: true,
        email: true,
        firstName: true,
        lastName: true,
        isVerified: true,
        role: true,
        createdAt: true,
        memberships: {
          orderBy: { createdAt: 'asc' },
          include: {
            workspace: {
              select: { id: true, name: true, slug: true, plan: true },
            },
          },
        },
      },
    });

    if (!developer) return null;

    const { memberships, ...profile } = developer;
    return {
      ...profile,
      workspaces: (memberships ?? []).map((m) => ({
        ...m.workspace,
        role: m.role,
      })),
    };
  }

  async refresh(refreshToken: string, meta?: SessionMeta) {
    const tokenHash = this.hashToken(refreshToken);

    const storedToken = await this.prisma.refreshToken.findUnique({
      where: { tokenHash },
      include: { developer: true },
    });

    if (!storedToken) {
      throw new UnauthorizedException('Invalid refresh token');
    }

    if (storedToken.revoked) {
      // Reuse of an already-revoked token signals compromise — revoke all active tokens
      await this.prisma.refreshToken.updateMany({
        where: { developerId: storedToken.developerId, revoked: false },
        data: { revoked: true },
      });
      throw new UnauthorizedException('Refresh token has been revoked');
    }

    if (storedToken.expiresAt < new Date()) {
      throw new UnauthorizedException('Refresh token expired');
    }

    if (!storedToken.developer?.isVerified) {
      throw new UnauthorizedException('Account is inactive or unverified');
    }

    // Atomic single-use revocation prevents concurrent refresh race conditions
    const revokedResult = await this.prisma.refreshToken.updateMany({
      where: { id: storedToken.id, revoked: false },
      data: { revoked: true },
    });

    if (revokedResult.count !== 1) {
      await this.prisma.refreshToken.updateMany({
        where: { developerId: storedToken.developerId, revoked: false },
        data: { revoked: true },
      });
      throw new UnauthorizedException('Refresh token has been revoked');
    }

    return this.issueTokens(
      storedToken.developer.id,
      storedToken.developer.email,
      meta,
      storedToken.familyId,
    );
  }

  async logout(refreshToken: string) {
    const tokenHash = this.hashToken(refreshToken);

    await this.prisma.refreshToken.updateMany({
      where: { tokenHash },
      data: { revoked: true },
    });

    return { message: 'Logged out successfully' };
  }

  async logoutAll(developerId: string) {
    await this.prisma.refreshToken.updateMany({
      where: { developerId, revoked: false },
      data: { revoked: true },
    });

    await this.auditLog.log(developerId, 'LOGOUT_ALL_SESSIONS');

    return { message: 'All active sessions revoked' };
  }

  async listSessions(developerId: string) {
    return this.prisma.refreshToken.findMany({
      where: {
        developerId,
        revoked: false,
        expiresAt: { gt: new Date() },
      },
      orderBy: { createdAt: 'desc' },
      select: {
        id: true,
        familyId: true,
        userAgent: true,
        ipAddress: true,
        createdAt: true,
        expiresAt: true,
      },
    });
  }
}