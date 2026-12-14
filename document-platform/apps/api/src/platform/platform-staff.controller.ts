import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Patch, Post, Put, Query } from '@nestjs/common';
import { IsArray, IsIn, IsOptional, IsString, ArrayMaxSize, ArrayUnique, MaxLength } from 'class-validator';
import { RequirePermission } from '../access/decorators';
import { CreateTenantRoleDto, ReplaceMemberRolesDto, TenantMembersQueryDto, UpdateTenantRoleDto } from '../tenancy/tenant.dto';
import { PlatformWriteThrottle } from './platform-tenants.controller';
import { PlatformStaffService } from './platform-staff.service';

class PlatformUsersQueryDto extends TenantMembersQueryDto {
  @IsOptional() @IsIn(['ACTIVE', 'SUSPENDED']) status?: 'ACTIVE' | 'SUSPENDED';
}

class PlatformUserActionDto {
  @IsOptional() @IsString() @MaxLength(500) reason?: string;
}

class PlatformTemplateDto {
  @IsArray() @ArrayMaxSize(500) @ArrayUnique() @IsString({ each: true }) permissionKeys!: string[];
}

const ok = <T>(data: T) => ({ success: true, data });

@Controller('platform')
export class PlatformStaffController {
  constructor(private readonly staff: PlatformStaffService) {}

  @Get('users')
  @RequirePermission('platform.users.read')
  async users(@Query() query: PlatformUsersQueryDto) {
    return ok(await this.staff.users(query));
  }

  @Get('users/:id')
  @RequirePermission('platform.users.read')
  async user(@Param('id', ParseUUIDPipe) id: string) {
    return ok(await this.staff.user(id));
  }

  @Post('users/:id/suspend')
  @PlatformWriteThrottle()
  @RequirePermission('platform.users.manage')
  async suspend(@Param('id', ParseUUIDPipe) id: string, @Body() dto: PlatformUserActionDto) {
    return ok(await this.staff.changeUser(id, 'suspend', dto.reason));
  }

  @Post('users/:id/reactivate')
  @PlatformWriteThrottle()
  @RequirePermission('platform.users.manage')
  async reactivate(@Param('id', ParseUUIDPipe) id: string, @Body() dto: PlatformUserActionDto) {
    return ok(await this.staff.changeUser(id, 'reactivate', dto.reason));
  }

  @Post('users/:id/sign-out')
  @PlatformWriteThrottle()
  @RequirePermission('platform.users.manage')
  async signOut(@Param('id', ParseUUIDPipe) id: string, @Body() dto: PlatformUserActionDto) {
    return ok(await this.staff.changeUser(id, 'sign-out', dto.reason));
  }

  @Get('roles')
  @RequirePermission('platform.staff.read')
  async roles() {
    return ok(await this.staff.roles());
  }

  @Get('roles/:id')
  @RequirePermission('platform.staff.read')
  async role(@Param('id', ParseUUIDPipe) id: string) {
    return ok(await this.staff.role(id));
  }

  @Post('roles')
  @PlatformWriteThrottle()
  @RequirePermission('platform.staff.manage')
  async create(@Body() dto: CreateTenantRoleDto) {
    return ok(await this.staff.createRole(dto));
  }

  @Patch('roles/:id')
  @PlatformWriteThrottle()
  @RequirePermission('platform.staff.manage')
  async update(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateTenantRoleDto) {
    return ok(await this.staff.changeRole(id, dto));
  }

  @Delete('roles/:id')
  @PlatformWriteThrottle()
  @RequirePermission('platform.staff.manage')
  async remove(@Param('id', ParseUUIDPipe) id: string) {
    return ok(await this.staff.changeRole(id, null));
  }

  @Put('staff/:userId/roles')
  @PlatformWriteThrottle()
  @RequirePermission('platform.staff.manage')
  async assign(@Param('userId', ParseUUIDPipe) id: string, @Body() dto: ReplaceMemberRolesDto) {
    return ok(await this.staff.assign(id, dto));
  }

  @Patch('role-templates/:key')
  @PlatformWriteThrottle()
  @RequirePermission('platform.role_templates.manage')
  async template(@Param('key') key: string, @Body() dto: PlatformTemplateDto) {
    return ok(await this.staff.updateTemplate(key, dto.permissionKeys));
  }
}
