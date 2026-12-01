import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env } from '../config/env.js';
import { SupportAccountController } from './support.account.controller.js';
import { SupportAgentService } from './support.agent.service.js';
import { SupportEventBus } from './support.bus.js';
import { SupportClock } from './support.clock.js';
import { SupportController } from './support.controller.js';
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

/** SCRUM-47 and SCRUM-49. Live support: requests, the agent queue and live updates. */
@Module({
  controllers: [
    SupportAccountController,
    SupportController,
    SupportStaffController,
    SupportStreamController,
  ],
  providers: [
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
