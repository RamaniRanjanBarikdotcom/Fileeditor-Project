import { Logger } from '@nestjs/common';

const logger = new Logger('EnvValidator');

const FORBIDDEN_SECRET_SUBSTRINGS = [
  'local-development',
  'change-before-production',
  'change-in-production',
  'default-secret',
  'super-secret',
  'minioadmin',
];

export interface ValidatedEnv {
  isProduction: boolean;
  trustProxy: string | number | boolean;
  redisUrl?: string;
  corsOrigins: string[];
}

export function validateEnvironment(env: Record<string, string | undefined> = process.env): ValidatedEnv {
  const isProduction = env.NODE_ENV === 'production';
  const errors: string[] = [];
  const warnings: string[] = [];

  // Database validation
  const databaseUrl = env.DATABASE_URL;
  if (!databaseUrl) {
    errors.push('DATABASE_URL is required.');
  } else if (!databaseUrl.startsWith('postgresql://') && !databaseUrl.startsWith('postgres://')) {
    errors.push('DATABASE_URL must be a valid PostgreSQL connection string.');
  }

  // Helper to validate secrets
  const validateSecret = (name: string, value: string | undefined, minLength = 32) => {
    if (!value) {
      if (isProduction) {
        errors.push(`${name} is required in production.`);
      } else {
        warnings.push(`${name} is not set; using local development fallback.`);
      }
      return;
    }

    if (value.length < minLength) {
      if (isProduction) {
        errors.push(`${name} must be at least ${minLength} characters long (got ${value.length}).`);
      } else {
        warnings.push(`${name} is shorter than recommended ${minLength} characters.`);
      }
    }

    if (isProduction) {
      const lower = value.toLowerCase();
      for (const forbidden of FORBIDDEN_SECRET_SUBSTRINGS) {
        if (lower.includes(forbidden)) {
          errors.push(`${name} contains forbidden insecure pattern "${forbidden}". Use a strong random secret.`);
          break;
        }
      }
    }
  };

  validateSecret('JWT_SECRET', env.JWT_SECRET, 32);
  validateSecret('JWT_REFRESH_SECRET', env.JWT_REFRESH_SECRET, 32);
  validateSecret('LICENSE_ENCRYPTION_KEY', env.LICENSE_ENCRYPTION_KEY, 32);
  validateSecret('IP_HMAC_SECRET', env.IP_HMAC_SECRET, 16);

  if (env.JWT_SECRET && env.JWT_REFRESH_SECRET && env.JWT_SECRET === env.JWT_REFRESH_SECRET) {
    errors.push('JWT_SECRET and JWT_REFRESH_SECRET must be distinct secrets.');
  }

  // Storage validation
  if (isProduction && env.STORAGE_SECRET_KEY === 'minioadmin') {
    errors.push('STORAGE_SECRET_KEY cannot be "minioadmin" in production.');
  }

  if (isProduction && env.CLAMAV_ENABLED !== 'true') {
    errors.push('CLAMAV_ENABLED must be "true" in production; unscanned uploads are not allowed.');
  }

  // Redis validation
  const redisEnabled = env.REDIS_ENABLED !== 'false';
  let redisUrl = env.REDIS_URL;
  if (redisEnabled) {
    if (!redisUrl) {
      const host = env.REDIS_HOST || 'localhost';
      const port = env.REDIS_PORT || '6379';
      const password = env.REDIS_PASSWORD ? `:${encodeURIComponent(env.REDIS_PASSWORD)}@` : '';
      redisUrl = `redis://${password}${host}:${port}`;
    }
    if (!redisUrl.startsWith('redis://') && !redisUrl.startsWith('rediss://')) {
      errors.push('REDIS_URL must begin with redis:// or rediss://');
    }
  }

  const enforcement = env.ACCESS_ENFORCEMENT ?? 'enforce';
  if (enforcement !== 'enforce') {
    errors.push('ACCESS_ENFORCEMENT must be enforce.');
  }

  if (env.ACCESS_GRANT_CASCADE !== undefined && !['true', 'false'].includes(env.ACCESS_GRANT_CASCADE)) {
    errors.push('ACCESS_GRANT_CASCADE must be true or false.');
  }

  const accessCacheTtl = env.ACCESS_CACHE_TTL_SECONDS;
  if (accessCacheTtl !== undefined && (!/^\d+$/.test(accessCacheTtl) ||
      !Number.isSafeInteger(Number(accessCacheTtl)) || Number(accessCacheTtl) < 1)) {
    errors.push('ACCESS_CACHE_TTL_SECONDS must be a positive integer.');
  }

  const impersonationLimit = env.IMPERSONATION_MAX_MINUTES;
  if (impersonationLimit !== undefined && (!/^\d+$/.test(impersonationLimit) ||
      !Number.isSafeInteger(Number(impersonationLimit)) || Number(impersonationLimit) < 1 ||
      Number(impersonationLimit) > Math.floor((8.64e15 - Date.now()) / 60_000))) {
    errors.push('IMPERSONATION_MAX_MINUTES must be a positive integer within the supported date range.');
  }
  const inviteExpiry = env.INVITE_EXPIRY_DAYS;
  if (inviteExpiry !== undefined && (!/^\d+$/.test(inviteExpiry) || !Number.isSafeInteger(Number(inviteExpiry)) ||
      Number(inviteExpiry) < 1 || Number(inviteExpiry) > Math.floor((8.64e15 - Date.now()) / 86_400_000))) {
    errors.push('INVITE_EXPIRY_DAYS must be a positive integer within the supported date range.');
  }
  for (const name of ['AUDIT_RETENTION_DAYS', 'AUDIT_SECURITY_RETENTION_DAYS']) {
    const value = env[name];
    if (value !== undefined && (!/^\d+$/.test(value) || !Number.isSafeInteger(Number(value)) ||
        Number(value) < 1 || Number(value) > Math.floor(Date.now() / 86_400_000))) {
      errors.push(`${name} must be a positive integer within the supported retention range.`);
    }
  }
  if (env.RLS_ENABLED !== undefined && !['true', 'false'].includes(env.RLS_ENABLED)) {
    errors.push('RLS_ENABLED must be true or false.');
  } else if (isProduction && env.RLS_ENABLED !== 'true') {
    warnings.push('Tenant database RLS is disabled. Use RLS_ENABLED=true with the docconv_app login before release.');
  }
  if (env.DATABASE_MIGRATION_URL && !/^postgres(?:ql)?:\/\//.test(env.DATABASE_MIGRATION_URL)) {
    errors.push('DATABASE_MIGRATION_URL must be a PostgreSQL connection string.');
  }

  // Topology-aware Trust Proxy validation
  let trustProxy: string | number | boolean = 'loopback, linklocal, uniquelocal';
  if (env.TRUST_PROXY !== undefined && env.TRUST_PROXY !== '') {
    const rawProxy = env.TRUST_PROXY.trim().toLowerCase();
    if (rawProxy === 'true') {
      trustProxy = true;
    } else if (rawProxy === 'false') {
      trustProxy = false;
    } else if (/^\d+$/.test(rawProxy)) {
      trustProxy = parseInt(rawProxy, 10);
    } else {
      trustProxy = env.TRUST_PROXY;
    }
  }

  // CORS validation
  const corsOriginString = env.CORS_ORIGIN || 'http://localhost:3000,http://localhost:5173,http://localhost:4000';
  const corsOrigins = corsOriginString
    .split(',')
    .map((o) => o.trim())
    .filter(Boolean);

  if (isProduction && corsOrigins.includes('*')) {
    errors.push('CORS_ORIGIN cannot contain wildcard "*" in production with credentials enabled.');
  }

  // Output warnings
  for (const warning of warnings) {
    logger.warn(`[Config Warning] ${warning}`);
  }

  // Throw if fatal errors encountered
  if (errors.length > 0) {
    const message = `Fatal Environment Configuration Errors:\n  - ${errors.join('\n  - ')}`;
    logger.error(message);
    throw new Error(message);
  }

  return {
    isProduction,
    trustProxy,
    redisUrl,
    corsOrigins,
  };
}
