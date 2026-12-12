import { Injectable, Logger, OnModuleInit, OnModuleDestroy } from '@nestjs/common';
import Redis from 'ioredis';

const ATOMIC_INCR_WITH_EXPIRE_LUA = `
local current = redis.call('INCR', KEYS[1])
if current == 1 and tonumber(ARGV[1]) > 0 then
  redis.call('EXPIRE', KEYS[1], tonumber(ARGV[1]))
end
return current
`;

@Injectable()
export class RedisService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(RedisService.name);
  private client!: Redis;

  onModuleInit() {
    this.client = new Redis(process.env.REDIS_URL!);
    this.client.on('error', (err) => {
      this.logger.error(`Redis connection error: ${err.message}`);
    });
  }

  async onModuleDestroy() {
    if (this.client) {
      await this.client.quit();
    }
  }

  async set(key: string, value: string, ttlSeconds?: number) {
    if (ttlSeconds) {
      await this.client.set(key, value, 'EX', ttlSeconds);
    } else {
      await this.client.set(key, value);
    }
  }

  async get(key: string): Promise<string | null> {
    return this.client.get(key);
  }

  async del(key: string) {
    await this.client.del(key);
  }

  async increment(key: string, ttlSeconds?: number): Promise<number> {
    const ttl = ttlSeconds && ttlSeconds > 0 ? Math.floor(ttlSeconds) : 0;
    const count = await this.client.eval(ATOMIC_INCR_WITH_EXPIRE_LUA, 1, key, ttl);
    return Number(count);
  }

  async getCount(key: string): Promise<number> {
    const value = await this.client.get(key);
    return value ? parseInt(value, 10) : 0;
  }

  async acquireLock(key: string, ttlSeconds: number): Promise<boolean> {
    const result = await this.client.set(key, '1', 'EX', Math.max(1, ttlSeconds), 'NX');
    return result === 'OK';
  }

  async ping(): Promise<string> {
    return this.client.ping();
  }
}