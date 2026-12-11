import { BadRequestException } from '@nestjs/common';
import { assertSafeOutboundUrl, isPrivateOrReservedIp } from '../ssrf.util';

describe('SSRF protection utility', () => {
  describe('isPrivateOrReservedIp', () => {
    it.each([
      '127.0.0.1',
      '127.255.255.254',
      '10.0.0.1',
      '172.16.0.1',
      '172.31.255.254',
      '192.168.1.1',
      '169.254.169.254',
      '100.64.0.1',
      '0.0.0.0',
      '::1',
      '::',
      'fc00::1',
      'fd12:3456::1',
      'fe80::1',
      '::ffff:127.0.0.1',
      '::ffff:169.254.169.254',
      '::ffff:7f00:1',
    ])('should classify %s as private/reserved', (ip) => {
      expect(isPrivateOrReservedIp(ip)).toBe(true);
    });

    it.each(['8.8.8.8', '1.1.1.1', '93.184.216.34', '2606:2800:220:1:248:1893:25c8:1946'])(
      'should classify %s as public',
      (ip) => {
        expect(isPrivateOrReservedIp(ip)).toBe(false);
      },
    );
  });

  describe('assertSafeOutboundUrl', () => {
    it.each([
      'http://127.0.0.1:3000/hook',
      'http://localhost:6379/',
      'http://169.254.169.254/latest/meta-data/',
      'http://10.0.0.5/internal',
      'http://192.168.1.10/admin',
      'http://[::1]:3000/hook',
      'http://[::ffff:127.0.0.1]/hook',
      'https://metadata.google.internal/computeMetadata/v1/',
      'https://service.local/hook',
      'file:///etc/passwd',
      'ftp://example.com/file',
      'https://user:pass@example.com/hook',
    ])('should reject unsafe URL: %s', async (url) => {
      await expect(
        assertSafeOutboundUrl(url, { requireHttps: false, resolveDns: false }),
      ).rejects.toThrow(BadRequestException);
    });

    it('should require HTTPS when requireHttps is true', async () => {
      await expect(
        assertSafeOutboundUrl('http://example.com/webhook', {
          requireHttps: true,
          lookupFn: async () => [{ address: '93.184.216.34', family: 4 }],
        }),
      ).rejects.toThrow(BadRequestException);
    });

    it('should block hostnames whose DNS resolves to private/metadata IPs', async () => {
      await expect(
        assertSafeOutboundUrl('https://evil.example.com/webhook', {
          requireHttps: true,
          lookupFn: async () => [{ address: '169.254.169.254', family: 4 }],
        }),
      ).rejects.toThrow(BadRequestException);
    });

    it('should allow public HTTPS URL resolving to a public IP', async () => {
      const parsed = await assertSafeOutboundUrl('https://hooks.merchant.com/stackpay', {
        requireHttps: true,
        lookupFn: async () => [{ address: '93.184.216.34', family: 4 }],
      });

      expect(parsed.hostname).toBe('hooks.merchant.com');
    });
  });
});
