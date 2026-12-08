import type { ChatSourcePreview, Suggestions } from '@/components/chat/types';
import { normalizeAppRouteId } from '@/utils/url';

/** Capability requested on the two optional interaction endpoints. Answer streams remain text. */
export const interactionParams = { interaction_version: 1 };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function hasText(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

/** Absent presentation uses the endpoint's original contract. Unknown layouts stay readable. */
function readPresentation(
  message: unknown,
  kind: 'select_sources' | 'quick_replies',
  validOptions: boolean,
  legacyText: string[]
): string | undefined {
  if (message === undefined) return undefined;
  if (isRecord(message) && hasText(message.content)) {
    const interaction = message.interaction;

    if (validOptions && isRecord(interaction) && interaction.version === 1 && interaction.kind === kind) {
      return undefined;
    }

    return message.content;
  }

  return legacyText.join('\n');
}

export function readSourcePreview(data: { references?: unknown; message?: unknown }): ChatSourcePreview {
  const options: unknown[] = Array.isArray(data.references) ? data.references : [];
  const references = options.flatMap((ref) => {
    if (!isRecord(ref) || !hasText(ref.title) || typeof ref.view_id !== 'string') return [];
    const viewId = normalizeAppRouteId(ref.view_id);

    return viewId ? [{ view_id: viewId, title: ref.title }] : [];
  });
  const fallbackText = readPresentation(
    data.message, 'select_sources', references.length > 0 && references.length === options.length,
    references.map(({ title }) => title)
  );

  return fallbackText === undefined ? { references } : { references: [], fallbackText };
}

export function readRelatedQuestions(data: { message_id: number | string; items?: unknown; message?: unknown }): Suggestions {
  const options: unknown[] = Array.isArray(data.items) ? data.items : [];
  const items = options.flatMap((option) => {
    const content = isRecord(option) ? option.content : option;

    return hasText(content) ? [{ content }] : [];
  });
  const fallbackText = readPresentation(
    data.message, 'quick_replies', items.length > 0 && items.length === options.length,
    items.map(({ content }) => content)
  );
  const message_id = String(data.message_id);

  return fallbackText === undefined ? { message_id, items } : { message_id, items: [], fallbackText };
}
