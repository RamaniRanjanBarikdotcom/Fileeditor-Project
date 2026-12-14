import { Module } from '@nestjs/common';
import { TransactionalEmailService } from '../auth/transactional-email.service';
import { PublicInvitesController, TenantInvitesController } from './invites.controller';
import { InvitesService } from './invites.service';
import { TenancyModule } from './tenancy.module';

@Module({
  imports: [TenancyModule],
  providers: [InvitesService, TransactionalEmailService],
  controllers: [PublicInvitesController, TenantInvitesController],
  exports: [InvitesService],
})
export class InvitesModule {}
