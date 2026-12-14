import { Controller, Get } from '@nestjs/common';
import { RequirePermission } from '../access/decorators';
import { PrismaService } from '../common/prisma.service';
import { FeatureFlagsService } from '../feature-flags/feature-flags.service';

@Controller('platform')
export class PlatformCatalogController {
  constructor(private readonly prisma: PrismaService, private readonly flags: FeatureFlagsService) {}

  @Get('apps')
  @RequirePermission('platform.catalog.read')
  async apps() {
    return { success: true, data: await this.prisma.accessApp.findMany({ orderBy: { key: 'asc' } }) };
  }

  @Get('permissions')
  @RequirePermission('platform.catalog.read')
  async permissions() {
    const data = await this.prisma.permission.findMany({
      orderBy: { key: 'asc' },
      include: { rolePermissions: { where: { role: { deletedAt: null } }, select: {
        role: { select: { id: true, key: true, name: true, scope: true, organizationId: true } },
      } } },
    });
    return { success: true, data: data.map(({ rolePermissions, ...permission }) =>
      ({ ...permission, roles: rolePermissions.map(({ role }) => role) })) };
  }

  @Get('feature-flags')
  @RequirePermission('platform.feature_flags.read')
  flagsSnapshot() {
    return { success: true, data: this.flags.getFlags() };
  }
}
