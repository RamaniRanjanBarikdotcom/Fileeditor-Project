import type { Request } from 'express';
import type { ConfigService } from '@nestjs/config';
import type { AuthService } from '../../auth/auth.service';
import type { AccessErrorCode } from '../errors';

export const AUTHENTICATED_PRINCIPAL = Symbol('authenticatedPrincipal');
export const ACCESS_DENIAL = Symbol('accessDenial');

export type AuthenticatedPrincipal = NonNullable<Awaited<ReturnType<AuthService['validateUser']>>>;
export type AccessRequest = Request & {
  user?: AuthenticatedPrincipal;
  [AUTHENTICATED_PRINCIPAL]?: AuthenticatedPrincipal;
  [ACCESS_DENIAL]?: AccessErrorCode;
};

export function getEnforcement(config: ConfigService): 'off' | 'shadow' | 'enforce' {
  const value = config.get<string>('ACCESS_ENFORCEMENT', 'enforce');
  return value === 'off' || value === 'shadow' ? value : 'enforce';
}
