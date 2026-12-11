import { BadRequestException } from '@nestjs/common';
import * as dns from 'dns';
import * as net from 'net';

const BLOCKED_HOSTNAMES = new Set([
  'localhost',
  'metadata',
  'metadata.google.internal',
  'instance-data',
]);

function isPrivateIpv4(ip: string): boolean {
  const parts = ip.split('.').map((part) => Number(part));
  if (parts.length !== 4 || parts.some((n) => Number.isNaN(n) || n < 0 || n > 255)) {
    return true;
  }

  const [a, b] = parts;

  if (a === 0) return true; // 0.0.0.0/8
  if (a === 10) return true; // 10.0.0.0/8
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 (CGNAT)
  if (a === 127) return true; // 127.0.0.0/8 (loopback)
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 (link-local / cloud metadata)
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
  if (a === 192 && b === 0 && parts[2] === 0) return true; // 192.0.0.0/24
  if (a === 192 && b === 0 && parts[2] === 2) return true; // 192.0.2.0/24
  if (a === 192 && b === 168) return true; // 192.168.0.0/16
  if (a === 198 && (b === 18 || b === 19)) return true; // 198.18.0.0/15
  if (a === 198 && b === 51 && parts[2] === 100) return true; // 198.51.100.0/24
  if (a === 203 && b === 0 && parts[2] === 113) return true; // 203.0.113.0/24
  if (a >= 224) return true; // Multicast & reserved

  return false;
}

export function isPrivateOrReservedIp(rawIp: string): boolean {
  const ip = rawIp.trim().toLowerCase().replace(/^\[|\]$/g, '');
  const version = net.isIP(ip);

  if (version === 4) {
    return isPrivateIpv4(ip);
  }

  if (version === 6) {
    // Handle IPv4-mapped IPv6 addresses (e.g. ::ffff:127.0.0.1 or ::ffff:7f00:1)
    if (ip.startsWith('::ffff:')) {
      const mapped = ip.slice('::ffff:'.length);
      if (net.isIP(mapped) === 4) {
        return isPrivateIpv4(mapped);
      }
      const hexParts = mapped.split(':');
      if (hexParts.length === 2) {
        const hi = parseInt(hexParts[0], 16);
        const lo = parseInt(hexParts[1], 16);
        if (!Number.isNaN(hi) && !Number.isNaN(lo)) {
          const ipv4 = `${(hi >> 8) & 255}.${hi & 255}.${(lo >> 8) & 255}.${lo & 255}`;
          return isPrivateIpv4(ipv4);
        }
      }
      return true;
    }

    if (ip === '::' || ip === '::1') return true;
    if (ip.startsWith('fc') || ip.startsWith('fd')) return true; // Unique local fc00::/7
    if (/^fe[89ab]/.test(ip)) return true; // Link-local fe80::/10
    if (ip.startsWith('ff')) return true; // Multicast ff00::/8

    return false;
  }

  // Anything unparseable is treated as unsafe
  return true;
}

export interface SafeUrlOptions {
  requireHttps?: boolean;
  resolveDns?: boolean;
  lookupFn?: (hostname: string) => Promise<Array<{ address: string; family: number }>>;
}

export async function assertSafeOutboundUrl(
  rawUrl: string,
  options: SafeUrlOptions = {},
): Promise<URL> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new BadRequestException('Invalid outbound URL');
  }

  const requireHttps = options.requireHttps ?? process.env.NODE_ENV === 'production';
  const allowedProtocols = requireHttps ? ['https:'] : ['https:', 'http:'];

  if (!allowedProtocols.includes(parsed.protocol)) {
    throw new BadRequestException(
      requireHttps
        ? 'Outbound webhook URL must use HTTPS in production'
        : 'Outbound webhook URL must use HTTP or HTTPS',
    );
  }

  if (parsed.username || parsed.password) {
    throw new BadRequestException('Outbound webhook URL must not contain credentials');
  }

  const hostname = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (
    !hostname ||
    BLOCKED_HOSTNAMES.has(hostname) ||
    hostname.endsWith('.localhost') ||
    hostname.endsWith('.local') ||
    hostname.endsWith('.internal')
  ) {
    throw new BadRequestException('Outbound webhook URL targets a restricted host');
  }

  if (net.isIP(hostname) !== 0) {
    if (isPrivateOrReservedIp(hostname)) {
      throw new BadRequestException(
        'Outbound webhook URL targets a private or reserved IP address',
      );
    }
    return parsed;
  }

  if (options.resolveDns !== false) {
    const lookupFn =
      options.lookupFn ??
      ((host: string) => dns.promises.lookup(host, { all: true }));

    let records: Array<{ address: string; family: number }>;
    try {
      records = await lookupFn(hostname);
    } catch {
      throw new BadRequestException('Unable to resolve outbound webhook hostname');
    }

    if (!records || records.length === 0) {
      throw new BadRequestException('Unable to resolve outbound webhook hostname');
    }

    for (const record of records) {
      if (isPrivateOrReservedIp(record.address)) {
        throw new BadRequestException(
          'Outbound webhook URL resolves to a private or reserved IP address',
        );
      }
    }
  }

  return parsed;
}
