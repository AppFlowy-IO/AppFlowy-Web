import dayjs from 'dayjs';
import { fromBase64 } from 'lib0/buffer';
import { v5 as uuidv5 } from 'uuid';
import * as Y from 'yjs';

import { FieldType } from '@/application/database-yjs/database.type';
import { parseRelationTypeOption } from '@/application/database-yjs/fields/relation/parse';
import { rowIdBytes } from '@/application/database-yjs/row-id';
import { BlockType, Mention, MentionType, User, YDatabase, YjsDatabaseKey, YjsEditorKey } from '@/application/types';

import { decodeTemplateDocumentSnapshot, readTemplateDocumentEmptiness } from './document';

import type { DatabaseRowTemplate } from './types';

export const variablesKey = 'appflowy_template_variables';
export const fieldsKey = 'appflowy_template_fields';
export const tokens = ['@today', '@today+7', '@now', '@me'] as const;
export type TemplateToken = (typeof tokens)[number];
// This page is a property choice only. It is never a text or mention token.
export type TemplatePropertyToken = TemplateToken | '@this_page';
export type TemplateActor = Pick<User, 'uuid' | 'name'>;
type Data = Record<string, unknown>;
type Insert = { insert: string; attributes?: Data };

export function templatePage(doc: Y.Doc) {
  const body = doc.getMap(YjsEditorKey.data_section).get(YjsEditorKey.document) as Y.Map<unknown>;
  const blocks = body.get(YjsEditorKey.blocks) as Y.Map<Y.Map<unknown>>;
  const page = blocks.get(String(body.get(YjsEditorKey.page_id)));

  if (!page) throw new Error('Missing template page');
  const data: Data = JSON.parse(String(page.get(YjsEditorKey.block_data) || '{}'));

  return { body, blocks, page, data };
}

function isToken(value: unknown): value is TemplateToken {
  return tokens.some((token) => token === value);
}

export function variableFields(data: Data): Record<string, TemplatePropertyToken> {
  const fields = data[fieldsKey];

  if (!fields || typeof fields !== 'object' || Array.isArray(fields)) return {};
  return Object.fromEntries(Object.entries(fields).filter(([, token]) => isToken(token) || token === '@this_page'));
}

export function templatePropertyType(token: TemplatePropertyToken) {
  if (token === '@this_page') return FieldType.Relation;
  return token === '@me' ? FieldType.Person : FieldType.DateTime;
}

export function variableMention(token: TemplateToken, now = new Date()): Mention & { template_when: TemplateToken } {
  return token === '@me'
    ? { type: MentionType.Person, template_when: token, person_name: token, person_id: '' }
    : {
        type: MentionType.Date,
        template_when: token,
        date: dayjs(now).format('YYYY-MM-DDTHH:mm:ss'),
        include_time: token === '@now',
      };
}

// Match Desktop's meeting_database.rs. A missing date marks a blank preset.
// Desktop keys recording sessions by block ID, so each row needs its own ID.
function initializeBlankMeetings(blocks: Y.Map<Y.Map<unknown>>, meta: Y.Map<unknown>, rowId: string, now: Date) {
  const replacements = new Map<string, string>();

  blocks.forEach((block, id) => {
    if (block.get(YjsEditorKey.block_type) !== BlockType.AIMeetingBlock) return;
    const data = JSON.parse(String(block.get(YjsEditorKey.block_data) || '{}')) as Data;

    if ('date' in data) return;
    const namespace = rowIdBytes(rowId);

    if (!namespace) throw new Error('Invalid template row identity');
    const next = uuidv5(id, namespace);

    if (blocks.has(next)) throw new Error('Block identity already exists');
    replacements.set(id, next);
    block.set(YjsEditorKey.block_data, JSON.stringify({ ...data, date: now.toISOString() }));
  });

  if (!replacements.size) return;
  for (const [id, next] of replacements) {
    const copy = blocks.get(id)!.clone() as Y.Map<unknown>;

    copy.set(YjsEditorKey.block_id, next);
    blocks.set(next, copy);
    blocks.delete(id);
  }

  // The children-map keys are independent of the block IDs stored in each list.
  blocks.forEach((block) => {
    const parent = replacements.get(block.get(YjsEditorKey.block_parent) as string);

    if (parent) block.set(YjsEditorKey.block_parent, parent);
  });
  const children = meta.get(YjsEditorKey.children_map) as Y.Map<Y.Array<string>>;

  children.forEach((order) => {
    order.toArray().forEach((id, index) => {
      const next = replacements.get(id);

      if (next) {
        order.delete(index, 1);
        order.insert(index, [next]);
      }
    });
  });
}

// Work on a detached copy. A live Web source and a frozen Desktop archive
// share the same page markers and must remain reusable after each creation.
export function resolveTemplate(
  source: DatabaseRowTemplate,
  destination: { documentId: string; rowId: string; database: YDatabase },
  actor?: TemplateActor,
  live?: Y.Doc,
  now = new Date()
): { template: DatabaseRowTemplate; documentState?: Uint8Array } {
  const snapshot = decodeTemplateDocumentSnapshot(source.documentData);
  const bytes = snapshot ? fromBase64(snapshot.encodedState) : live ? Y.encodeStateAsUpdate(live) : undefined;

  if (!bytes) return { template: source };
  const doc = new Y.Doc();

  try {
    Y.applyUpdate(doc, bytes);
    const empty = readTemplateDocumentEmptiness(doc);

    if (empty === undefined) {
      // Legacy sources can be opaque to the reader. The creation graph still
      // validates the original state before any rows are published.
      return { template: source, documentState: bytes };
    }

    const template = { ...source, isDocumentEmpty: empty, defaultCells: { ...source.defaultCells } };
    const { body, blocks, page, data } = templatePage(doc);
    const enabled = data[variablesKey] === true;
    const fields = variableFields(data);
    const time = dayjs(now);
    const instant = (token: string) =>
      token === '@now' ? time : time.add(token === '@today+7' ? 7 : 0, 'day').startOf('day');
    const creator = () => {
      if (!actor?.uuid) throw new Error('A signed-in member is required for this template');
      return actor;
    };

    const expand = (text: string) =>
      enabled
        ? text.replace(/(?<![\p{L}\p{N}_])@(today\+7|today|now|me)(?![\p{L}\p{N}_])/gu, (token) =>
            token === '@me'
              ? creator().name || token
              : instant(token).format(token === '@now' ? 'YYYY-MM-DD HH:mm' : 'YYYY-MM-DD')
          )
        : text;

    template.name = expand(template.name);
    for (const [id, cell] of Object.entries(template.defaultCells)) {
      if (cell.type === 'text') template.defaultCells[id] = { type: 'text', value: expand(cell.value) };
    }

    for (const [id, token] of Object.entries(fields)) {
      // A conversion can leave an old marker alongside a new fixed value.
      const field = destination.database.get(YjsDatabaseKey.fields)?.get(id);

      if (!field || Number(field.get(YjsDatabaseKey.type)) !== templatePropertyType(token)) continue;
      if (token === '@this_page') {
        const databaseId = destination.database.get(YjsDatabaseKey.id);

        if (databaseId && parseRelationTypeOption(field).database_id === databaseId) {
          template.defaultCells[id] = { type: 'relation', value: [destination.rowId] };
        }

        continue;
      }

      template.defaultCells[id] =
        token === '@me'
          ? { type: 'person', value: [creator().uuid] }
          : { type: 'date_time', value: instant(token).unix(), includeTime: token === '@now' };
    }

    const resolveOp = (op: Insert): Insert => {
      const mention = op.attributes?.mention;

      if (!mention) {
        if (typeof op.insert !== 'string') return op;
        const insert = expand(op.insert);

        return insert === op.insert ? op : { ...op, insert };
      }

      let parsed: unknown = mention;

      if (typeof mention === 'string' && mention.includes('template_when')) {
        try {
          parsed = JSON.parse(mention);
        } catch {
          return op;
        }
      }

      if (!parsed || typeof parsed !== 'object') return op;
      const { template_when: token, ...fixed } = parsed as Data;

      if (!isToken(token)) return op;
      if (token === '@me' && fixed.type === 'person') {
        Object.assign(fixed, {
          person_id: creator().uuid,
          person_name: creator().name,
          page_id: destination.documentId,
        });
      } else if (token !== '@me' && fixed.type === 'date') {
        Object.assign(fixed, { date: instant(token).format('YYYY-MM-DDTHH:mm:ss'), include_time: token === '@now' });
      } else return op;
      return { ...op, attributes: { ...op.attributes, mention: fixed } };
    };

    doc.transact(() => {
      if (variablesKey in data || fieldsKey in data) {
        delete data[variablesKey];
        delete data[fieldsKey];
        page.set(YjsEditorKey.block_data, JSON.stringify(data));
      }

      const meta = body.get(YjsEditorKey.meta) as Y.Map<unknown>;

      initializeBlankMeetings(blocks, meta, destination.rowId, now);
      for (const block of blocks.values()) {
        const raw = block.get(YjsEditorKey.block_data);

        if (typeof raw !== 'string' || !raw.includes('"delta"')) continue;
        const content = JSON.parse(raw) as Data;

        if (!Array.isArray(content.delta)) continue;
        const delta = content.delta.map(resolveOp);

        block.set(YjsEditorKey.block_data, JSON.stringify({ ...content, delta }));
      }

      const texts = meta.get(YjsEditorKey.text_map) as Y.Map<Y.Text>;

      texts.forEach((text) => {
        const ops = text.toDelta() as Insert[];
        const updated = ops.map(resolveOp);

        if (updated.some((op, i) => op !== ops[i])) {
          text.delete(0, text.length);
          text.applyDelta(updated);
        }
      });
    });
    return { template, documentState: empty ? undefined : Y.encodeStateAsUpdate(doc) };
  } finally {
    doc.destroy();
  }
}
