type BudgetRedis = { eval(script: string, keys: number, ...args: (string | number)[]): Promise<unknown> };

export type BudgetReservation = { allowed: boolean; orgAlert: number; globalAlert: number };

const script = `
local org = tonumber(redis.call('GET', KEYS[1]) or '0')
local shared = tonumber(redis.call('GET', KEYS[2]) or '0')
local amount, orgCap, sharedCap = tonumber(ARGV[1]), tonumber(ARGV[2]), tonumber(ARGV[3])
local expires = tonumber(ARGV[4])
local allowed = org + amount <= orgCap and shared + amount <= sharedCap
local function update(key, alertKey, used, cap)
  local threshold = 0
  if allowed then
    used = redis.call('INCRBY', key, amount)
    redis.call('EXPIREAT', key, expires)
  end
  if used >= cap or used + (allowed and 0 or amount) > cap then threshold = 100
  elseif used >= cap * 0.8 then threshold = 80 end
  if threshold > tonumber(redis.call('GET', alertKey) or '0') then
    redis.call('SET', alertKey, threshold, 'EXAT', expires)
    return threshold
  end
  return 0
end
return {
  allowed and 1 or 0,
  update(KEYS[1], KEYS[3], org, orgCap),
  update(KEYS[2], KEYS[4], shared, sharedCap)
}
`;

export async function reserveMonthlyBudget(redis: BudgetRedis, options: {
  metric: string;
  orgId: string;
  amount: number;
  orgLimit: number;
  globalLimit: number;
}, now = new Date()): Promise<BudgetReservation> {
  const { metric, orgId, amount, orgLimit, globalLimit } = options;
  if (!orgId || !/^[a-z0-9-]+$/.test(metric) ||
    ![amount, orgLimit, globalLimit].every((value) => Number.isSafeInteger(value) && value > 0)) {
    throw new Error('A positive bounded cost and budget are required.');
  }
  const month = now.toISOString().slice(0, 7);
  const expires = Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1) / 1000;
  const base = `budget:{${metric}:${month}}`;
  const org = `${base}:org:${encodeURIComponent(orgId)}`;
  const global = `${base}:total`;
  const [allowed, orgAlert, globalAlert] = await redis.eval(
    script, 4, org, global, `${org}:alert`, `${global}:alert`, amount, orgLimit, globalLimit, expires,
  ) as [number, number, number];
  return { allowed: allowed === 1, orgAlert, globalAlert };
}

export async function reserveScraperBandwidth(redis: BudgetRedis, orgId: string, maxResponseBytes: number) {
  if (process.env.FEATURE_COST_GUARDS !== 'true') return { allowed: true, orgAlert: 0, globalAlert: 0 };
  return reserveMonthlyBudget(redis, {
    metric: 'scraper-bytes', orgId, amount: maxResponseBytes,
    orgLimit: Number(process.env.SCRAPER_ORG_MONTHLY_BANDWIDTH_BYTES),
    globalLimit: Number.MAX_SAFE_INTEGER,
  });
}
