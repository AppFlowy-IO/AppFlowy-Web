import type { ErrorSource } from '@/application/errors/error-message';
import { type APIError, handleAPIError } from '@/application/services/js-services/http/core';
import {
  CHAT_MENTION_REJECTION_REASONS,
  type ChatMentionRejection,
  type ChatMentionRejectionReason,
} from '@/components/chat/types/mention';

const MENTION_REJECTION_STATUS = 400;

/**
 * The server refused a question for pages or people it mentions, and stored nothing.
 * `rejections` names them. The other fields are the identity of the failed request, in the form
 * every request error has, so that shared error handling reads this error as it read that one.
 */
export class ChatMentionRejectedError extends Error implements APIError {
  readonly code: number;
  readonly httpStatus?: number;
  readonly sourceDomain?: ErrorSource;
  readonly diagnosticMessage?: string;
  readonly user_error?: unknown;
  readonly requestId?: string;

  constructor(identity: APIError, readonly rejections: readonly ChatMentionRejection[]) {
    super(identity.message);
    this.name = 'ChatMentionRejectedError';
    this.code = identity.code;
    this.httpStatus = identity.httpStatus;
    this.sourceDomain = identity.sourceDomain;
    this.diagnosticMessage = identity.diagnosticMessage;
    this.user_error = identity.user_error;
    this.requestId = identity.requestId;
  }
}

function record(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function isRejectionReason(value: unknown): value is ChatMentionRejectionReason {
  return CHAT_MENTION_REJECTION_REASONS.some((reason) => reason === value);
}

/**
 * The refusals this client can act on, by position in the list that was sent. An entry for a
 * mention that was not sent, or with a reason from a newer server, is left out.
 */
function readRejections(value: unknown, mentionCount: number): ChatMentionRejection[] {
  if (!Array.isArray(value)) return [];
  const rejections = new Map<number, ChatMentionRejection>();

  for (const item of value) {
    const entry = record(item);
    const index = entry?.index;
    const reason = entry?.reason;

    if (typeof index !== 'number' || !Number.isInteger(index) || index < 0 || index >= mentionCount) continue;
    if (isRejectionReason(reason) && !rejections.has(index)) rejections.set(index, { index, reason });
  }

  return Array.from(rejections.values()).sort((a, b) => a.index - b.index);
}

/**
 * Reads the failure of a question that was sent with `mentionCount` mentions. The server answers
 * HTTP 400 with `mention_errors` when it refuses some of them. Any other failure, and a refusal
 * that names no mention this client knows, gives `undefined`: the caller keeps the error it has.
 */
export function readChatMentionRejection(error: unknown, mentionCount: number): ChatMentionRejectedError | undefined {
  const response = record(record(error)?.response);

  if (response?.status !== MENTION_REJECTION_STATUS) return undefined;
  const rejections = readRejections(record(response.data)?.mention_errors, mentionCount);

  return rejections.length > 0 ? new ChatMentionRejectedError(handleAPIError(error), rejections) : undefined;
}
