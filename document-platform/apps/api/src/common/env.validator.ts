import { Logger } from '@nestjs/common';
import { isProductionEnvironment, productionSecretErrors } from '@docconv/shared-types';

const logger = new Logger('EnvValidator');

export interface ValidatedEnv {
  isProduction: boolean;
  trustProxy: string | number | boolean;
  redisUrl?: string;
  corsOrigins: string[];
}

export function validateEnvironment(env: Record<string, string | undefined> = process.env): ValidatedEnv {
  const isProduction = isProductionEnvironment(env);
  const errors = productionSecretErrors(env);
  const warnings: string[] = [];

  if (env.REDIS_ENABLED === 'false') {
    for (const flag of ['PROCESSING_NATIVE_ENABLED', 'FEATURE_BLOG_STUDIO_SCRAPING']) {
      if (env[flag] === 'true') errors.push(`${flag} requires Redis and a separate worker.`);
    }
  }

  // Database validation
  const databaseUrl = env.DATABASE_URL;
  if (!databaseUrl) {
    errors.push('DATABASE_URL is required.');
  } else if (!databaseUrl.startsWith('postgresql://') && !databaseUrl.startsWith('postgres://')) {
    errors.push('DATABASE_URL must be a valid PostgreSQL connection string.');
  }

  if (!isProduction) {
    for (const name of ['JWT_SECRET', 'JWT_REFRESH_SECRET', 'LICENSE_ENCRYPTION_KEY', 'IP_HMAC_SECRET']) {
      if (!env[name]) warnings.push(`${name} is not set; using local development fallback.`);
      else if (env[name].length < 32) warnings.push(`${name} is shorter than the recommended 32 characters.`);
    }
    if (env.JWT_SECRET && env.JWT_SECRET === env.JWT_REFRESH_SECRET) {
      errors.push('JWT_SECRET and JWT_REFRESH_SECRET must be distinct secrets.');
    }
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
