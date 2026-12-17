import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsEmail,
  IsIn,
  IsInt,
  IsObject,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  NotContains,
  ValidateBy,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { ConversationStatus } from '../generated/prisma/enums.js';

export const MAX_SUPPORT_MESSAGE_LENGTH = 2000;
export const MAX_RALLY_MESSAGES = 10;
export const MAX_GUEST_NAME_LENGTH = 120;
export const MAX_GUEST_EMAIL_LENGTH = 254;
/** Room for a first message and ten Rally messages of 2000 four-byte characters. */
export const SUPPORT_BODY_LIMIT = '128kb';

const trimmed = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

/** Left out (or null) is allowed; anything else is checked. */
const given = (_object: unknown, value: unknown) =>
  value !== undefined && value !== null;

/** A message: 1 to 2000 characters after trimming. PostgreSQL text cannot hold a null byte. */
function MessageText(): PropertyDecorator {
  const decorators = [
    Transform(trimmed),
    IsString(),
    MinLength(1),
    MaxLength(MAX_SUPPORT_MESSAGE_LENGTH),
    NotContains('\u0000', { message: '$property must not contain null bytes' }),
  ];
  return (target, key) => {
    for (const decorate of decorators) decorate(target, key);
  };
}

/** Body of POST .../messages, for customers, guests and agents. */
export class SupportMessageDto {
  @MessageText()
  message: string;
}

export class RallyMessageDto {
  @IsIn(['user', 'assistant'])
  role: 'user' | 'assistant';

  @MessageText()
  content: string;
}

/**
 * Body of POST /api/support/conversations. Who must send `name` and `email` depends on the
 * session, so the service checks that: guests must, signed-in customers must not.
 */
export class CreateConversationDto extends SupportMessageDto {
  @ValidateIf(given)
  @Transform(trimmed)
  @IsString()
  @MinLength(1)
  @MaxLength(MAX_GUEST_NAME_LENGTH)
  // One line of ordinary characters: the name later goes into emails.
  @Matches(/^[^\p{Cc}]*$/u, {
    message: 'name must not contain control characters',
  })
  name?: string | null;

  @ValidateIf(given)
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim().toLowerCase() : value,
  )
  @IsEmail()
  @MaxLength(MAX_GUEST_EMAIL_LENGTH)
  email?: string | null;

  /** The end of the conversation with Rally, oldest first. */
  @ValidateIf(given)
  @IsArray()
  @ArrayMaxSize(MAX_RALLY_MESSAGES)
  @IsObject({ each: true })
  @ValidateNested({ each: true })
  @Type(() => RallyMessageDto)
  rallyTranscript?: RallyMessageDto[] | null;
}

/** A query parameter left empty, as a form does, counts as not sent. */
const blankAsAbsent = ({ value }: { value: unknown }) => {
  const text = typeof value === 'string' ? value.trim() : value;
  return text === '' ? undefined : text;
};

/** A date that exists, written YYYY-MM-DD. */
function IsCalendarDate(): PropertyDecorator {
  return ValidateBy({
    name: 'isCalendarDate',
    validator: {
      validate: (value: unknown) => {
        if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
          return false;
        }
        const date = new Date(`${value}T00:00:00Z`);
        return (
          !Number.isNaN(date.getTime()) && date.toISOString().startsWith(value)
        );
      },
      defaultMessage: () => '$property must be a date, like 2026-12-01',
    },
  });
}

export const MAX_HISTORY_SEARCH = 100;

/** Query of GET /api/staff/support/conversations (SCRUM-116). */
export class HistoryQueryDto {
  @Transform(blankAsAbsent)
  @ValidateIf(given)
  @IsIn(Object.values(ConversationStatus))
  status?: ConversationStatus;

  @Transform(blankAsAbsent)
  @ValidateIf(given)
  @IsCalendarDate()
  from?: string;

  @Transform(blankAsAbsent)
  @ValidateIf(given)
  @IsCalendarDate()
  to?: string;

  @Transform(blankAsAbsent)
  @ValidateIf(given)
  @IsUUID()
  agentId?: string;

  /** Part of a customer's or guest's name or email address. */
  @Transform(blankAsAbsent)
  @ValidateIf(given)
  @IsString()
  @MaxLength(MAX_HISTORY_SEARCH)
  @NotContains('\u0000', { message: '$property must not contain null bytes' })
  q?: string;

  @Transform(({ value }: { value: unknown }) => {
    if (value === '') return undefined;
    return typeof value === 'string' && /^\d+$/.test(value)
      ? Number(value)
      : value;
  })
  @ValidateIf(given)
  @IsInt()
  @Min(1)
  @Max(100_000)
  page?: number;
}

/** Body of POST /api/support/conversations/:id/link: the `t` of the emailed link. */
export class OpenLinkDto {
  @IsString()
  @MinLength(1)
  @MaxLength(100)
  token: string;
}

/** Body of POST /api/support/stream-ticket. Agents leave it empty. */
export class StreamTicketDto {
  @ValidateIf(given)
  @Transform(({ value }: { value: unknown }) =>
    Number.isSafeInteger(value) ? String(value) : value,
  )
  @IsString()
  @Matches(/^[1-9]\d{0,18}$/, {
    message: 'conversationId must be a conversation id',
  })
  conversationId?: string | null;
}

/** Body of POST /api/support/attachments/:id/url. */
export class AttachmentUrlDto {
  @ValidateIf(given)
  @IsIn(['inline', 'attachment'])
  disposition?: 'inline' | 'attachment';
}
