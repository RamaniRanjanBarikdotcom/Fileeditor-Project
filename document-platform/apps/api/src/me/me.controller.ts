import { Audit, AuthenticatedOnly, CrossWorkspaceLookup } from '../access/decorators';
import { Controller, Get, Query, Req, Res, UseGuards } from '@nestjs/common';
import type { Request, Response } from 'express';
import { AuditQueryDto, AuditQueryService } from '../audit/audit-query.service';
import { currentTenant } from '../tenancy/tenant.service';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { MeService, type MePrincipal } from './me.service';

@Controller('me')
@UseGuards(JwtAuthGuard)
export class MeController {
  constructor(private readonly me: MeService, private readonly audit: AuditQueryService) {}

  @AuthenticatedOnly()
  @Get('access')
  async getAccess(
    @Req() req: Request & { user: MePrincipal },
    @Res({ passthrough: true }) res: Response,
  ) {
    const data = await this.me.getAccess(req.user);
    res.setHeader('X-Access-Version', `${data.versions.user}.${data.versions.tenant}`);
    return { success: true, data };
  }

  @AuthenticatedOnly()
  @Get('tenants')
  @CrossWorkspaceLookup()
  async listTenants(@Req() req: Request & { user: MePrincipal }) {
    return { success: true, data: await this.me.listTenants(req.user.userId) };
  }

  @Audit({ action: 'me.activity.viewed' })
  @AuthenticatedOnly()
  @Get('activity')
  async activity(@Query() filters: AuditQueryDto) {
    const { userId, organizationId } = currentTenant();
    return { success: true, data: await this.audit.list(filters, { userId, organizationId }) };
  }
}
