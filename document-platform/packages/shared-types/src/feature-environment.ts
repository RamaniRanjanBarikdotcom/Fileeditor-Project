export function featureEnabled(value: string | undefined): boolean {
  return value === 'true' || value === '1' || value === 'yes';
}

export function storefrontScrapingEnabled(env: Record<string, string | undefined>): boolean {
  return env.REDIS_ENABLED !== 'false' &&
    featureEnabled(env.FEATURE_BLOG_STUDIO) &&
    featureEnabled(env.FEATURE_BLOG_STUDIO_FULL_SUITE) &&
    featureEnabled(env.FEATURE_BLOG_STUDIO_SCRAPING);
}
