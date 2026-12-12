import {
  BadRequestException, Body, ConflictException, Controller, ForbiddenException, Get, Inject, Injectable,
  Module, NotFoundException, Param, Post, Query, Req, ServiceUnavailableException,
} from '@nestjs/common';
import { BullModule, InjectQueue } from '@nestjs/bullmq';
import { PLATFORM_SDK, productQueuePriority, type PlatformRequest, type PlatformSdk } from '@docconv/platform-sdk';
import { queueConfiguration, featureEnabled } from '@docconv/shared-types';
import { createCommerceCredentialVault } from '@docconv/storage';
import { Prisma } from '@prisma/client';
import { createHash, randomUUID } from 'node:crypto';
import type { Queue } from 'bullmq';
import { IsIn, IsInt, IsUUID, Matches, Max, Min, ValidateIf } from 'class-validator';
import { ProductDatabases } from '../../common/product-databases.service';

const productsQueue = queueConfiguration('commerce:sync-products');
const inventoryQueue = queueConfiguration('commerce:sync-inventory');
const ordersQueue = queueConfiguration('commerce:sync-orders');
const writeQueue = queueConfiguration('commerce:apply-change');

type Resource = 'products' | 'inventory' | 'orders';
type Scope = { userId: string; orgId: string };
type Connection = { id: string; marketplace: string; external_account_id: string; region: string; status: string; last_sync_at: Date | null };
const publicConnection = Prisma.sql`id, marketplace, external_account_id, region, status, last_sync_at`;

class CreateFixture {
  @Matches(/^fixture-[a-z0-9-]{1,40}$/) externalId!: string;
}
class SyncInput {
  @IsIn(['products', 'inventory', 'orders']) resource!: Resource;
  @IsUUID() requestId!: string;
}
class PrepareWrite {
  @Matches(/^[a-f0-9-]{1,100}$/) productId!: string;
  @IsIn(['price', 'inventory']) operation!: 'price' | 'inventory';
  @ValidateIf((input) => input.operation === 'price') @IsInt() @Min(1) @Max(2147483647) amountMinor?: number;
  @ValidateIf((input) => input.operation === 'price') @IsIn(['USD', 'INR']) currency?: string;
  @ValidateIf((input) => input.operation === 'inventory') @IsInt() @Min(0) @Max(2147483647) quantity?: number;
  @ValidateIf((input) => input.operation === 'inventory') @Matches(/^[\w.:-]{1,160}$/) location?: string;
}

@Injectable()
class SellerCommerce {
  private readonly vault = featureEnabled(process.env.FEATURE_COMMERCE_FAKE) ? createCommerceCredentialVault() : undefined;

  constructor(
    private readonly databases: ProductDatabases,
    @Inject(PLATFORM_SDK) readonly sdk: PlatformSdk,
    @InjectQueue(productsQueue.name) private readonly products: Queue,
    @InjectQueue(inventoryQueue.name) private readonly inventory: Queue,
    @InjectQueue(ordersQueue.name) private readonly orders: Queue,
    @InjectQueue(writeQueue.name) private readonly writes: Queue,
  ) {}

  private get db() {
    return this.databases.forSchema('commerce');
  }

  private async connection(orgId: string, connectionId: string) {
    const [store] = await this.db.$queryRaw<Connection[]>`
      SELECT ${publicConnection} FROM commerce.store_connections
      WHERE org_id = ${orgId} AND id = ${connectionId} AND status = 'active'
    `;
    if (!store) throw new NotFoundException('Store connection not found.');
    return store;
  }

  async createFixture(actor: Scope, input: CreateFixture) {
    const vault = this.vault;
    if (!vault) throw new ServiceUnavailableException('Synthetic marketplace connections are disabled.');
    const { orgId, userId } = actor;
    const limit = await this.sdk.entitlements.limit(orgId, 'commerce.stores.max');
    const result = await this.db.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${'commerce:connections:' + orgId}, 0))`;
      const [existing] = await tx.$queryRaw<Connection[]>`
        SELECT ${publicConnection} FROM commerce.store_connections
        WHERE org_id = ${orgId} AND marketplace = 'fixture' AND external_account_id = ${input.externalId} AND region = ''
      `;
      if (existing) return { store: existing, created: false };
      const total = await tx.$queryRaw<Array<{ count: bigint }>>`
        SELECT COUNT(*) AS count FROM commerce.store_connections WHERE org_id = ${orgId} AND status = 'active'
      `;
      if (limit !== 'unlimited' && Number(total[0]?.count ?? 0) >= limit) {
        throw new ForbiddenException('The workspace store limit has been reached.');
      }
      const id = randomUUID();
      const ref = await vault.store(orgId, id, { accessToken: 'fixture-' + randomUUID() });
      const [created] = await tx.$queryRaw<Connection[]>`
        INSERT INTO commerce.store_connections (id, org_id, marketplace, external_account_id, credentials_ref, scopes)
        VALUES (${id}, ${orgId}, 'fixture', ${input.externalId}, ${ref}, ARRAY['read', 'write'])
        RETURNING ${publicConnection}
      `;
      return { store: created, created: true };
    }, { timeout: 15_000 });
    if (result.created && result.store) {
      await this.sdk.audit.log({ orgId, actorId: userId, action: 'commerce.fixture.connected', resource: result.store.id });
    }
    return result.store;
  }

  async list(orgId: string, view: 'connections' | 'products' | 'inventory' | 'orders' | 'jobs', after: string) {
    if (!/^[a-zA-Z0-9_.:-]{0,250}$/.test(after)) throw new NotFoundException('Invalid page cursor.');
    const query = {
      connections: Prisma.sql`SELECT ${publicConnection} FROM commerce.store_connections WHERE org_id = ${orgId} AND id > ${after}`,
      products: Prisma.sql`SELECT id, connection_id, external_id, sku, title, updated_at FROM commerce.products WHERE org_id = ${orgId} AND id > ${after}`,
      inventory: Prisma.sql`SELECT (product_id || ':' || location) AS id, product_id, location, quantity, updated_at
        FROM commerce.inventory_levels WHERE org_id = ${orgId} AND (product_id || ':' || location) > ${after}`,
      orders: Prisma.sql`SELECT id, connection_id, external_order_id, status, totals_json, ordered_at
        FROM commerce.orders WHERE org_id = ${orgId} AND id > ${after}`,
      jobs: Prisma.sql`SELECT id, connection_id, type, status, finished_at, error_code
        FROM commerce.sync_jobs WHERE org_id = ${orgId} AND id > ${after}`,
    };
    if (!Object.hasOwn(query, view)) throw new NotFoundException();
    const rows = await this.db.$queryRaw<Array<{ id: string }>>`${query[view]} ORDER BY id LIMIT 51`;
    return { data: rows.slice(0, 50), nextCursor: rows.length > 50 ? rows[49]?.id : null };
  }

  async start(orgId: string, connectionId: string, input: SyncInput) {
    await this.connection(orgId, connectionId);
    const id = createHash('sha256').update(JSON.stringify([orgId, input.requestId])).digest('hex');
    await this.db.$executeRaw`
      INSERT INTO commerce.sync_jobs (id, org_id, connection_id, type)
      VALUES (${id}, ${orgId}, ${connectionId}, ${input.resource}) ON CONFLICT DO NOTHING
    `;
    const [job] = await this.db.$queryRaw<Array<{ type: string; status: string }>>`
      SELECT type, status FROM commerce.sync_jobs WHERE org_id = ${orgId} AND connection_id = ${connectionId} AND id = ${id}
    `;
    if (job?.type !== input.resource) throw new ConflictException('This request ID belongs to a different sync.');
    if (job.status === 'queued' || job.status === 'running') {
      await this.deliver(this[input.resource], orgId, id, connectionId);
    }
    return { id, status: job.status };
  }

  async prepare(actor: Scope, connectionId: string, input: PrepareWrite) {
    const store = await this.connection(actor.orgId, connectionId);
    const [product] = await this.db.$queryRaw<Array<{ id: string; title: string }>>`
      SELECT id, title FROM commerce.products WHERE org_id = ${actor.orgId} AND connection_id = ${store.id} AND id = ${input.productId}
    `;
    if (!product) throw new NotFoundException('Listing not found.');
    const payload = input.operation === 'price' ? { amountMinor: input.amountMinor, currency: input.currency }
      : { quantity: input.quantity, location: input.location };
    const id = randomUUID();
    const expiresAt = new Date(Date.now() + 15 * 60_000);
    await this.db.$executeRaw`
      INSERT INTO commerce.write_requests (id, org_id, connection_id, product_id, actor_id, operation, payload_json, expires_at)
      VALUES (${id}, ${actor.orgId}, ${store.id}, ${product.id}, ${actor.userId}, ${input.operation}, ${JSON.stringify(payload)}::jsonb, ${expiresAt})
    `;
    return { id, title: product.title, operation: input.operation, ...payload, expiresAt };
  }

  async confirm(actor: Scope, id: string) {
    const [change] = await this.db.$queryRaw<Array<{ operation: string; connection_id: string; status: string; expires_at: Date; product_id: string }>>`
      SELECT operation, connection_id, status, expires_at, product_id FROM commerce.write_requests
      WHERE org_id = ${actor.orgId} AND id = ${id} AND actor_id = ${actor.userId}
    `;
    if (!change) throw new NotFoundException('Seller action not found.');
    if (change.status === 'unconfirmed' && change.expires_at <= new Date()) throw new ConflictException('This confirmation expired.');
    if (change.status === 'unconfirmed') {
      await this.sdk.audit.log({ orgId: actor.orgId, actorId: actor.userId, action: `commerce.${change.operation}.confirmed`,
        resource: id, metadata: { productId: change.product_id, connectionId: change.connection_id } });
      const changed = await this.db.$executeRaw`UPDATE commerce.write_requests SET status = 'confirmed', confirmed_at = now()
        WHERE org_id = ${actor.orgId} AND id = ${id} AND actor_id = ${actor.userId} AND status = 'unconfirmed' AND expires_at > now()`;
      if (!changed) throw new ConflictException('The pending confirmation changed. Reload its status.');
    }
    if (change.status !== 'complete' && change.status !== 'failed') await this.deliver(this.writes, actor.orgId, id, change.connection_id);
    return { id, accepted: true };
  }

  private async deliver(queue: Queue, orgId: string, id: string, connectionId: string) {
    const priority = await productQueuePriority(this.sdk, orgId, 'commerce');
    await queue.add('commerce', { id, orgId, connectionId }, {
      jobId: id, ...(priority && { priority }), attempts: 3, backoff: { type: 'exponential', delay: 1000 },
      removeOnComplete: 1000, removeOnFail: 1000,
    });
  }
}

@Controller('commerce')
class SellerCommerceController {
  constructor(private readonly commerce: SellerCommerce) {}

  private async principal(request: PlatformRequest, mutate = false) {
    const principal = await this.commerce.sdk.auth.requireUser(request);
    await this.commerce.sdk.entitlements.require(principal.orgId, 'commerce.access');
    if (mutate && !principal.roles.some((role) => role === 'OWNER' || role === 'ADMIN')) throw new ForbiddenException();
    return principal;
  }

  @Post('connections/fixture')
  async create(@Req() request: PlatformRequest, @Body() input: CreateFixture) {
    return { success: true, data: await this.commerce.createFixture(await this.principal(request, true), input) };
  }

  @Get('list/:view')
  async list(@Req() request: PlatformRequest, @Param('view') view: 'connections' | 'products' | 'inventory' | 'orders' | 'jobs',
    @Query('after') after = '') {
    const { orgId } = await this.principal(request);
    return { success: true, ...await this.commerce.list(orgId, view, after) };
  }

  @Post('connections/:id/sync')
  async start(@Req() request: PlatformRequest, @Param('id') id: string, @Body() input: SyncInput) {
    const { orgId } = await this.principal(request, true);
    return { success: true, data: await this.commerce.start(orgId, id, input) };
  }

  @Post('connections/:id/actions')
  async prepare(@Req() request: PlatformRequest, @Param('id') id: string, @Body() input: PrepareWrite) {
    return { success: true, data: await this.commerce.prepare(await this.principal(request, true), id, input) };
  }

  @Post('actions/:id/confirm')
  async confirm(@Req() request: PlatformRequest, @Param('id') id: string, @Body() input: unknown) {
    if (!input || typeof input !== 'object' || !('confirmed' in input) || input.confirmed !== true) {
      throw new BadRequestException('Explicit confirmation is required.');
    }
    return { success: true, data: await this.commerce.confirm(await this.principal(request, true), id) };
  }
}

@Module({
  imports: [BullModule.registerQueue(...[productsQueue, inventoryQueue, ordersQueue, writeQueue].map(({ name, prefix }) => ({ name, prefix })))],
  controllers: [SellerCommerceController], providers: [SellerCommerce],
})
export class SellerCommerceModule {}
