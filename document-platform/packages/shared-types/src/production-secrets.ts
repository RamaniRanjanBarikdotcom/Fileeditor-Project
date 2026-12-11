type Environment = Record<string, string | undefined>;

const REQUIRED_SECRETS = [
  'JWT_SECRET',
  'JWT_REFRESH_SECRET',
  'LICENSE_ENCRYPTION_KEY',
  'IP_HMAC_SECRET',
  'BLOG_STUDIO_ENCRYPTION_KEY',
  'STORAGE_SECRET_KEY',
] as const;

const FORBIDDEN = [
  'local-development',
  'change-before-production',
  'change-in-production',
  'default-secret',
  'super-secret',
  'minioadmin',
  'docconv_secret',
];

export function isProductionEnvironment(env: Environment): boolean {
  return env.NODE_ENV?.trim().toLowerCase() === 'production' ||
    ['PRODUCTION', 'PROD', 'STAGING'].includes(env.DEPLOYMENT_MODE?.trim().toUpperCase() ?? '');
}

export function productionSecretErrors(env: Environment): string[] {
  if (!isProductionEnvironment(env)) return [];
  const errors: string[] = [];
  const check = (name: string, secret: string | undefined, minimum: number) => {
    const value = secret?.trim() ?? '';
    if (value.length < minimum || FORBIDDEN.some((pattern) => value.toLowerCase().includes(pattern))) {
      errors.push(`${name} must be configured with a strong secret in production.`);
    }
  };

  for (const name of REQUIRED_SECRETS) check(name, env[name], 32);
  let password: string | undefined;
  try {
    const database = new URL(env.DATABASE_URL ?? '');
    if (database.protocol === 'postgres:' || database.protocol === 'postgresql:') {
      password = decodeURIComponent(database.password);
    }
  } catch {
    // Report only the variable name for an invalid connection string.
  }
  check('DATABASE_URL password', password, 1);
  if (env.COOKIE_SECURE !== 'true') errors.push('COOKIE_SECURE must be true in production.');
  if (env.JWT_SECRET && env.JWT_SECRET === env.JWT_REFRESH_SECRET) {
    errors.push('JWT_SECRET and JWT_REFRESH_SECRET must be distinct secrets.');
  }
  return errors;
}
