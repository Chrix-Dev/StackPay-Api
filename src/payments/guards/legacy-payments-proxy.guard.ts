import { Injectable, CanActivate, NotFoundException } from '@nestjs/common';

@Injectable()
export class LegacyPaymentsProxyGuard implements CanActivate {
  canActivate(): boolean {
    if (process.env.ENABLE_LEGACY_PAYMENTS_PROXY !== 'true') {
      throw new NotFoundException('Legacy payment proxy endpoints are disabled');
    }
    return true;
  }
}
