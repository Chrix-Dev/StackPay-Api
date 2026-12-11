export function validateEnv(config: Record<string, unknown>) {
  const jwtSecret = config.JWT_SECRET;
  const nodeEnv = String(config.NODE_ENV ?? 'development');

  if (typeof jwtSecret !== 'string' || jwtSecret.trim().length === 0) {
    throw new Error('JWT_SECRET environment variable is required');
  }

  if (nodeEnv === 'production' && jwtSecret.length < 32) {
    throw new Error('JWT_SECRET must be at least 32 characters in production');
  }

  if (nodeEnv === 'production') {
    const encKey = config.CREDENTIAL_ENCRYPTION_KEY;
    if (typeof encKey !== 'string' || encKey.trim().length === 0) {
      throw new Error(
        'CREDENTIAL_ENCRYPTION_KEY environment variable is required in production',
      );
    }
  }

  return config;
}
