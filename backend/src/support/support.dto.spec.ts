import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import {
  CreateConversationDto,
  StreamTicketDto,
  SupportMessageDto,
} from './support.dto.js';

describe('support DTOs', () => {
  /** The same options as the global ValidationPipe. */
  const check = async <T extends object>(type: new () => T, body: object) => {
    const value = plainToInstance(type, body);
    const errors = await validate(value, {
      whitelist: true,
      forbidNonWhitelisted: true,
    });
    return { value, invalid: errors.map((error) => error.property) };
  };

  describe('a message', () => {
    it('is trimmed', async () => {
      const { value, invalid } = await check(SupportMessageDto, {
        message: '  hello \n',
      });
      expect(invalid).toEqual([]);
      expect(value.message).toBe('hello');
    });

    it.each([
      ['one character', 'a'],
      ['2000 characters', 'a'.repeat(2000)],
      ['2000 characters inside spaces', ` ${'a'.repeat(2000)} `],
      ['2000 emoji', '🎾'.repeat(2000)],
      ['HTML, kept as plain text', '<script>alert(1)</script>'],
    ])('may be %s', async (_name, message) => {
      expect((await check(SupportMessageDto, { message })).invalid).toEqual([]);
    });

    it.each([
      ['empty', ''],
      ['only spaces', '   \n '],
      ['2001 characters', 'a'.repeat(2001)],
      ['a number', 7],
      ['a list', ['hi']],
      ['null', null],
      ['missing', undefined],
      ['a null byte', 'a\u0000b'],
    ])('may not be %s', async (_name, message) => {
      expect((await check(SupportMessageDto, { message })).invalid).toEqual([
        'message',
      ]);
    });

    it('comes with nothing else', async () => {
      expect(
        (
          await check(SupportMessageDto, {
            message: 'hi',
            customerId: 'someone',
          })
        ).invalid,
      ).toEqual(['customerId']);
    });
  });

  describe('a new request', () => {
    const rally = (count: number) =>
      Array.from({ length: count }, () => ({
        role: 'user',
        content: 'question',
      }));

    it('needs only a message', async () => {
      expect(
        (await check(CreateConversationDto, { message: 'help' })).invalid,
      ).toEqual([]);
    });

    it('trims the guest name and lowercases the email', async () => {
      const { value, invalid } = await check(CreateConversationDto, {
        message: 'help',
        name: '  Sam Guest ',
        email: ' Sam.Guest@Example.COM ',
      });
      expect(invalid).toEqual([]);
      expect(value).toMatchObject({
        name: 'Sam Guest',
        email: 'sam.guest@example.com',
      });
    });

    it.each([
      ['name', ''],
      ['name', '   '],
      ['name', 'a'.repeat(121)],
      ['name', 'Sam\r\nBcc: someone'],
      ['name', 'Sam\u0000'],
      ['name', 5],
      ['email', 'not an email'],
      ['email', ''],
      ['email', `${'a'.repeat(250)}@b.co`],
      ['rallyTranscript', 'text'],
      ['rallyTranscript', rally(11)],
      ['rallyTranscript', ['text']],
      ['rallyTranscript', [{ role: 'system', content: 'x' }]],
      ['rallyTranscript', [{ role: 'user', content: '' }]],
      ['rallyTranscript', [{ role: 'user', content: 'a'.repeat(2001) }]],
      ['rallyTranscript', [{ role: 'user', content: 'a', extra: 1 }]],
      ['customerId', 'someone'],
      ['status', 'active'],
    ])('refuses %s %j', async (property, bad) => {
      expect(
        (
          await check(CreateConversationDto, {
            message: 'help',
            [property]: bad,
          })
        ).invalid,
      ).toEqual([property]);
    });

    it.each([0, 10])('takes %i Rally messages', async (count) => {
      expect(
        (
          await check(CreateConversationDto, {
            message: 'help',
            rallyTranscript: rally(count),
          })
        ).invalid,
      ).toEqual([]);
    });
  });

  describe('a stream ticket request', () => {
    it.each([
      [{}, undefined],
      [{ conversationId: 12 }, '12'],
      [{ conversationId: '12' }, '12'],
    ])('reads %j', async (body, id) => {
      const { value, invalid } = await check(StreamTicketDto, body);
      expect(invalid).toEqual([]);
      expect(value.conversationId).toBe(id);
    });

    it.each([0, -1, 1.5, 'abc', '', '012', true])(
      'refuses conversation id %j',
      async (conversationId) => {
        expect(
          (await check(StreamTicketDto, { conversationId })).invalid,
        ).toEqual(['conversationId']);
      },
    );
  });
});
