export type ProductSchema = 'platform' | 'docs' | 'blog' | 'invoice' | 'memory' | 'scraper' | 'commerce';

export function productDatabaseUrl(
  schema: ProductSchema,
  env: Readonly<Record<string, string | undefined>> = process.env,
): string | undefined {
  return env[`${schema.toUpperCase()}_DATABASE_URL`]?.trim() || env.DATABASE_URL;
}
