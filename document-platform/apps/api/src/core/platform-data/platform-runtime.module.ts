import {
  AuthenticationRequiredError, entitlementLimit, PlatformEmail, PlatformSdkModule,
  PlanLimitError, positiveAmount, type PlatformRequest, type PlatformSdk,
} from '@docconv/platform-sdk';
import { updateLogContext } from '@docconv/logging';
import { featureEnabled } from '@docconv/shared-types';
import { Global, Module } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../common/prisma.service';
import { AuthModule } from '../auth/auth.module';
import { AuthService, type JwtPayload } from '../auth/auth.service';
import { PlatformDataService } from './platform-data.service';

@Global()
@Module({ providers: [PlatformDataService], exports: [PlatformDataService] })
export class PlatformDataModule {}

function runtimeSdk(
  data: PlatformDataService,
  jwt: JwtService,
  auth: AuthService,
  prisma: PrismaService,
  email: PlatformEmail,
): PlatformSdk {
  return {
    auth: {
      async requireUser(request: PlatformRequest) {
        const header = request.headers?.authorization;
        if (typeof header !== 'string' || !header.startsWith('Bearer ')) throw new AuthenticationRequiredError();
        const jwtPayload = await jwt.verifyAsync<JwtPayload>(header.slice(7)).catch(() => null);
        if (!jwtPayload?.sub) throw new AuthenticationRequiredError();
        const principal = await auth.validateUser(jwtPayload);
        if (!principal?.orgId || !principal.roles.length) throw new AuthenticationRequiredError();
        updateLogContext({ orgId: principal.orgId });
        return { userId: principal.userId, orgId: principal.orgId, roles: principal.roles };
      },
    },
    entitlements: {
      async has(orgId, key) {
        return entitlementLimit(await data.value(orgId, key)) !== 0;
      },
      async limit(orgId, key) {
        return entitlementLimit(await data.value(orgId, key));
      },
      async require(orgId, key, amount) {
        if (amount === undefined) {
          if (!entitlementLimit(await data.value(orgId, key))) throw new PlanLimitError(key, 0);
          return;
        }
        positiveAmount(amount);
        const current = await data.current(orgId, key);
        if (current.limit !== 'unlimited' && current.used + amount > current.limit) {
          throw new PlanLimitError(key, current.limit);
        }
      },
    },
    usage: {
      record: data.record.bind(data),
      current: data.current.bind(data),
    },
    credits: {
      reserveMetered: data.reserveMeteredCredits.bind(data),
      async consume(orgId, amount, reason, key) {
        positiveAmount(amount);
        await data.changeCredits(orgId, -amount, reason, key);
      },
      balance: data.balance.bind(data),
    },
    flags: {
      async enabled(flag) {
        return featureEnabled(process.env[flag]);
      },
    },
    notify: {
      async send(orgId, template, text, options) {
        if (!email.isConfigured()) return;
        const organization = await prisma.organization.findUnique({
          where: { id: orgId }, select: { owner: { select: { email: true } } },
        });
        if (organization) await email.sendText(organization.owner.email, template, JSON.stringify(text), options?.idempotencyKey);
      },
    },
    audit: {
      async log(event) {
        await prisma.auditLog.create({
          data: {
            organizationId: event.orgId, userId: event.actorId, action: event.action,
            resourceId: event.resource, metadataJson: event.metadata as Prisma.InputJsonObject | undefined,
          },
        });
      },
    },
  };
}

@Module({
  imports: [PlatformSdkModule.register({
    imports: [PlatformDataModule, AuthModule],
    inject: [PlatformDataService, JwtService, AuthService, PrismaService, PlatformEmail],
    useFactory: runtimeSdk,
  })],
})
export class PlatformRuntimeModule {}
