import { Test, TestingModule } from '@nestjs/testing';
import { AuthService } from '../auth.service';
import { PrismaService } from '../../prisma/prisma.service';
import { JwtService } from '@nestjs/jwt';
import { EmailService } from '../../common/email.service';
import { AuditLogService } from '../../common/audit-log.service';
import { BadRequestException, UnauthorizedException } from '@nestjs/common';
import * as bcrypt from 'bcrypt';

const mockPrisma = {
  developer: {
    findUnique: jest.fn(),
    findFirst: jest.fn(),
    create: jest.fn(),
    update: jest.fn(),
  },
  workspace: {
    create: jest.fn(),
  },
  workspaceMember: {
    create: jest.fn(),
  },
  refreshToken: {
    create: jest.fn(),
    findUnique: jest.fn(),
    findMany: jest.fn(),
    update: jest.fn(),
    updateMany: jest.fn(),
  },
  $transaction: jest.fn(),
};

const mockJwt = {
  sign: jest.fn().mockReturnValue('mock-access-token'),
};

const mockEmail = {
  sendVerificationEmail: jest.fn().mockResolvedValue({ delivered: true, provider: 'dev-log' }),
  sendPasswordResetEmail: jest.fn().mockResolvedValue({ delivered: true, provider: 'dev-log' }),
};

const mockAuditLog = {
  log: jest.fn().mockResolvedValue(undefined),
};

describe('AuthService', () => {
  let authService: AuthService;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        AuthService,
        { provide: PrismaService, useValue: mockPrisma },
        { provide: JwtService, useValue: mockJwt },
        { provide: EmailService, useValue: mockEmail },
        { provide: AuditLogService, useValue: mockAuditLog },
      ],
    }).compile();

    authService = module.get<AuthService>(AuthService);
    jest.clearAllMocks();
    mockJwt.sign.mockReturnValue('mock-access-token');
  });

  describe('register', () => {
    it('should throw if email already exists', async () => {
      mockPrisma.developer.findUnique.mockResolvedValue({ id: '1', email: 'test@test.com' });

      await expect(
        authService.register({
          email: 'test@test.com',
          password: 'password123',
          firstName: 'Chris',
          lastName: 'Test',
        }),
      ).rejects.toThrow(BadRequestException);
    });

    it('should create developer, default workspace, send email, and return verifyToken in non-prod', async () => {
      const prevEnv = process.env.NODE_ENV;
      process.env.NODE_ENV = 'test';
      mockPrisma.developer.findUnique.mockResolvedValue(null);

      const txDeveloperCreate = jest.fn().mockResolvedValue({
        id: 'dev-1',
        email: 'new@test.com',
      });
      const txWorkspaceCreate = jest.fn().mockResolvedValue({
        id: 'ws-1',
        name: "Chris's Workspace",
        slug: 'chris-1234',
      });
      const txMemberCreate = jest.fn().mockResolvedValue({ id: 'mem-1' });

      mockPrisma.$transaction.mockImplementation(async (cb: any) =>
        cb({
          developer: { create: txDeveloperCreate },
          workspace: { create: txWorkspaceCreate },
          workspaceMember: { create: txMemberCreate },
        }),
      );

      const result = await authService.register({
        email: '  New@Test.com  ',
        password: 'password123',
        firstName: 'Chris',
        lastName: 'Test',
      });

      process.env.NODE_ENV = prevEnv;
      expect(result.message).toBe('Registration successful. Please verify your email.');
      expect(result.verifyToken).toBeDefined();
      expect(result.workspace.id).toBe('ws-1');
      expect(txDeveloperCreate).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            email: 'new@test.com',
            verifyTokenHash: expect.any(String),
            verifyTokenExpiresAt: expect.any(Date),
          }),
        }),
      );
      expect(mockEmail.sendVerificationEmail).toHaveBeenCalledWith(
        'new@test.com',
        result.verifyToken,
      );
    });

    it('should omit verifyToken from response in production', async () => {
      const prevEnv = process.env.NODE_ENV;
      process.env.NODE_ENV = 'production';
      mockPrisma.developer.findUnique.mockResolvedValue(null);

      mockPrisma.$transaction.mockImplementation(async (cb: any) =>
        cb({
          developer: { create: jest.fn().mockResolvedValue({ id: '1', email: 'prod@test.com' }) },
          workspace: { create: jest.fn().mockResolvedValue({ id: 'ws-1', name: 'W', slug: 'w-1' }) },
          workspaceMember: { create: jest.fn().mockResolvedValue({ id: 'm-1' }) },
        }),
      );

      const result = await authService.register({
        email: 'prod@test.com',
        password: 'password123',
        firstName: 'Chris',
        lastName: 'Test',
      });

      process.env.NODE_ENV = prevEnv;
      expect(result.verifyToken).toBeUndefined();
    });
  });

  describe('login', () => {
    it('should throw if developer not found', async () => {
      mockPrisma.developer.findUnique.mockResolvedValue(null);

      await expect(
        authService.login({ email: 'nobody@test.com', password: 'password123' }),
      ).rejects.toThrow(UnauthorizedException);
    });

    it('should throw if password is wrong', async () => {
      mockPrisma.developer.findUnique.mockResolvedValue({
        id: '1',
        email: 'chris@test.com',
        password: await bcrypt.hash('correctpassword', 10),
        isVerified: true,
        memberships: [],
      });

      await expect(
        authService.login({ email: 'chris@test.com', password: 'wrongpassword' }),
      ).rejects.toThrow(UnauthorizedException);
    });

    it('should throw if email not verified', async () => {
      const hashed = await bcrypt.hash('password123', 10);
      mockPrisma.developer.findUnique.mockResolvedValue({
        id: '1',
        email: 'chris@test.com',
        password: hashed,
        isVerified: false,
        memberships: [],
      });

      await expect(
        authService.login({ email: 'chris@test.com', password: 'password123' }),
      ).rejects.toThrow(UnauthorizedException);
    });

    it('should return tokens and workspaces on successful login', async () => {
      const hashed = await bcrypt.hash('password123', 10);
      mockPrisma.developer.findUnique.mockResolvedValue({
        id: '1',
        email: 'chris@test.com',
        password: hashed,
        isVerified: true,
        firstName: 'Chris',
        lastName: 'Test',
        memberships: [
          {
            role: 'OWNER',
            workspace: { id: 'ws-1', name: 'Chris Workspace', slug: 'chris-1', plan: 'FREE' },
          },
        ],
      });
      mockPrisma.refreshToken.create.mockResolvedValue({});

      const result = await authService.login({
        email: 'chris@test.com',
        password: 'password123',
      });

      expect(result.accessToken).toBe('mock-access-token');
      expect(result.refreshToken).toBeDefined();
      expect(result.developer.email).toBe('chris@test.com');
      expect(result.workspaces).toHaveLength(1);
    });
  });

  describe('verifyEmail', () => {
    it('should throw if token is invalid', async () => {
      mockPrisma.developer.findFirst.mockResolvedValue(null);

      await expect(authService.verifyEmail('invalid-token')).rejects.toThrow(
        BadRequestException,
      );
    });

    it('should throw if verification token is expired', async () => {
      mockPrisma.developer.findFirst.mockResolvedValue({
        id: '1',
        verifyTokenExpiresAt: new Date(Date.now() - 10000),
      });

      await expect(authService.verifyEmail('expired-token')).rejects.toThrow(
        BadRequestException,
      );
    });

    it('should verify email and clear hashed & legacy token fields', async () => {
      mockPrisma.developer.findFirst.mockResolvedValue({
        id: '1',
        verifyTokenExpiresAt: new Date(Date.now() + 60000),
      });
      mockPrisma.developer.update.mockResolvedValue({});

      const result = await authService.verifyEmail('valid-token');
      expect(result.message).toBe('Email verified successfully');
      expect(mockPrisma.developer.update).toHaveBeenCalledWith({
        where: { id: '1' },
        data: {
          isVerified: true,
          verifyToken: null,
          verifyTokenHash: null,
          verifyTokenExpiresAt: null,
        },
      });
    });
  });

  describe('password reset', () => {
    it('forgotPassword should return generic message even for unknown email', async () => {
      mockPrisma.developer.findUnique.mockResolvedValue(null);

      const res = await authService.forgotPassword('missing@test.com');
      expect(res.message).toContain('If an account with that email exists');
      expect(mockEmail.sendPasswordResetEmail).not.toHaveBeenCalled();
    });

    it('resetPassword should reject expired token', async () => {
      mockPrisma.developer.findFirst.mockResolvedValue({
        id: 'd1',
        passwordResetExpiresAt: new Date(Date.now() - 5000),
      });

      await expect(
        authService.resetPassword('expired-reset', 'NewPass123!'),
      ).rejects.toThrow(BadRequestException);
    });

    it('resetPassword should update password, revoke all active refresh tokens, and audit log', async () => {
      mockPrisma.developer.findFirst.mockResolvedValue({
        id: 'd1',
        passwordResetExpiresAt: new Date(Date.now() + 60000),
      });
      mockPrisma.$transaction.mockResolvedValue([]);

      const res = await authService.resetPassword('valid-reset', 'NewPass123!');

      expect(res.message).toContain('Password reset successfully');
      expect(mockPrisma.$transaction).toHaveBeenCalledTimes(1);
      expect(mockAuditLog.log).toHaveBeenCalledWith('d1', 'PASSWORD_RESET');
    });
  });

  describe('refresh & sessions', () => {
    it('should throw if refresh token not found', async () => {
      mockPrisma.refreshToken.findUnique.mockResolvedValue(null);

      await expect(authService.refresh('invalid-token')).rejects.toThrow(
        UnauthorizedException,
      );
    });

    it('should throw and revoke all user tokens if refresh token is already revoked', async () => {
      mockPrisma.refreshToken.findUnique.mockResolvedValue({
        id: 'rt1',
        developerId: 'd1',
        familyId: 'fam-1',
        revoked: true,
        expiresAt: new Date(Date.now() + 10000),
        developer: { id: 'd1', email: 'chris@test.com', isVerified: true },
      });
      mockPrisma.refreshToken.updateMany.mockResolvedValue({ count: 2 });

      await expect(authService.refresh('some-token')).rejects.toThrow(
        UnauthorizedException,
      );

      expect(mockPrisma.refreshToken.updateMany).toHaveBeenCalledWith({
        where: { developerId: 'd1', revoked: false },
        data: { revoked: true },
      });
    });

    it('should throw if refresh token is expired', async () => {
      mockPrisma.refreshToken.findUnique.mockResolvedValue({
        id: 'rt1',
        developerId: 'd1',
        revoked: false,
        expiresAt: new Date(Date.now() - 10000),
        developer: { id: 'd1', email: 'chris@test.com', isVerified: true },
      });

      await expect(authService.refresh('some-token')).rejects.toThrow(
        UnauthorizedException,
      );
    });

    it('should throw if developer account is deactivated', async () => {
      mockPrisma.refreshToken.findUnique.mockResolvedValue({
        id: 'rt1',
        developerId: 'd1',
        revoked: false,
        expiresAt: new Date(Date.now() + 100000),
        developer: { id: 'd1', email: 'chris@test.com', isVerified: false },
      });

      await expect(authService.refresh('some-token')).rejects.toThrow(
        UnauthorizedException,
      );
    });

    it('should throw and revoke all tokens on concurrent refresh race', async () => {
      mockPrisma.refreshToken.findUnique.mockResolvedValue({
        id: 'rt1',
        developerId: 'd1',
        familyId: 'fam-1',
        revoked: false,
        expiresAt: new Date(Date.now() + 100000),
        developer: { id: 'd1', email: 'chris@test.com', isVerified: true },
      });
      mockPrisma.refreshToken.updateMany
        .mockResolvedValueOnce({ count: 0 })
        .mockResolvedValueOnce({ count: 1 });

      await expect(authService.refresh('raced-token')).rejects.toThrow(
        UnauthorizedException,
      );
      expect(mockPrisma.refreshToken.updateMany).toHaveBeenLastCalledWith({
        where: { developerId: 'd1', revoked: false },
        data: { revoked: true },
      });
    });

    it('should return new token pair preserving familyId on valid refresh token', async () => {
      mockPrisma.refreshToken.findUnique.mockResolvedValue({
        id: 'rt1',
        developerId: 'd1',
        familyId: 'fam-1',
        revoked: false,
        expiresAt: new Date(Date.now() + 100000),
        developer: { id: 'd1', email: 'chris@test.com', isVerified: true },
      });
      mockPrisma.refreshToken.updateMany.mockResolvedValue({ count: 1 });
      mockPrisma.refreshToken.create.mockResolvedValue({});

      const result = await authService.refresh('valid-token');

      expect(result.accessToken).toBeDefined();
      expect(result.refreshToken).toBeDefined();
      expect(mockPrisma.refreshToken.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ familyId: 'fam-1' }),
        }),
      );
    });

    it('logoutAll should revoke all active sessions for user', async () => {
      mockPrisma.refreshToken.updateMany.mockResolvedValue({ count: 3 });

      const res = await authService.logoutAll('d1');
      expect(res.message).toBe('All active sessions revoked');
      expect(mockPrisma.refreshToken.updateMany).toHaveBeenCalledWith({
        where: { developerId: 'd1', revoked: false },
        data: { revoked: true },
      });
    });
  });

  describe('logout', () => {
    it('should revoke refresh token on logout', async () => {
      mockPrisma.refreshToken.updateMany.mockResolvedValue({ count: 1 });

      const result = await authService.logout('some-token');

      expect(result.message).toBe('Logged out successfully');
      expect(mockPrisma.refreshToken.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          data: { revoked: true },
        }),
      );
    });
  });
});
