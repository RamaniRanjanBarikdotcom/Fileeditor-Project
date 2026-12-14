import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { ArrayMaxSize, ArrayUnique, IsArray, IsEmail, IsOptional, IsUUID, MaxLength } from 'class-validator';
import { CrossWorkspaceLookup, AuthenticatedOnly, Public, RequirePermission } from '../access/decorators';
import { AccessError } from '../access/errors';
import { RequestContext } from '../access/request-context';
import { InvitesService } from './invites.service';
import { currentTenant } from './tenant.service';

export class CreateInviteDto {
  @IsEmail() @MaxLength(254) email!: string;
  @IsArray() @ArrayMaxSize(100) @ArrayUnique() @IsUUID('all', { each: true }) roleIds!: string[];
}

class InviteListDto {
  @IsOptional() @IsUUID() cursor?: string;
}

const frequency = { short: { limit: 10, ttl: 60_000 } };
const ok = <T>(data: T) => ({ success: true, data });

@Controller('tenant/invites')
export class TenantInvitesController {
  constructor(private readonly invites: InvitesService) {}

  @RequirePermission('tenant.members.read')
  @Get()
  async list(@Query() query: InviteListDto) {
    return ok(await this.invites.list(currentTenant().organizationId, query.cursor));
  }

  @RequirePermission('tenant.members.invite')
  @Throttle(frequency)
  @Post()
  async create(@Body() dto: CreateInviteDto) {
    return ok(await this.invites.create(currentTenant(), dto));
  }

  @RequirePermission('tenant.members.invite')
  @Throttle(frequency)
  @Post(':id/resend')
  async resend(@Param('id', ParseUUIDPipe) id: string) {
    return ok(await this.invites.resend(currentTenant(), id));
  }

  @RequirePermission('tenant.members.invite')
  @Throttle(frequency)
  @Delete(':id')
  async revoke(@Param('id', ParseUUIDPipe) id: string) {
    return ok(await this.invites.revoke(currentTenant(), id));
  }
}

@Controller('invites')
@CrossWorkspaceLookup()
export class PublicInvitesController {
  constructor(private readonly invites: InvitesService) {}

  @Public()
  @Throttle(frequency)
  @Get(':token')
  async preview(@Param('token') token: string) {
    return ok(await this.invites.preview(token));
  }

  @AuthenticatedOnly({ allowDuringImpersonation: false })
  @Throttle(frequency)
  @Post(':token/accept')
  async accept(@Param('token') token: string) {
    const actor = RequestContext.access();
    if (!actor) throw new AccessError('AUTH_REQUIRED');
    return ok(await this.invites.accept(token, actor.userId));
  }
}
