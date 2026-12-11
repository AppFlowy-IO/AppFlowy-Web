import { readErrorIdentity, supportedPublicError } from '@/application/errors/error-message';

/** A retryable workspace read keeps the question in the thread and can use its original ID. */
export function isChatSourceReadFailure(error: unknown): boolean {
  const reason = supportedPublicError(readErrorIdentity(error).user_error)?.reason;

  return reason === 'CHAT_SOURCES_UNAVAILABLE' || reason === 'CHAT_WORKSPACE_SYNC_REQUIRED';
}

export interface ExtractedJsonObject {
  jsonStr: string;
  nextIndex: number;
}

export const extractNextJsonObject = (buffer: string): ExtractedJsonObject | null => {
  const startIndex = buffer.indexOf('{');

  if (startIndex === -1) return null;

  let depth = 0;
  let inString = false;
  let escaped = false;

  for (let index = startIndex; index < buffer.length; index += 1) {
    const char = buffer[index];

    if (inString) {
      if (escaped) {
        escaped = false;
        continue;
      }

      if (char === '\\') {
        escaped = true;
        continue;
      }

      if (char === '"') {
        inString = false;
      }

      continue;
    }

    if (char === '"') {
      inString = true;
      continue;
    }

    if (char === '{') {
      depth += 1;
      continue;
    }

    if (char === '}') {
      depth -= 1;

      if (depth === 0) {
        return {
          jsonStr: buffer.slice(startIndex, index + 1),
          nextIndex: index + 1,
        };
      }
    }
  }

  return null;
};

export function getAIStreamError(value: unknown): Error | undefined {
  if (!value || typeof value !== 'object') return;
  const data = value as Record<string, unknown>;

  // Flutter's CompletionStream handles both provider errors and AppResponse errors.
  // These may arrive in the body after HTTP 200, including after partial output.
  if (typeof data.code === 'number' && data.code !== 0) {
    const message = typeof data.message === 'string' && data.message.trim() ? data.message : 'AI request failed';

    return Object.assign(new Error(message), data, { message });
  }

  if (typeof data.error === 'string') return new Error(data.error || 'AI request failed');
}
