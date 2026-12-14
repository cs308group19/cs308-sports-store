import {
  type ConversationRecord,
  type EventRecord,
  firstName,
  isReopened,
  lastHandler,
  type MessageRecord,
  preview,
  PREVIEW_LENGTH,
  requesterName,
  toEventView,
  toMessageView,
  transcriptText,
  waitingSince,
} from './support.mapper.js';

const date = (hour: number) => new Date(Date.UTC(2026, 11, 1, hour));

const message = (overrides: Partial<MessageRecord> = {}): MessageRecord => ({
  id: 1n,
  senderType: 'agent',
  body: 'Hello',
  createdAt: date(9),
  sender: { fullName: 'Sam Support' },
  attachments: [],
  ...overrides,
});

const event = (
  hour: number,
  fromStatus: EventRecord['fromStatus'],
  toStatus: EventRecord['toStatus'],
  actorType = 'customer',
  fullName?: string,
): EventRecord => ({
  id: BigInt(hour),
  fromStatus,
  toStatus,
  actorType,
  note: null,
  createdAt: date(hour),
  actor: fullName ? { fullName } : null,
});

describe('support views', () => {
  it.each([
    ['Sam Support', 'Sam'],
    ['  Ada   Lovelace ', 'Ada'],
    ['Cher', 'Cher'],
    ['', 'Support'],
    [undefined, 'Support'],
  ])('reads the first name of %j', (fullName, expected) => {
    expect(firstName(fullName)).toBe(expected);
  });

  it('describe attached files, with their size as a number', () => {
    const row = message({
      attachments: [
        {
          id: 7n,
          fileName: 'broken strings.jpg',
          mimeType: 'image/jpeg',
          mediaCategory: 'image',
          sizeBytes: 2048n,
        },
      ],
    });

    expect(toMessageView(row, 'customer', 'Jamie').attachments).toEqual([
      {
        id: 7,
        fileName: 'broken strings.jpg',
        mimeType: 'image/jpeg',
        category: 'image',
        sizeBytes: 2048,
      },
    ]);
  });

  it('show a customer only the first name of an agent', () => {
    expect(toMessageView(message(), 'customer', 'Jamie').senderName).toBe(
      'Sam',
    );
    expect(toMessageView(message(), 'agent', 'Jamie').senderName).toBe(
      'Sam Support',
    );
  });

  it.each(['customer', 'guest'])(
    'name the %s only for agents',
    (senderType) => {
      const row = message({ senderType, sender: null });
      expect(toMessageView(row, 'customer', 'Jamie').senderName).toBeNull();
      expect(toMessageView(row, 'agent', 'Jamie').senderName).toBe('Jamie');
    },
  );

  it('give the Rally transcript no sender', () => {
    const row = message({ senderType: 'context', sender: null });
    expect(toMessageView(row, 'agent', 'Jamie').senderName).toBeNull();
  });

  it('never put profile ids in a view', () => {
    const view = toEventView(
      event(10, 'waiting', 'active', 'agent', 'Sam Support'),
      'customer',
      'Jamie',
    );
    expect(view).toEqual({
      id: 10,
      fromStatus: 'waiting',
      toStatus: 'active',
      actorType: 'agent',
      actorName: 'Sam',
      note: null,
      createdAt: '2026-12-01T10:00:00.000Z',
    });
  });

  it('give system events no name', () => {
    const row = event(11, 'resolved', 'closed', 'system');
    expect(toEventView(row, 'agent', 'Jamie').actorName).toBeNull();
  });

  it.each([
    [{ customer: { fullName: 'Jamie' }, guestName: null }, 'Jamie'],
    [{ customer: null, guestName: 'Gus' }, 'Gus'],
    [{ customer: null, guestName: null }, 'Guest'],
  ])('call the requester of %j %s', (record, name) => {
    expect(requesterName(record as ConversationRecord)).toBe(name);
  });

  it('shorten a preview to one line without splitting characters', () => {
    expect(preview(' two\n\nlines ')).toBe('two lines');
    expect(preview(undefined)).toBe('');
    expect(preview('a'.repeat(PREVIEW_LENGTH))).toHaveLength(PREVIEW_LENGTH);
    expect(Array.from(preview('🎾'.repeat(200)))).toEqual([
      ...Array.from({ length: PREVIEW_LENGTH - 1 }, () => '🎾'),
      '…',
    ]);
  });

  it('write the Rally conversation as plain text', () => {
    expect(
      transcriptText([
        { role: 'user', content: 'Where is my order?' },
        { role: 'assistant', content: 'Let me check.\nOne moment.' },
      ]),
    ).toBe('Customer: Where is my order?\n\nRally: Let me check.\nOne moment.');
  });

  describe('of the history', () => {
    const history = [
      event(8, null, 'waiting'),
      event(9, 'waiting', 'active', 'agent', 'Sam Support'),
      event(10, 'active', 'resolved', 'agent', 'Sam Support'),
      event(11, 'resolved', 'waiting'),
    ];

    it('measure the wait from the last time it joined the queue', () => {
      expect(waitingSince(history, date(7))).toEqual(date(11));
      expect(waitingSince(history.slice(0, 1), date(7))).toEqual(date(8));
      expect(waitingSince([], date(7))).toEqual(date(7));
    });

    it('do not restart the wait for a line that changes nothing', () => {
      const linked = event(12, 'waiting', 'waiting', 'customer');
      expect(waitingSince([...history, linked], date(7))).toEqual(date(11));
      expect(isReopened([history[0], linked])).toBe(false);
    });

    it('know a reopened request', () => {
      expect(isReopened(history)).toBe(true);
      expect(isReopened(history.slice(0, 3))).toBe(false);
    });

    it('find who handled it last', () => {
      expect(lastHandler(history)?.actor?.fullName).toBe('Sam Support');
      expect(lastHandler(history.slice(0, 1))).toBeUndefined();
    });
  });
});
