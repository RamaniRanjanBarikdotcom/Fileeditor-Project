import { productDatabaseUrl, type ProductSchema } from '@docconv/shared-types';
import { Injectable, OnModuleDestroy } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import { PrismaService } from './prisma.service';

@Injectable()
export class ProductDatabases implements OnModuleDestroy {
  private readonly dedicated = new Map<string, PrismaClient>();

  constructor(private readonly shared: PrismaService) {}

  forSchema(schema: ProductSchema): PrismaClient {
    const url = productDatabaseUrl(schema);
    if (!url || url === process.env.DATABASE_URL) return this.shared;

    const existing = this.dedicated.get(url);
    if (existing) return existing;

    const client = new PrismaClient({ datasourceUrl: url });
    this.dedicated.set(url, client);
    return client;
  }

  async onModuleDestroy() {
    await Promise.all([...this.dedicated.values()].map((client) => client.$disconnect()));
  }
}
