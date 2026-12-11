import { Global, Module } from '@nestjs/common';
import { PrismaService } from './prisma.service';
import { ProductDatabases } from './product-databases.service';
import { RedisService } from './redis.service';

@Global()
@Module({
  providers: [PrismaService, ProductDatabases, RedisService],
  exports: [PrismaService, ProductDatabases, RedisService],
})
export class PrismaModule {}
