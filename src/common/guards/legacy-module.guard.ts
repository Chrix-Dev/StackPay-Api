import { Injectable, CanActivate, NotFoundException } from '@nestjs/common';

@Injectable()
export class LegacyModuleGuard implements CanActivate {
  canActivate(): boolean {
    if (process.env.ENABLE_LEGACY_MODULES !== 'true') {
      throw new NotFoundException('This legacy endpoint is disabled');
    }
    return true;
  }
}
