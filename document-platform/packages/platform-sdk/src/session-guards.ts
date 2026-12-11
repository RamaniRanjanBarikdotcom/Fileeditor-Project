import { ExecutionContext, Injectable, SetMetadata, UnauthorizedException } from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';

export const REQUIRED_FEATURES_KEY = 'requiredFeatures';
export const RequireFeatures = (...flags: string[]) => SetMetadata(REQUIRED_FEATURES_KEY, flags);

@Injectable()
export class JwtAuthGuard extends AuthGuard('jwt') {}

@Injectable()
export class OptionalJwtAuthGuard extends AuthGuard('jwt') {
  override handleRequest<TUser = any>(
    err: any,
    user: TUser,
    info: any,
    context: ExecutionContext,
  ): TUser | null {
    const request = context.switchToHttp().getRequest();
    const suppliedAuthorization = Boolean(request.headers?.authorization);
    if (err || (suppliedAuthorization && (!user || info))) {
      throw err || new UnauthorizedException('The supplied access token is invalid or expired.');
    }
    return user || null;
  }
}
