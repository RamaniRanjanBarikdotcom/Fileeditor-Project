import {
  BadRequestException, Catch, Inject, Injectable, Module, SetMetadata,
  type ArgumentsHost, type CallHandler, type CanActivate, type DynamicModule,
  type ExceptionFilter, type ExecutionContext, type FactoryProvider, type ModuleMetadata, type NestInterceptor,
} from '@nestjs/common';
import { APP_FILTER, APP_GUARD, APP_INTERCEPTOR, Reflector } from '@nestjs/core';
import { defer, mergeMap } from 'rxjs';
import type { PlatformRequest, PlatformSdk } from './contracts';
import { AuthenticationRequiredError, IdempotencyConflictError, InsufficientCreditsError, PlanLimitError } from './errors';

export const PLATFORM_SDK = Symbol('PLATFORM_SDK');
export const REQUIRE_ENTITLEMENT = Symbol('REQUIRE_ENTITLEMENT');
const USAGE_METER = Symbol('USAGE_METER');

export const RequireEntitlement = (...keys: string[]) => SetMetadata(REQUIRE_ENTITLEMENT, keys);
/** Meter the accepted attempt before a metered handler runs. */
export const MeterUsage = (key: string, amount = 1) => SetMetadata(USAGE_METER, { key, amount });

@Injectable()
export class PlatformEntitlementGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    @Inject(PLATFORM_SDK) private readonly sdk: PlatformSdk,
  ) {}

  async canActivate(context: ExecutionContext) {
    const keys = this.reflector.getAllAndMerge<string[]>(REQUIRE_ENTITLEMENT, [
      context.getHandler(), context.getClass(),
    ]);
    if (!keys?.length) return true;
    const principal = await this.sdk.auth.requireUser(context.switchToHttp().getRequest<PlatformRequest>());
    await Promise.all(keys.map((key) => this.sdk.entitlements.require(principal.orgId, key)));
    return true;
  }
}

@Injectable()
export class PlatformUsageInterceptor implements NestInterceptor {
  constructor(
    private readonly reflector: Reflector,
    @Inject(PLATFORM_SDK) private readonly sdk: PlatformSdk,
  ) {}

  intercept(context: ExecutionContext, next: CallHandler) {
    const meter = this.reflector.get<{ key: string; amount: number }>(USAGE_METER, context.getHandler());
    if (!meter) return next.handle();
    const request = context.switchToHttp().getRequest<PlatformRequest>();
    const key = request.headers?.['idempotency-key'];
    if (typeof key !== 'string' || !key.trim() || key.length > 128) {
      throw new BadRequestException('A valid Idempotency-Key is required.');
    }
    return defer(async () => {
      const { orgId } = await this.sdk.auth.requireUser(request);
      await this.sdk.usage.record(orgId, meter.key, meter.amount, JSON.stringify([orgId, meter.key, key]));
    }).pipe(mergeMap(() => next.handle()));
  }
}

@Catch(PlanLimitError, InsufficientCreditsError, AuthenticationRequiredError, IdempotencyConflictError)
export class PlatformErrorFilter implements ExceptionFilter {
  catch(error: PlanLimitError | InsufficientCreditsError | AuthenticationRequiredError | IdempotencyConflictError, host: ArgumentsHost) {
    const response = host.switchToHttp().getResponse();
    if (error instanceof PlanLimitError) {
      return response.status(402).json({
        code: 'PLAN_LIMIT_REACHED', key: error.key, limit: error.limit, upgradeUrl: error.upgradeUrl,
      });
    }
    if (error instanceof InsufficientCreditsError) {
      return response.status(402).json({
        code: 'INSUFFICIENT_CREDITS', balance: error.balance, required: error.required,
      });
    }
    return error instanceof AuthenticationRequiredError
      ? response.status(401).json({ code: 'AUTHENTICATION_REQUIRED' })
      : response.status(409).json({ code: 'IDEMPOTENCY_CONFLICT' });
  }
}

@Module({})
export class PlatformSdkModule {
  static register(options: Pick<FactoryProvider<PlatformSdk>, 'inject' | 'useFactory'> & {
    imports?: ModuleMetadata['imports'];
  }): DynamicModule {
    return {
      module: PlatformSdkModule,
      global: true,
      imports: options.imports,
      providers: [
        { provide: PLATFORM_SDK, useFactory: options.useFactory, inject: options.inject },
        { provide: APP_GUARD, useClass: PlatformEntitlementGuard },
        { provide: APP_INTERCEPTOR, useClass: PlatformUsageInterceptor },
        { provide: APP_FILTER, useClass: PlatformErrorFilter },
      ],
      exports: [PLATFORM_SDK],
    };
  }
}
