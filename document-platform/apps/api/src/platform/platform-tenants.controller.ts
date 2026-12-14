import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post, Put, Query } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { RequirePermission } from '../access/decorators';
import { ReplaceMemberRolesDto, TenantDeleteDto, TenantMembersQueryDto, TenantSettingsDto } from '../tenancy/tenant.dto';
import {
  PlatformTenantsQueryDto, ProvisionPlatformTenantDto, TenantAppChangeDto, TenantCeilingOverridesDto, TenantChangeReasonDto,
} from './platform-tenants.dto';
import { PlatformTenantsService } from './platform-tenants.service';

const ok = <T>(data: T) => ({ success: true, data });
export const PlatformWriteThrottle = () => Throttle({ short: { limit: 10, ttl: 60_000 } });

@Controller('platform/tenants')
export class PlatformTenantsController {
  constructor(private readonly tenants: PlatformTenantsService) {}

  @Get()
  @RequirePermission('platform.tenants.read')
  async list(@Query() dto: PlatformTenantsQueryDto) {
    return ok(await this.tenants.list(dto));
  }

  @Post()
  @PlatformWriteThrottle()
  @RequirePermission('platform.tenants.create')
  async create(@Body() dto: ProvisionPlatformTenantDto) {
    return ok(await this.tenants.create(dto));
  }

  @Get(':id')
  @RequirePermission('platform.tenants.read')
  async detail(@Param('id', ParseUUIDPipe) id: string) {
    return ok(await this.tenants.detail(id));
  }

  @Patch(':id')
  @PlatformWriteThrottle()
  @RequirePermission('platform.tenants.update')
  async rename(@Param('id', ParseUUIDPipe) id: string, @Body() dto: TenantSettingsDto) {
    return ok(await this.tenants.rename(id, dto.name));
  }

  @Post(':id/suspend')
  @PlatformWriteThrottle()
  @RequirePermission('platform.tenants.suspend')
  async suspend(@Param('id', ParseUUIDPipe) id: string, @Body() dto: TenantChangeReasonDto) {
    return ok(await this.tenants.setStatus(id, 'SUSPENDED', dto.reason));
  }

  @Post(':id/reactivate')
  @PlatformWriteThrottle()
  @RequirePermission('platform.tenants.suspend')
  async reactivate(@Param('id', ParseUUIDPipe) id: string) {
    return ok(await this.tenants.setStatus(id, 'ACTIVE'));
  }

  @Post(':id/delete-request')
  @PlatformWriteThrottle()
  @RequirePermission('platform.tenants.delete')
  async requestDeletion(@Param('id', ParseUUIDPipe) id: string, @Body() dto: TenantDeleteDto) {
    return ok(await this.tenants.setStatus(id, 'PENDING_DELETION', dto.reason));
  }

  @Get(':id/apps')
  @RequirePermission('platform.tenant_apps.read')
  async apps(@Param('id', ParseUUIDPipe) id: string) {
    return ok(await this.tenants.apps(id));
  }

  @Get(':id/ceiling')
  @RequirePermission('platform.tenant_apps.read')
  async ceiling(@Param('id', ParseUUIDPipe) id: string) {
    return ok(await this.tenants.computedCeiling(id));
  }

  @Put(':id/apps/:appKey')
  @PlatformWriteThrottle()
  @RequirePermission('platform.tenant_apps.manage')
  async changeApp(@Param('id', ParseUUIDPipe) id: string, @Param('appKey') appKey: string, @Body() dto: TenantAppChangeDto) {
    return ok(await this.tenants.setApp(id, appKey, dto));
  }

  @Put(':id/permission-overrides')
  @PlatformWriteThrottle()
  @RequirePermission('platform.tenant_apps.manage')
  async changeCeiling(@Param('id', ParseUUIDPipe) id: string, @Body() dto: TenantCeilingOverridesDto) {
    return ok(await this.tenants.setOverrides(id, dto));
  }

  @Get(':id/members')
  @RequirePermission('platform.tenant_members.read')
  async members(@Param('id', ParseUUIDPipe) id: string, @Query() dto: TenantMembersQueryDto) {
    return ok(await this.tenants.members(id, dto));
  }

  @Get(':id/members/:membershipId/effective-permissions')
  @RequirePermission('platform.tenant_members.read')
  async memberPermissions(@Param('id', ParseUUIDPipe) id: string, @Param('membershipId', ParseUUIDPipe) membershipId: string) {
    return ok(await this.tenants.memberPermissions(id, membershipId));
  }

  @Put(':id/members/:membershipId/roles')
  @PlatformWriteThrottle()
  @RequirePermission('platform.tenant_members.manage')
  async changeRoles(@Param('id', ParseUUIDPipe) id: string, @Param('membershipId', ParseUUIDPipe) membershipId: string,
    @Body() dto: ReplaceMemberRolesDto) {
    return ok(await this.tenants.setMemberRoles(id, membershipId, dto));
  }
}
