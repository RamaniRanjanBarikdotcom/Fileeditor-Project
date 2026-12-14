import { Body, Controller, Delete, Get, NotFoundException, Param, ParseUUIDPipe, Patch, Post, Put, Query } from '@nestjs/common';
import { Audit, AuthenticatedOnly, ForbidSelfMembershipChange, RequirePermission } from '../access/decorators';
import { AuditQueryDto, AuditQueryService } from '../audit/audit-query.service';
import { GrantService } from './grant.service';
import {
  CreateTenantRoleDto, futureExpiry, ReplaceMemberRolesDto, ReplaceOverridesDto, TenantDeleteDto,
  TenantMembersQueryDto, TenantSettingsDto, TransferOwnershipDto, UpdateTenantRoleDto,
} from './tenant.dto';
import { currentTenant, TenantService } from './tenant.service';

const ok = <T>(data: T) => ({ success: true, data });

@Controller('tenant')
export class TenantController {
  constructor(private readonly tenant: TenantService, private readonly grants: GrantService, private readonly audits: AuditQueryService) {}

  @RequirePermission('tenant.settings.read')
  @Get()
  async settings() {
    return ok(await this.tenant.settings(currentTenant().organizationId));
  }

  @RequirePermission('tenant.settings.update')
  @Patch()
  async update(@Body() dto: TenantSettingsDto) {
    return ok(await this.tenant.updateSettings(currentTenant(), dto.name));
  }

  @RequirePermission('tenant.apps.read')
  @Get('apps')
  async apps() {
    return ok(await this.tenant.apps(currentTenant()));
  }

  @RequirePermission('tenant.members.read')
  @Get('members')
  async members(@Query() dto: TenantMembersQueryDto) {
    return ok(await this.tenant.listMembers(currentTenant().organizationId, dto));
  }

  @RequirePermission('tenant.members.read')
  @Get('members/:membershipId')
  async member(@Param('membershipId', ParseUUIDPipe) id: string) {
    return ok(await this.tenant.getMember(currentTenant().organizationId, id));
  }

  @RequirePermission('tenant.members.read')
  @Get('members/:membershipId/effective-permissions')
  async effectivePermissions(@Param('membershipId', ParseUUIDPipe) id: string) {
    return ok(await this.tenant.memberPermissions(currentTenant(), id));
  }

  @RequirePermission('tenant.members.assign_roles')
  @Get('members/:membershipId/grants')
  async memberGrants(@Param('membershipId', ParseUUIDPipe) id: string) {
    return ok(await this.tenant.memberGrants(currentTenant(), id));
  }

  @ForbidSelfMembershipChange()
  @RequirePermission('tenant.members.assign_roles')
  @Put('members/:membershipId/roles')
  async changeRoles(@Param('membershipId', ParseUUIDPipe) id: string, @Body() dto: ReplaceMemberRolesDto) {
    await this.grants.replaceRoles(currentTenant(), id, dto.roleIds, futureExpiry(dto.expiresAt));
    return ok(await this.tenant.getMember(currentTenant().organizationId, id));
  }

  @ForbidSelfMembershipChange()
  @RequirePermission('tenant.members.assign_roles')
  @Put('members/:membershipId/overrides')
  async changeOverrides(@Param('membershipId', ParseUUIDPipe) id: string, @Body() dto: ReplaceOverridesDto) {
    const items = dto.items.map(({ expiresAt, ...item }) => ({ ...item, expiresAt: futureExpiry(expiresAt) }));
    const { overrides } = await this.grants.replaceOverrides(currentTenant(), id, items);
    return ok(overrides);
  }

  @RequirePermission('tenant.members.suspend')
  @Post('members/:membershipId/suspend')
  async suspend(@Param('membershipId', ParseUUIDPipe) id: string) {
    return ok(await this.grants.setMemberStatus(currentTenant(), id, 'SUSPENDED'));
  }

  @RequirePermission('tenant.members.suspend')
  @Post('members/:membershipId/reactivate')
  async reactivate(@Param('membershipId', ParseUUIDPipe) id: string) {
    return ok(await this.grants.setMemberStatus(currentTenant(), id, 'ACTIVE'));
  }

  @RequirePermission('tenant.members.remove')
  @Delete('members/:membershipId')
  async remove(@Param('membershipId', ParseUUIDPipe) id: string) {
    return ok(await this.grants.removeMember(currentTenant(), id));
  }

  @AuthenticatedOnly({ allowDuringImpersonation: false })
  @Post('leave')
  async leave() {
    const context = currentTenant();
    if (!context.membershipId) throw new NotFoundException('Workspace membership not found.');
    return ok(await this.grants.removeMember(context, context.membershipId, true));
  }

  @RequirePermission('tenant.roles.read')
  @Get('roles')
  async roles() {
    return ok(await this.tenant.roles(currentTenant()));
  }

  @RequirePermission('tenant.roles.manage')
  @Post('roles')
  async createRole(@Body() dto: CreateTenantRoleDto) {
    return ok(await this.grants.createRole(currentTenant(), dto));
  }

  @RequirePermission('tenant.roles.manage')
  @Patch('roles/:id')
  async editRole(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateTenantRoleDto) {
    return ok(await this.grants.updateRole(currentTenant(), id, dto));
  }

  @RequirePermission('tenant.roles.manage')
  @Delete('roles/:id')
  async deleteRole(@Param('id', ParseUUIDPipe) id: string) {
    return ok(await this.grants.deleteRole(currentTenant(), id));
  }

  @RequirePermission('tenant.roles.read')
  @Get('permissions')
  permissions() {
    return ok(this.tenant.permissions(currentTenant()));
  }

  @Audit({ action: 'tenant.audit.viewed' })
  @RequirePermission('tenant.audit.read')
  @Get('audit-logs')
  async auditLogs(@Query() filters: AuditQueryDto) {
    return ok(await this.audits.list(filters, { organizationId: currentTenant().organizationId }));
  }

  @Audit({ action: 'tenant.audit.exported' })
  @RequirePermission('tenant.audit.export')
  @Get('audit-logs/export')
  async exportLogs(@Query() filters: AuditQueryDto) {
    return this.audits.export(filters, { organizationId: currentTenant().organizationId });
  }

  @RequirePermission('tenant.ownership.transfer')
  @Post('ownership-transfer')
  async transfer(@Body() dto: TransferOwnershipDto) {
    return ok(await this.tenant.transferOwnership(currentTenant(), dto));
  }

  @RequirePermission('tenant.delete')
  @Post('delete-request')
  async requestDeletion(@Body() dto: TenantDeleteDto) {
    return ok(await this.tenant.requestDeletion(currentTenant(), dto.reason));
  }
}
