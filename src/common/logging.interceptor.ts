import {
  Injectable,
  NestInterceptor,
  ExecutionContext,
  CallHandler,
  HttpException,
  Logger,
} from '@nestjs/common';
import { Observable, tap } from 'rxjs';
import { PrismaService } from '../prisma/prisma.service';

@Injectable()
export class LoggingInterceptor implements NestInterceptor {
  private readonly logger = new Logger(LoggingInterceptor.name);

  constructor(private prisma: PrismaService) {}

  private recordLog(
    request: any,
    statusCode: number,
    duration: number,
  ): void {
    const user = request.user;
    if (!user?.id) return;

    void this.prisma.requestLog
      .create({
        data: {
          method: request.method,
          path: request.path ?? request.url,
          statusCode,
          duration,
          developerId: user.id,
          workspaceId: request.workspace?.id ?? user.workspaceId ?? null,
          apiKeyId: user.apiKeyId ?? null,
        },
      })
      .catch((err: unknown) => {
        this.logger.warn(
          `Failed to persist RequestLog: ${err instanceof Error ? err.message : String(err)}`,
        );
      });
  }

  intercept(context: ExecutionContext, next: CallHandler): Observable<any> {
    const request = context.switchToHttp().getRequest();
    const start = Date.now();

    return next.handle().pipe(
      tap({
        next: () => {
          const duration = Date.now() - start;
          const response = context.switchToHttp().getResponse();
          this.recordLog(request, response.statusCode, duration);
        },
        error: (err: unknown) => {
          const duration = Date.now() - start;
          const statusCode =
            err instanceof HttpException ? err.getStatus() : 500;
          this.recordLog(request, statusCode, duration);
        },
      }),
    );
  }
}