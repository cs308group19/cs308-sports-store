import {
  DEFAULT_SCHEDULE,
  DEFAULT_TIMEZONE,
  isValidTimeZone,
  OpeningHours,
  parseSchedule,
} from './support.hours.js';

describe('parseSchedule', () => {
  it('reads a weekday range', () => {
    expect(parseSchedule('1-5 09:00-18:00')).toEqual([
      { firstDay: 1, lastDay: 5, opens: 540, closes: 1080 },
    ]);
  });

  it('reads several ranges, single days and 24:00', () => {
    expect(parseSchedule(' 1-5 09:00-18:00 ; 6 10:00-24:00 ; ')).toEqual([
      { firstDay: 1, lastDay: 5, opens: 540, closes: 1080 },
      { firstDay: 6, lastDay: 6, opens: 600, closes: 1440 },
    ]);
  });

  it.each([
    '',
    ';',
    'weekdays 09:00-18:00',
    '1-5',
    '09:00-18:00',
    '0-5 09:00-18:00',
    '1-8 09:00-18:00',
    '5-1 09:00-18:00',
    '1-5 9:00-18:00',
    '1-5 09:00-09:00',
    '1-5 18:00-09:00',
    '1-5 09:60-18:00',
    '1-5 09:00-24:01',
    '1-5 09:00-25:00',
    '1-5 09:00–18:00',
    '1-5 09:00-18:00;nonsense',
  ])('refuses "%s"', (text) => {
    expect(() => parseSchedule(text)).toThrow(/SUPPORT_SCHEDULE/);
  });
});

describe('isValidTimeZone', () => {
  it('knows real zones from made-up ones', () => {
    expect(isValidTimeZone('Europe/Istanbul')).toBe(true);
    expect(isValidTimeZone('UTC')).toBe(true);
    expect(isValidTimeZone('Europe/Rally')).toBe(false);
  });
});

describe('OpeningHours', () => {
  // Istanbul is UTC+3 all year. 30 November 2026 is a Monday.
  const istanbul = (schedule = DEFAULT_SCHEDULE) =>
    new OpeningHours(schedule, DEFAULT_TIMEZONE);
  const at = (local: string) => new Date(`${local}+03:00`);
  const iso = (local: string) => at(local).toISOString();
  const open = { isOpenNow: true, nextOpenAt: null };
  const closedUntil = (local: string) => ({
    isOpenNow: false,
    nextOpenAt: iso(local),
  });

  it.each([
    [
      'one second before opening',
      '2026-11-30T08:59:59',
      closedUntil('2026-11-30T09:00:00'),
    ],
    ['at the opening time', '2026-11-30T09:00:00', open],
    ['in the middle of the day', '2026-11-30T13:00:00', open],
    ['one second before closing', '2026-11-30T17:59:59', open],
    [
      'at the closing time',
      '2026-11-30T18:00:00',
      closedUntil('2026-12-01T09:00:00'),
    ],
    [
      'after closing',
      '2026-11-30T22:30:00',
      closedUntil('2026-12-01T09:00:00'),
    ],
    [
      'just after midnight',
      '2026-12-01T00:00:00',
      closedUntil('2026-12-01T09:00:00'),
    ],
    [
      'on Friday evening',
      '2026-12-04T18:00:00',
      closedUntil('2026-12-07T09:00:00'),
    ],
    ['on Saturday', '2026-12-05T12:00:00', closedUntil('2026-12-07T09:00:00')],
    [
      'late on Sunday',
      '2026-12-06T23:59:59',
      closedUntil('2026-12-07T09:00:00'),
    ],
    [
      'over the end of a year',
      '2026-12-31T19:00:00',
      closedUntil('2027-01-01T09:00:00'),
    ],
  ])('%s', (_name, local, expected) => {
    expect(istanbul().state(at(local))).toEqual(expected);
  });

  it('uses the support time zone, not the server clock', () => {
    // 06:30 UTC on a Monday is 09:30 in Istanbul, and 05:30 UTC is 08:30.
    expect(istanbul().state(new Date('2026-11-30T06:30:00Z'))).toEqual(open);
    expect(istanbul().state(new Date('2026-11-30T05:30:00Z'))).toEqual({
      isOpenNow: false,
      nextOpenAt: '2026-11-30T06:00:00.000Z',
    });
  });

  describe('with several ranges', () => {
    const split = istanbul('6 10:00-14:00;1-5 13:00-18:00;1-5 09:00-12:00');

    it.each([
      [
        'during the lunch break',
        '2026-11-30T12:00:00',
        closedUntil('2026-11-30T13:00:00'),
      ],
      ['after the break', '2026-11-30T13:00:00', open],
      [
        'on Friday evening, before the Saturday range',
        '2026-12-04T19:00:00',
        closedUntil('2026-12-05T10:00:00'),
      ],
      ['inside the Saturday range', '2026-12-05T13:59:00', open],
      [
        'after the Saturday range',
        '2026-12-05T14:00:00',
        closedUntil('2026-12-07T09:00:00'),
      ],
    ])('%s', (_name, local, expected) => {
      expect(split.state(at(local))).toEqual(expected);
    });
  });

  it('waits a whole week for a schedule with one short opening', () => {
    expect(istanbul('1 09:00-10:00').state(at('2026-11-30T10:00:00'))).toEqual(
      closedUntil('2026-12-07T09:00:00'),
    );
  });

  it('stays open across midnight when two ranges meet', () => {
    const night = istanbul('1 20:00-24:00;2 00:00-02:00');
    expect(night.state(at('2026-11-30T23:59:59'))).toEqual(open);
    expect(night.state(at('2026-12-01T00:00:00'))).toEqual(open);
    expect(night.state(at('2026-12-01T02:00:00'))).toEqual(
      closedUntil('2026-12-07T20:00:00'),
    );
  });

  describe('the start of a day', () => {
    it.each([
      ['2026-12-01', 0, '2026-11-30T21:00:00.000Z'],
      ['2026-12-01', 1, '2026-12-01T21:00:00.000Z'],
      ['2026-12-31', 1, '2026-12-31T21:00:00.000Z'],
    ])('%s plus %i in Istanbul', (date, later, expected) => {
      expect(istanbul().startOfDay(date, later).toISOString()).toBe(expected);
    });

    it('follows daylight saving time', () => {
      const berlin = new OpeningHours('1 09:00-10:00', 'Europe/Berlin');
      expect(berlin.startOfDay('2027-03-28').toISOString()).toBe(
        '2027-03-27T23:00:00.000Z',
      );
      expect(berlin.startOfDay('2027-03-28', 1).toISOString()).toBe(
        '2027-03-28T22:00:00.000Z',
      );
    });
  });

  // Berlin changes its clocks, Istanbul does not.
  describe('in a time zone with daylight saving time', () => {
    const berlin = new OpeningHours('1-7 09:00-18:00', 'Europe/Berlin');

    it('opens at 09:00 local time on both sides of the spring change', () => {
      // 28 March 2027 is the day the clocks go forward: UTC+1 becomes UTC+2.
      expect(berlin.state(new Date('2027-03-27T18:00:00Z')).nextOpenAt).toBe(
        '2027-03-28T07:00:00.000Z',
      );
      expect(berlin.state(new Date('2027-03-26T18:00:00Z')).nextOpenAt).toBe(
        '2027-03-27T08:00:00.000Z',
      );
    });

    it('opens at 09:00 local time after the autumn change', () => {
      // 31 October 2027: UTC+2 becomes UTC+1.
      expect(berlin.state(new Date('2027-10-30T18:00:00Z')).nextOpenAt).toBe(
        '2027-10-31T08:00:00.000Z',
      );
    });

    it('moves an opening time the clocks skip to after the change', () => {
      const early = new OpeningHours('7 02:30-04:00', 'Europe/Berlin');
      expect(early.state(new Date('2027-03-27T12:00:00Z')).nextOpenAt).toBe(
        '2027-03-28T01:30:00.000Z',
      );
    });

    it('takes the first of an opening time that happens twice', () => {
      const early = new OpeningHours('7 02:30-04:00', 'Europe/Berlin');
      expect(early.state(new Date('2027-10-30T12:00:00Z')).nextOpenAt).toBe(
        '2027-10-31T00:30:00.000Z',
      );
    });
  });
});
