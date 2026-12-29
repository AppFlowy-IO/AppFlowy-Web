import {
  encodeRichTextCellValue,
  plainTextToRichText,
  readRichTextValue,
  RichTextDelta,
  richTextToPlainText,
  sanitizeMention,
} from '@/application/database-yjs/fields/text/rich-text';
import { Mention, MentionType } from '@/application/types';

// A folder title travels further than its database, including breadcrumbs and
// shared outlines. Resolve people and pages in the reader's own permissions.
// Never copy a search result, cached title, or email into that projection.
function titleMention(value: unknown): Mention | undefined {
  const m = sanitizeMention(value);

  if (!m) return;
  if (m.type === MentionType.Person && m.person_id) return { type: m.type, person_id: m.person_id };
  if (m.type === MentionType.PageRef && m.page_id && !m.row_id && !m.database_row_id) {
    return { type: m.type, page_id: m.page_id, block_id: m.block_id };
  }

  if (m.type === MentionType.Date && m.date && Number.isFinite(Date.parse(m.date))) {
    return {
      type: m.type,
      date: m.date,
      include_time: m.include_time,
      reminder_id: m.reminder_id,
      reminder_option: m.reminder_option,
    };
  }
}

function titleDelta(delta: RichTextDelta): RichTextDelta {
  return delta.map(({ insert, attributes }) => {
    const mention = titleMention(attributes?.mention);

    return mention ? { insert, attributes: { mention } } : { insert };
  });
}

export function readDatabaseTitle(name: string, raw?: string) {
  const { state, delta } = readRichTextValue(raw, name);

  return {
    newer: state === 'newer',
    delta: state === 'rich' && delta ? titleDelta(delta) : plainTextToRichText(name),
  };
}

export function encodeDatabaseTitle(value: RichTextDelta, labels: { page: string; person: string }) {
  const delta = titleDelta(value);
  const name = delta
    .map((op) => {
      const mention = op.attributes?.mention as Mention | undefined;

      if (mention?.type === MentionType.Person) return `@${labels.person}`;
      if (mention?.type === MentionType.PageRef) return `@${labels.page}`;
      return richTextToPlainText([op]);
    })
    .join('');

  return { name, richText: encodeRichTextCellValue(name, delta) };
}
