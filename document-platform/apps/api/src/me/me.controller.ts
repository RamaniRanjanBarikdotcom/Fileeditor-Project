import { AuthenticatedOnly } from '../access/decorators';
import { Controller, Get, Req, Res, UseGuards } from '@nestjs/common';
import type { Request, Response } from 'express';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { MeService, type MePrincipal } from './me.service';

@Controller('me')
@UseGuards(JwtAuthGuard)
export class MeController {
  constructor(private readonly me: MeService) {}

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
  async listTenants(@Req() req: Request & { user: MePrincipal }) {
    return { success: true, data: await this.me.listTenants(req.user.userId) };
  }
}
