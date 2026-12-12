import { Global, Module } from '@nestjs/common';
import { PrismaService } from './prisma.service';
import { ProductDatabases } from './product-databases.service';
import { PublicReadCache } from './public-read-cache';
import { RedisService } from './redis.service';

@Global()
@Module({
  providers: [PrismaService, ProductDatabases, RedisService, PublicReadCache],
  exports: [PrismaService, ProductDatabases, RedisService, PublicReadCache],
})
export class PrismaModule {}
