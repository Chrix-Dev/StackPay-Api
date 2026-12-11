import { BadRequestException, CallHandler, ExecutionContext } from '@nestjs/common';
import { of, throwError, lastValueFrom } from 'rxjs';
import { LoggingInterceptor } from '../logging.interceptor';
import { PrismaService } from '../../prisma/prisma.service';

describe('LoggingInterceptor', () => {
  const mockPrisma = {
    requestLog: {
      create: jest.fn(),
    },
  } as unknown as PrismaService;

  let interceptor: LoggingInterceptor;

  function createContext(statusCode = 200, user: any = { id: 'd1', apiKeyId: 'k1' }): ExecutionContext {
    return {
      switchToHttp: () => ({
        getRequest: () => ({ method: 'GET', path: '/api/v1/dashboard/stats', user }),
        getResponse: () => ({ statusCode }),
      }),
    } as unknown as ExecutionContext;
  }

  beforeEach(() => {
    jest.clearAllMocks();
    (mockPrisma.requestLog.create as jest.Mock).mockResolvedValue({});
    interceptor = new LoggingInterceptor(mockPrisma);
  });

  it('should log successful 2xx responses', async () => {
    const ctx = createContext(200);
    const next: CallHandler = { handle: () => of({ ok: true }) };

    await lastValueFrom(interceptor.intercept(ctx, next));

    expect(mockPrisma.requestLog.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        method: 'GET',
        path: '/api/v1/dashboard/stats',
        statusCode: 200,
        developerId: 'd1',
        apiKeyId: 'k1',
      }),
    });
  });

  it('should log HttpException 4xx error responses', async () => {
    const ctx = createContext(200);
    const next: CallHandler = {
      handle: () => throwError(() => new BadRequestException('Bad input')),
    };

    await expect(lastValueFrom(interceptor.intercept(ctx, next))).rejects.toThrow(
      BadRequestException,
    );

    expect(mockPrisma.requestLog.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        statusCode: 400,
        developerId: 'd1',
      }),
    });
  });

  it('should log unexpected errors as statusCode 500', async () => {
    const ctx = createContext(200);
    const next: CallHandler = {
      handle: () => throwError(() => new Error('Boom')),
    };

    await expect(lastValueFrom(interceptor.intercept(ctx, next))).rejects.toThrow('Boom');

    expect(mockPrisma.requestLog.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        statusCode: 500,
        developerId: 'd1',
      }),
    });
  });

  it('should not fail request if RequestLog write rejects', async () => {
    (mockPrisma.requestLog.create as jest.Mock).mockRejectedValue(new Error('DB down'));
    const ctx = createContext(200);
    const next: CallHandler = { handle: () => of({ ok: true }) };

    const result = await lastValueFrom(interceptor.intercept(ctx, next));
    expect(result).toEqual({ ok: true });
  });
});
