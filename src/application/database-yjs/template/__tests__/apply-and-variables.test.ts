import * as Y from 'yjs';

import { FieldType } from '@/application/database-yjs/database.type';
import { populateNewRowCells } from '@/application/database-yjs/dispatch/new-row-cells';
import { createRelationField } from '@/application/database-yjs/fields/relation/utils';
import { initialDatabaseRow } from '@/application/database-yjs/row';
import { getBlock, getChildrenArray, getChildrenMap, getPageId, getTextMap } from '@/application/slate-yjs/utils/yjs';
import { YDatabase, YDatabaseField, YDoc, YjsDatabaseKey, YjsEditorKey, YSharedRoot } from '@/application/types';

import { captureTemplateDestination, ChangedPageError } from '../apply';
import { decodeTemplateDocumentSnapshot, encodeTemplateDocumentSnapshot, isBlankRowPage } from '../document';
import { DatabaseRowTemplate } from '../types';
import { resolveTemplate, templatePage, variableMention, variablesKey, fieldsKey } from '../variables';

import meetingPreset from './fixtures/desktop_meeting_template.json';
import fixture from './fixtures/row_template_interop.json';

jest.unmock('lodash-es/isEqual');

const now = new Date(2028, 1, 28, 16, 15, 30);
const actor = { uuid: 'fd38c8a2-2296-4c41-ac78-2d8726eba7ed', name: 'Sam' };
const template: DatabaseRowTemplate = {
  templateId: 'template',
  name: 'Plan @today with @me',
  createdAtMs: 1,
  updatedAtMs: 1,
  docViewId: 'source',
  defaultCells: { notes: { type: 'text', value: '@today+7 · @now · dev@me.com · @today2' } },
  isDocumentEmpty: false,
  embeddedDatabases: [],
};
const root = (doc: Y.Doc) => doc.getMap('data') as YSharedRoot;
const text = (doc: Y.Doc) => getTextMap(root(doc)).get('text')!;
const order = (doc: Y.Doc) => getChildrenArray('page-children', root(doc)).toArray();
const docs: Y.Doc[] = [];

function destination(documentId: string) {
  const doc = new Y.Doc();

  docs.push(doc);
  const database = doc.getMap('database') as YDatabase;

  database.set(YjsDatabaseKey.id, 'tasks');
  database.set(YjsDatabaseKey.fields, new Y.Map<YDatabaseField>());
  return { database, documentId, rowId: '37dac487-ec5b-412d-9601-7fc5d1004bdf' };
}

function setFieldType(database: YDatabase, id: string, type: FieldType) {
  const field = new Y.Map() as YDatabaseField;

  field.set(YjsDatabaseKey.type, type);
  database.get(YjsDatabaseKey.fields).set(id, field);
}

function page(bytes?: Uint8Array) {
  const doc = new Y.Doc();

  docs.push(doc);
  const archived = Array.from(Buffer.from(fixture.document_snapshot, 'base64'));

  Y.applyUpdate(doc, bytes ?? Buffer.from(decodeTemplateDocumentSnapshot(archived)!.encodedState, 'base64'));
  return doc;
}

afterEach(() => docs.splice(0).forEach((doc) => doc.destroy()));

const meetingTemplate = {
  ...template,
  docViewId: meetingPreset.docViewId,
  documentData: Array.from(Buffer.from(meetingPreset.documentSnapshot, 'base64')),
};

function meetingSource() {
  const snapshot = decodeTemplateDocumentSnapshot(meetingTemplate.documentData)!;

  return page(Buffer.from(snapshot.encodedState, 'base64'));
}

test.each(['archive', 'live'])('meeting IDs match Desktop for each destination row (%s)', (kind) => {
  const live = kind === 'live' ? meetingSource() : undefined;
  const source = live ? { ...meetingTemplate, documentData: undefined } : meetingTemplate;
  const before = live ? Y.encodeStateAsUpdate(live) : meetingTemplate.documentData.slice();
  const target = destination('target');

  setFieldType(target.database, 'started', FieldType.DateTime);
  for (const { rowId, meetingId } of meetingPreset.rows) {
    const result = resolveTemplate(source, { ...target, rowId }, actor, live, now);
    const doc = page(result.documentState);
    const shared = root(doc);
    const parent = getBlock(getPageId(shared), shared);

    expect(getChildrenArray(parent.get(YjsEditorKey.block_children), shared).toArray()).toEqual([meetingId]);
    expect(templatePage(doc).blocks.has(meetingPreset.templateMeetingId)).toBe(false);
    const meeting = getBlock(meetingId, shared);

    expect(meeting.get(YjsEditorKey.block_id)).toBe(meetingId);
    expect(JSON.parse(meeting.get(YjsEditorKey.block_data))).toEqual({
      show_notes_directly: true,
      date: now.toISOString(),
    });
    expect(result.template.defaultCells.started).toEqual({
      type: 'date_time',
      value: now.getTime() / 1000,
      includeTime: true,
    });
    const children = getChildrenArray(meeting.get(YjsEditorKey.block_children), shared).toArray();

    expect(children.map((id) => getBlock(id, shared).get(YjsEditorKey.block_type))).toEqual([
      'ai_meeting_summary',
      'ai_meeting_notes',
      'ai_meeting_transcription',
    ]);
    for (const id of children) expect(getBlock(id, shared).get(YjsEditorKey.block_parent)).toBe(meetingId);
  }

  expect(live ? Y.encodeStateAsUpdate(live) : source.documentData).toEqual(before);
});

test('appending a meeting preset twice creates independent meetings with a saved date', () => {
  const target = page();
  // REST-created row IDs can have non-standard UUID version and variant bits.
  const existing = { ...destination('target'), rowId: '996956d0-4903-4fc9-d9fd-efcb8deed00d' };
  const result = resolveTemplate(meetingTemplate, existing, actor, undefined, now);
  const source = page(result.documentState);

  captureTemplateDestination(target).commit(source, false);
  captureTemplateDestination(target).commit(source, false);
  const reopened = page(Y.encodeStateAsUpdate(target));
  const [original, first, second] = order(reopened);

  expect(original).toBe('paragraph');
  expect(first).not.toBe(second);
  for (const id of [first, second]) {
    expect(JSON.parse(getBlock(id, root(reopened)).get(YjsEditorKey.block_data)).date).toBe(now.toISOString());
  }
});

test('a dated meeting retains its identity and date when resolving a row template', () => {
  const live = meetingSource();
  const id = meetingPreset.templateMeetingId;
  const data = JSON.stringify({ date: '2024-01-02T03:04:05Z', transcript_id: 'saved' });

  getBlock(id, root(live)).set(YjsEditorKey.block_data, data);
  const result = resolveTemplate(template, destination('target'), actor, live, now);

  expect(getBlock(id, root(page(result.documentState))).get(YjsEditorKey.block_data)).toBe(data);
});

test.each(['live', 'archive'])('a %s template resolves its opt-in variables on the copy alone', (kind) => {
  const doc = page();

  templatePage(doc).page.set(
    'data',
    JSON.stringify({
      other: 123,
      [variablesKey]: true,
      [fieldsKey]: { due: '@today+7', member: '@me', started: '@now' },
    })
  );
  text(doc).insert(0, 'Plan for @today ', { italic: true });
  text(doc).insert(0, '@', { mention: JSON.stringify(variableMention('@me', now)) });
  text(doc).insert(0, '@', { mention: variableMention('@today+7', now) });
  const before = Y.encodeStateAsUpdate(doc);
  const source = kind === 'live' ? template : { ...template, documentData: encodeTemplateDocumentSnapshot(doc) };
  const target = destination('destination');

  setFieldType(target.database, 'due', FieldType.DateTime);
  setFieldType(target.database, 'started', FieldType.DateTime);
  setFieldType(target.database, 'member', FieldType.Person);
  const copy = resolveTemplate(source, target, actor, kind === 'live' ? doc : undefined, now);

  expect(copy.template.name).toEqual('Plan 2028-02-28 with Sam');
  expect(copy.template.defaultCells).toEqual({
    notes: { type: 'text', value: '2028-03-06 · 2028-02-28 16:15 · dev@me.com · @today2' },
    due: { type: 'date_time', value: new Date(2028, 2, 6).getTime() / 1000, includeTime: false },
    member: { type: 'person', value: [actor.uuid] },
    started: { type: 'date_time', value: now.getTime() / 1000, includeTime: true },
  });
  const dest = page(copy.documentState);

  expect(templatePage(dest).data).toEqual({ other: 123 });
  expect(text(dest).toDelta()).toEqual([
    { insert: '@', attributes: { mention: { type: 'date', date: '2028-03-06T00:00:00', include_time: false } } },
    {
      insert: '@',
      attributes: { mention: { type: 'person', person_id: actor.uuid, person_name: 'Sam', page_id: 'destination' } },
    },
    { insert: 'Plan for 2028-02-28 ', attributes: { italic: true } },
    { insert: 'Saved snapshot 📘', attributes: { bold: true } },
  ]);
  expect(Y.encodeStateAsUpdate(doc)).toEqual(before);
  expect(source.name).toContain('@today');
});

test('an obsolete marker cannot overwrite a new fixed value or require the creator for a removed field', () => {
  const target = destination('destination');
  const doc = page();

  templatePage(doc).page.set('data', JSON.stringify({ [fieldsKey]: { due: '@now', member: '@me', removed: '@me' } }));
  setFieldType(target.database, 'due', FieldType.RichText);
  setFieldType(target.database, 'member', FieldType.DateTime);
  const source: DatabaseRowTemplate = {
    ...template,
    documentData: encodeTemplateDocumentSnapshot(doc),
    defaultCells: {
      due: { type: 'text', value: 'This week' },
      member: { type: 'date_time', value: 1750000000 },
    },
  };

  expect(resolveTemplate(source, target).template.defaultCells).toEqual(source.defaultCells);
});

test.each(['live', 'archive'])('This page uses each destination row ID and preserves fixed choices (%s)', (kind) => {
  const doc = page();
  const target = destination('different-document-id');
  const fields = target.database.get(YjsDatabaseKey.fields);

  fields.set('related', createRelationField('related', { database_id: 'tasks' }));
  fields.set('fixed', createRelationField('fixed', { database_id: 'tasks' }));
  fields.set('retargeted', createRelationField('retargeted', { database_id: 'other' }));
  templatePage(doc).page.set(
    'data',
    JSON.stringify({
      [fieldsKey]: { related: '@this_page', retargeted: '@this_page', deleted: '@this_page' },
    })
  );
  const fixed = { type: 'relation' as const, value: ['7649c998-a57e-46e1-8820-3180a0956a73'] };
  const source = {
    ...template,
    name: 'Literal @this_page',
    defaultCells: { related: fixed, fixed, retargeted: fixed },
    documentData: kind === 'archive' ? encodeTemplateDocumentSnapshot(doc) : undefined,
  };
  const before = Y.encodeStateAsUpdate(doc);

  for (const rowId of [target.rowId, '722cdb8b-898a-493e-aebe-43ac3e917337']) {
    const copy = resolveTemplate(source, { ...target, rowId }, actor, kind === 'live' ? doc : undefined);

    expect(copy.template.defaultCells).toEqual({
      related: { type: 'relation', value: [rowId] },
      fixed,
      retargeted: fixed,
    });
    expect(copy.template.name).toBe('Literal @this_page');
    expect(templatePage(page(copy.documentState)).data).not.toHaveProperty(fieldsKey);
  }
  expect(source.defaultCells.related).toEqual(fixed);
  expect(Y.encodeStateAsUpdate(doc)).toEqual(before);
});

test.each(['', '8942543f-9158-413a-bed2-a20454ddefab'])(
  'an explicit relation value "%s" overrides This page for the cell and reciprocal links',
  (explicit) => {
    const target = destination('different-document-id');
    const source = page();

    target.database.get(YjsDatabaseKey.fields).set('related', createRelationField('related', { database_id: 'tasks' }));
    templatePage(source).page.set('data', JSON.stringify({ [fieldsKey]: { related: '@this_page' } }));
    const resolved = resolveTemplate(template, target, undefined, source);
    const doc = new Y.Doc() as YDoc;

    docs.push(doc);
    initialDatabaseRow(target.rowId, 'tasks', doc);
    const row = root(doc).get(YjsEditorKey.database_row);
    const { relationPrefills } = populateNewRowCells({
      row,
      database: target.database,
      template: resolved.template,
      cellsData: { related: explicit },
    });
    const data = row.get(YjsDatabaseKey.cells).get('related')?.get(YjsDatabaseKey.data) as Y.Array<string>;

    expect(data.toArray()).toEqual(explicit ? [explicit] : []);
    expect(relationPrefills.get('related')).toEqual(explicit ? [explicit] : undefined);
  }
);

test('legacy text and ordinary mentions stay literal, an explicitly dynamic mention still resolves', () => {
  const doc = page();
  const fixed = { type: 'person', person_id: 'existing', person_name: 'Alex' };

  text(doc).insert(0, '@', { mention: fixed });
  text(doc).insert(0, '@', { mention: variableMention('@me', now) });
  expect(() => resolveTemplate(template, destination('target'), undefined, doc, now)).toThrow('signed-in member');
  const copy = resolveTemplate(template, destination('target'), actor, doc, now);

  expect(copy.template.name).toBe(template.name);
  expect(copy.template.defaultCells).toEqual(template.defaultCells);
  expect(text(page(copy.documentState)).toDelta()[1]).toEqual({ insert: '@', attributes: { mention: fixed } });
});

test('a Flutter template can use This page with an empty body and no text variables', () => {
  // TemplateVariables.write with properties: {'related': '@this_page'}, encoded with DocumentDataPB.writeToBuffer().
  const bytes =
    'CgZpVGlRa0ISPwoGMmtUb3ZkEjUKBjJrVG92ZBIJcGFyYWdyYXBoGgx7ImRlbHRhIjpbXX0iBmlUaVFrQioKWHI3cTBudC1LUxJXCgZpVGlRa0ISTQoGaVRpUWtCEgRwYWdlGjV7ImFwcGZsb3d5X3RlbXBsYXRlX2ZpZWxkcyI6eyJyZWxhdGVkIjoiQHRoaXNfcGFnZSJ9fSoGaVRpUWtCGhQKEgoGaVRpUWtCEggKBjJrVG92ZA==';
  const documentData = Array.from(Buffer.from(bytes, 'base64'));
  const target = destination('different-document-id');

  target.database.get(YjsDatabaseKey.fields).set('related', createRelationField('related', { database_id: 'tasks' }));
  const copy = resolveTemplate({ ...template, defaultCells: {}, isDocumentEmpty: true, documentData }, target);

  expect(copy.template.defaultCells).toEqual({ related: { type: 'relation', value: [target.rowId] } });
  expect(copy.documentState).toBeUndefined();
  expect(copy.template.name).toBe(template.name);
});

test('a text-only Flutter archive survives creation and Apply even with a stale empty flag', () => {
  // DocumentDataPBFromTo.fromDocument with paragraphNode(text: 'Notes from Flutter').
  const bytes =
    'CgZsVFRWUTgSXgoGQmpfLVpBElQKBkJqXy1aQRIJcGFyYWdyYXBoGit7ImRlbHRhIjpbeyJpbnNlcnQiOiJOb3RlcyBmcm9tIEZsdXR0ZXIifV19IgZsVFRWUTgqCnE2blNpTURuVmQSJAoGbFRUVlE4EhoKBmxUVFZROBIEcGFnZRoCe30qBmxUVFZROBoUChIKBmxUVFZROBIICgZCal8tWkE=';
  const documentData = Array.from(Buffer.from(bytes, 'base64'));
  const resolved = resolveTemplate({ ...template, isDocumentEmpty: true, documentData }, destination('target'));

  expect(resolved.template.isDocumentEmpty).toBe(false);
  expect(resolved.documentState).toBeDefined();
  const source = page(resolved.documentState);
  const target = page();

  expect(captureTemplateDestination(source).empty).toBe(false);
  captureTemplateDestination(target).commit(source, false);
  const added = templatePage(target).blocks.get(order(target)[1])!;

  expect(JSON.parse(String(added.get('data'))).delta).toEqual([{ insert: 'Notes from Flutter' }]);
  expect(decodeTemplateDocumentSnapshot(encodeTemplateDocumentSnapshot(source))?.isDocumentEmpty).toBe(false);
});

test('a cleared external text overrides stale inline content and Apply protects whitespace on the target', () => {
  const doc = page();
  const block = templatePage(doc).blocks.get('paragraph')!;

  block.set('data', JSON.stringify({ delta: [{ insert: 'stale' }] }));
  text(doc).delete(0, text(doc).length);
  expect(resolveTemplate(template, destination('copy'), actor, doc).documentState).toBeUndefined();
  text(doc).insert(0, '  ');
  expect(resolveTemplate(template, destination('copy'), actor, doc).documentState).toBeUndefined();
  expect(captureTemplateDestination(doc).empty).toBe(false);
  getTextMap(root(doc)).delete('text');
  block.set('data', JSON.stringify({ delta: [{ insert: { mention: { page_id: 'other' } } }] }));
  expect(resolveTemplate(template, destination('copy'), actor, doc).documentState).toBeDefined();
});

test('append creates standalone rich text blocks and replace leaves the page identity intact', () => {
  const target = page();
  const source = page();

  captureTemplateDestination(target).commit(source, false);
  const [original, added] = order(target);

  expect(original).toBe('paragraph');
  expect(added).not.toBe(original);
  expect(getTextMap(root(target)).get(added)?.toDelta()).toEqual(text(source).toDelta());
  captureTemplateDestination(target).commit(source, true);
  expect(order(target)).toHaveLength(1);
  expect(order(target)).not.toContain(added);
  expect(order(target)).not.toContain(original);
  expect(templatePage(target).page.get('id')).toBe('page');
  expect(order(source)).toEqual(['paragraph']);
});

test('a concurrent deletion prevents replacement even when the state vector did not change', () => {
  const doc = page();
  const picker = captureTemplateDestination(doc);
  const vector = Y.encodeStateVector(doc);

  text(doc).delete(0, 1);
  expect(Y.encodeStateVector(doc)).toEqual(vector);
  expect(() => picker.commit(page(), true)).toThrow(ChangedPageError);
  expect(text(doc).toString()).toBe('aved snapshot 📘');
});

test('an empty target loses only its placeholder, and a corrupt source leaves every target block intact', () => {
  const target = page();
  const source = page();

  text(target).delete(0, text(target).length);
  const picker = captureTemplateDestination(target);

  expect(picker.empty).toBe(true);
  picker.commit(source, false);
  expect(order(target)).toHaveLength(1);
  expect(order(target)).not.toContain('paragraph');
  const before = Y.encodeStateAsUpdate(target);

  getChildrenArray('page-children', root(source)).push(['missing']);
  expect(() => captureTemplateDestination(target).commit(source, true)).toThrow();
  expect(Y.encodeStateAsUpdate(target)).toEqual(before);
});

test('keep two blank paragraphs without Replace', () => {
  const target = page();
  text(target).delete(0, text(target).length);
  const blocks = templatePage(target).blocks;
  const paragraph = blocks.get('paragraph')!.clone();
  paragraph.set('id', 'another');
  paragraph.set('children', 'another');
  paragraph.set('external_id', 'another');
  blocks.set('another', paragraph);
  getChildrenMap(root(target)).set('another', new Y.Array<string>());
  getTextMap(root(target)).set('another', new Y.Text());
  getChildrenArray('page-children', root(target)).push(['another']);
  expect(isBlankRowPage(target)).toBe(false);
  expect(order(target)).toEqual(['paragraph', 'another']);
  const picker = captureTemplateDestination(target);
  picker.commit(page(), false);
  expect(order(target)).toHaveLength(3);
  expect(order(target)).toContain('paragraph');
  expect(order(target)).toContain('another');
});
