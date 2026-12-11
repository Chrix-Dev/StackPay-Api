import { ExecutionContext, ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { RolesGuard } from '../guards/roles.guard';
import { AdminController } from '../../admin/admin.controller';

describe('RolesGuard', () => {
  let reflector: Reflector;
  let guard: RolesGuard;

  function createContext(
    user: { id?: string; role?: string } | undefined,
    handler: (...args: any[]) => any,
    controllerClass: any,
  ): ExecutionContext {
    return {
      getHandler: () => handler,
      getClass: () => controllerClass,
      switchToHttp: () => ({
        getRequest: () => ({ user }),
      }),
    } as unknown as ExecutionContext;
  }

  beforeEach(() => {
    reflector = new Reflector();
    guard = new RolesGuard(reflector);
  });

  it('should reject regular USER accessing class-level @AdminOnly() AdminController routes', () => {
    const ctx = createContext(
      { id: 'u1', role: 'USER' },
      AdminController.prototype.getDashboard,
      AdminController,
    );

    expect(() => guard.canActivate(ctx)).toThrow(ForbiddenException);
  });

  it('should reject unauthenticated (missing user) request on @AdminOnly() AdminController', () => {
    const ctx = createContext(
      undefined,
      AdminController.prototype.listDevelopers,
      AdminController,
    );

    expect(() => guard.canActivate(ctx)).toThrow(ForbiddenException);
  });

  it('should allow ADMIN user accessing class-level @AdminOnly() AdminController routes', () => {
    const ctx = createContext(
      { id: 'a1', role: 'ADMIN' },
      AdminController.prototype.getDashboard,
      AdminController,
    );

    expect(guard.canActivate(ctx)).toBe(true);
  });

  it('should allow access when neither handler nor class defines a role requirement', () => {
    class PublicController {
      index() {}
    }

    const ctx = createContext(
      { id: 'u1', role: 'USER' },
      PublicController.prototype.index,
      PublicController,
    );

    expect(guard.canActivate(ctx)).toBe(true);
  });
});
