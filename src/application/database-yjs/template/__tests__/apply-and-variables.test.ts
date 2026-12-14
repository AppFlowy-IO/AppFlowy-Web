import * as Y from 'yjs';

import { getChildrenArray, getTextMap } from '@/application/slate-yjs/utils/yjs';
import { YSharedRoot } from '@/application/types';

import { captureTemplateDestination, ChangedPageError } from '../apply';
import { decodeTemplateDocumentSnapshot, encodeTemplateDocumentSnapshot } from '../document';
import { DatabaseRowTemplate } from '../types';
import { resolveTemplate, templatePage, variableMention, variablesKey, fieldsKey } from '../variables';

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

function page(bytes?: Uint8Array) {
  const doc = new Y.Doc();

  docs.push(doc);
  const archived = Array.from(Buffer.from(fixture.document_snapshot, 'base64'));

  Y.applyUpdate(doc, bytes ?? Buffer.from(decodeTemplateDocumentSnapshot(archived)!.encodedState, 'base64'));
  return doc;
}

afterEach(() => docs.splice(0).forEach((doc) => doc.destroy()));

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
  const copy = resolveTemplate(source, 'destination', actor, kind === 'live' ? doc : undefined, now);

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

test('legacy text and ordinary mentions stay literal, an explicitly dynamic mention still resolves', () => {
  const doc = page();
  const fixed = { type: 'person', person_id: 'existing', person_name: 'Alex' };

  text(doc).insert(0, '@', { mention: fixed });
  text(doc).insert(0, '@', { mention: variableMention('@me', now) });
  expect(() => resolveTemplate(template, 'target', undefined, doc, now)).toThrow('signed-in member');
  const copy = resolveTemplate(template, 'target', actor, doc, now);

  expect(copy.template.name).toBe(template.name);
  expect(copy.template.defaultCells).toEqual(template.defaultCells);
  expect(text(page(copy.documentState)).toDelta()[1]).toEqual({ insert: '@', attributes: { mention: fixed } });
});

test('a text-only Flutter archive survives creation and Apply even with a stale empty flag', () => {
  // DocumentDataPBFromTo.fromDocument with paragraphNode(text: 'Notes from Flutter').
  const bytes =
    'CgZsVFRWUTgSXgoGQmpfLVpBElQKBkJqXy1aQRIJcGFyYWdyYXBoGit7ImRlbHRhIjpbeyJpbnNlcnQiOiJOb3RlcyBmcm9tIEZsdXR0ZXIifV19IgZsVFRWUTgqCnE2blNpTURuVmQSJAoGbFRUVlE4EhoKBmxUVFZROBIEcGFnZRoCe30qBmxUVFZROBoUChIKBmxUVFZROBIICgZCal8tWkE=';
  const documentData = Array.from(Buffer.from(bytes, 'base64'));
  const resolved = resolveTemplate({ ...template, isDocumentEmpty: true, documentData }, 'target');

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
  expect(resolveTemplate(template, 'copy', actor, doc).documentState).toBeUndefined();
  text(doc).insert(0, '  ');
  expect(resolveTemplate(template, 'copy', actor, doc).documentState).toBeUndefined();
  expect(captureTemplateDestination(doc).empty).toBe(false);
  getTextMap(root(doc)).delete('text');
  block.set('data', JSON.stringify({ delta: [{ insert: { mention: { page_id: 'other' } } }] }));
  expect(resolveTemplate(template, 'copy', actor, doc).documentState).toBeDefined();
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
