import {
  changeReason,
  DEFAULT_HEARTBEAT_MS,
} from './support.stream.service.js';

describe('support streams', () => {
  it('send a heartbeat every 25 seconds', () => {
    expect(DEFAULT_HEARTBEAT_MS).toBe(25_000);
  });

  it.each([
    [null, 'waiting', 'created'],
    ['waiting', 'active', 'claimed'],
    ['active', 'waiting', 'released'],
    ['resolved', 'waiting', 'reopened'],
    ['active', 'resolved', 'resolved'],
    ['waiting', 'closed', 'closed'],
    ['resolved', 'closed', 'closed'],
  ])('call the change from %s to %s "%s"', (from, to, reason) => {
    expect(changeReason(from, to)).toBe(reason);
  });
});
