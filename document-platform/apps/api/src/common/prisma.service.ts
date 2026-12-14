import { Injectable, OnModuleInit, OnModuleDestroy } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import { RequestContext } from '../access/request-context';
import { scopedPrisma } from './scoped-prisma';

@Injectable()
export class PrismaService extends PrismaClient implements OnModuleInit, OnModuleDestroy {
  constructor() {
    super();
    if (process.env.RLS_ENABLED === 'true') return scopedPrisma(this, () => RequestContext.databaseScope());
  }

  async onModuleInit() {
    await this.$connect();
    if (process.env.RLS_ENABLED === 'true') {
      const [identity] = await this.$queryRaw<{ name: string; bypass: boolean; superuser: boolean }[]>`
        SELECT current_user AS name, rolbypassrls AS bypass, rolsuper AS superuser
        FROM pg_roles WHERE rolname = current_user
      `;
      if (identity?.name !== 'docconv_app' || identity.bypass || identity.superuser) {
        throw new Error('RLS requires the restricted docconv_app database login.');
      }
    }
  }

  async onModuleDestroy() {
    await this.$disconnect();
  }
}
