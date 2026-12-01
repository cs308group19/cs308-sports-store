import { Injectable } from '@nestjs/common';

/** The time every support rule works from. A provider, so tests can set the day and hour. */
@Injectable()
export class SupportClock {
  now(): Date {
    return new Date();
  }
}
