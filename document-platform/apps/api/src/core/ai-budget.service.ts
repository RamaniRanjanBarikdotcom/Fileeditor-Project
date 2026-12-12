import { HttpException, HttpStatus, Injectable, ServiceUnavailableException } from '@nestjs/common';
import { apiLogger, getLogContext, reportOperationalError } from '@docconv/logging';
import { reserveMonthlyBudget } from '@docconv/shared-types';
import { RedisService } from '../common/redis.service';

export const AI_MAX_INPUT_BYTES = 128_000;
export const AI_MAX_OUTPUT_TOKENS = 8192;

@Injectable()
export class AiBudgetService {
  constructor(private readonly redis: RedisService) {}

  async reserve(kind: 'text' | 'embedding' | 'image', bytes: number, orgId = getLogContext()?.orgId) {
    if (process.env.FEATURE_COST_GUARDS !== 'true') return;
    if (!orgId || bytes > AI_MAX_INPUT_BYTES) {
      throw new ServiceUnavailableException('This AI request exceeds the managed request scope or size.');
    }
    const micros = (key: string) => Math.floor(Number(process.env[key]) * 1_000_000);
    let result;
    try {
      result = await reserveMonthlyBudget(this.redis.getClient(), {
        metric: 'ai-micro-usd', orgId,
        amount: micros(`AI_${kind.toUpperCase()}_REQUEST_MAX_COST_USD`),
        orgLimit: micros('AI_ORG_MONTHLY_BUDGET_USD'),
        globalLimit: micros('AI_MONTHLY_BUDGET_USD'),
      });
    } catch {
      throw new ServiceUnavailableException('Managed AI spend limits are temporarily unavailable.');
    }
    if (result.orgAlert || result.globalAlert) {
      apiLogger.warn({ orgId, orgThreshold: result.orgAlert, globalThreshold: result.globalAlert }, 'Managed AI budget threshold reached');
      reportOperationalError('ai_budget_threshold');
    }
    if (!result.allowed) {
      throw new HttpException({ code: 'AI_BUDGET_REACHED', message: 'The monthly managed AI budget has been reached.' }, HttpStatus.TOO_MANY_REQUESTS);
    }
  }
}
