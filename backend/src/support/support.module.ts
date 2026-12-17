import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { resolve } from 'node:path';
import { CartModule } from '../cart/cart.module.js';
import type { Env } from '../config/env.js';
import { OrderHistoryModule } from '../orders/order-history.module.js';
import { SupabaseAdminService } from '../supabase/supabase-admin.service.js';
import { SupportAccountController } from './support.account.controller.js';
import { SupportAgentService } from './support.agent.service.js';
import { SupportAttachments } from './support.attachments.js';
import { SupportEventBus } from './support.bus.js';
import { SupportClock } from './support.clock.js';
import { SupportController } from './support.controller.js';
import { SupportCustomerService } from './support.customer.service.js';
import {
  LocalFileStore,
  SupabaseFileStore,
  SupportFileStore,
} from './support.file-store.js';
import { OpeningHours } from './support.hours.js';
import { GuestLinks } from './support.link.js';
import { SupportHistoryService } from './support.history.service.js';
import { SupportLinkingService } from './support.linking.service.js';
import { SupportMailer } from './support.mailer.js';
import { SupportRateLimits } from './support.rate-limit.js';
import { SupportRepository } from './support.repository.js';
import { SupportService } from './support.service.js';
import { SupportStaffController } from './support.staff.controller.js';
import { SupportStreamController } from './support.stream.controller.js';
import {
  DEFAULT_HEARTBEAT_MS,
  SUPPORT_HEARTBEAT_MS,
  SupportStreamService,
} from './support.stream.service.js';
import { StreamTickets } from './support.ticket.js';
import { AgentUploadGuard, CustomerUploadGuard } from './support.upload.js';

/** SCRUM-47 and SCRUM-49. Live support: requests, the agent queue and live updates. */
@Module({
  // For the customer details next to a chat (SCRUM-50).
  imports: [CartModule, OrderHistoryModule],
  controllers: [
    SupportAccountController,
    SupportController,
    SupportStaffController,
    SupportStreamController,
  ],
  providers: [
    SupportAttachments,
    SupportCustomerService,
    CustomerUploadGuard,
    AgentUploadGuard,
    {
      provide: SupportFileStore,
      inject: [ConfigService, SupabaseAdminService],
      useFactory: (
        config: ConfigService<Env, true>,
        supabase: SupabaseAdminService,
      ) => {
        if (config.get('STORAGE_DRIVER', { infer: true }) === 'supabase') {
          return new SupabaseFileStore(
            supabase,
            config.get('SUPABASE_SUPPORT_BUCKET', { infer: true }),
          );
        }
        return new LocalFileStore(
          resolve(config.get('SUPPORT_UPLOAD_DIR', { infer: true })),
        );
      },
    },
    SupportHistoryService,
    SupportLinkingService,
    GuestLinks,
    SupportMailer,
    SupportAgentService,
    SupportClock,
    SupportEventBus,
    SupportRateLimits,
    SupportRepository,
    SupportService,
    StreamTickets,
    SupportStreamService,
    { provide: SUPPORT_HEARTBEAT_MS, useValue: DEFAULT_HEARTBEAT_MS },
    {
      provide: OpeningHours,
      inject: [ConfigService],
      useFactory: (config: ConfigService<Env, true>) =>
        new OpeningHours(
          config.get('SUPPORT_SCHEDULE', { infer: true }),
          config.get('SUPPORT_TIMEZONE', { infer: true }),
        ),
    },
  ],
})
export class SupportModule {}
