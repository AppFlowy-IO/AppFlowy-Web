import { Writer } from 'protobufjs/light';
import * as Y from 'yjs';

import { YjsEditorKey } from '@/application/types';

import { decodeTemplateDocumentSnapshot, encodeTemplateDocumentSnapshot } from '../document';

import fixture from './fixtures/row_template_interop.json';

// Cloud's Prost encoder writes only a map key for an empty Children message.
// Encoding through protobufjs would write a zero-length value instead.
function cloudMeetingSnapshot(omitMeetingOrder = false) {
  const page = Writer.create().uint32(10).string('page');
  const meta = Writer.create();

  for (const [id, type, parent, children] of [
    ['page', 'page', '', ['meeting']],
    ['meeting', 'ai_meeting', 'page', omitMeetingOrder ? [] : ['summary', 'notes']],
    ['summary', 'ai_meeting_summary', 'meeting', []],
    ['notes', 'ai_meeting_notes', 'meeting', []],
  ] as const) {
    // DocumentDataPB.blocks[id] and the corresponding MetaPB.children_map[id].
    const block = page.uint32(18).fork().uint32(10).string(id).uint32(18).fork();

    block.uint32(10).string(id).uint32(18).string(type).uint32(34).string(parent).uint32(42).string(id);
    block.ldelim().ldelim();
    meta.uint32(10).fork().uint32(10).string(id);
    if (children.length) {
      meta.uint32(18).fork();
      for (const child of children) meta.uint32(10).string(child);
      meta.ldelim();
    }

    meta.ldelim();
  }

  return Array.from(page.uint32(26).bytes(meta.finish()).finish());
}

describe('Cloud meeting snapshots', () => {
  it('materializes key-only leaf orders as empty Y.Arrays and preserves parent order', () => {
    const snapshot = decodeTemplateDocumentSnapshot(cloudMeetingSnapshot())!;
    const doc = new Y.Doc();

    try {
      Y.applyUpdate(doc, Buffer.from(snapshot.encodedState, 'base64'));
      const document = doc.getMap('data').get('document') as Y.Map<unknown>;
      const meta = document.get('meta') as Y.Map<Y.Map<Y.Array<string>>>;
      const orders = meta.get('children_map')!;

      expect(snapshot.isDocumentEmpty).toBe(false);
      expect(orders.get('page')?.toArray()).toEqual(['meeting']);
      expect(orders.get('meeting')?.toArray()).toEqual(['summary', 'notes']);
      expect(orders.get('summary')?.toArray()).toEqual([]);
      expect(orders.get('notes')?.toArray()).toEqual([]);
    } finally {
      doc.destroy();
    }
  });

  it('rejects a key-only parent order when child blocks point at it', () => {
    expect(() => decodeTemplateDocumentSnapshot(cloudMeetingSnapshot(true))).toThrow(
      'Invalid template document snapshot'
    );
  });
});

describe('Desktop document snapshots', () => {
  it('decodes real Rust protobuf bytes into a Yjs document with text, attributes, and child order', () => {
    const snapshot = decodeTemplateDocumentSnapshot(Array.from(Buffer.from(fixture.document_snapshot, 'base64')))!;
    const doc = new Y.Doc();

    Y.applyUpdate(doc, Buffer.from(snapshot.encodedState, 'base64'));
    const document = doc.getMap(YjsEditorKey.data_section).get(YjsEditorKey.document) as Y.Map<unknown>;
    const meta = document.get(YjsEditorKey.meta) as Y.Map<Y.Map<unknown>>;
    const texts = meta.get(YjsEditorKey.text_map) as Y.Map<Y.Text>;
    const children = meta.get(YjsEditorKey.children_map) as Y.Map<Y.Array<string>>;

    expect(snapshot.isDocumentEmpty).toBe(false);
    expect(document.get(YjsEditorKey.page_id)).toBe('page');
    expect(children.get('page-children')?.toArray()).toEqual(['paragraph']);
    // This Rust snapshot omits the empty child list referenced by the leaf.
    expect(children.get('paragraph-children')?.toArray()).toEqual([]);
    expect(texts.get('text')?.toDelta()).toEqual([{ insert: 'Saved snapshot 📘', attributes: { bold: true } }]);
    doc.destroy();
  });

  it('does not replace a missing parent order with an empty list', () => {
    const snapshot = decodeTemplateDocumentSnapshot(Array.from(Buffer.from(fixture.document_snapshot, 'base64')))!;
    const doc = new Y.Doc();

    try {
      Y.applyUpdate(doc, Buffer.from(snapshot.encodedState, 'base64'));
      const document = doc.getMap('data').get('document') as Y.Map<unknown>;
      const meta = document.get('meta') as Y.Map<Y.Map<unknown>>;

      meta.get('children_map')!.delete('page-children');
      const bytes = encodeTemplateDocumentSnapshot(doc);

      expect(() => decodeTemplateDocumentSnapshot(bytes)).toThrow('Invalid template document snapshot');
    } finally {
      doc.destroy();
    }
  });

  it('keeps absent legacy snapshots distinct from corrupt saved content', () => {
    expect(decodeTemplateDocumentSnapshot()).toBeUndefined();
    expect(decodeTemplateDocumentSnapshot([])).toBeUndefined();
    expect(() => decodeTemplateDocumentSnapshot([1, 2, 3])).toThrow('Invalid template document snapshot');
  });
});

test('freezes canonical legacy bodies without losing rich text or mutating the source', () => {
  const original = decodeTemplateDocumentSnapshot(Array.from(Buffer.from(fixture.document_snapshot, 'base64')))!;
  const doc = new Y.Doc();
  const restored = new Y.Doc();
  try {
    Y.applyUpdate(doc, Buffer.from(original.encodedState, 'base64'));
    const before = Y.encodeStateAsUpdate(doc);
    const snapshot = decodeTemplateDocumentSnapshot(encodeTemplateDocumentSnapshot(doc))!;
    Y.applyUpdate(restored, Buffer.from(snapshot.encodedState, 'base64'));
    expect(restored.getMap('data').toJSON()).toEqual(doc.getMap('data').toJSON());
    expect(snapshot.isDocumentEmpty).toBe(false);
    expect(Y.encodeStateAsUpdate(doc)).toEqual(before);
  } finally {
    doc.destroy();
    restored.destroy();
  }
});

test('does not freeze malformed or incomplete canonical document bodies', () => {
  const doc = new Y.Doc();
  try {
    expect(() => encodeTemplateDocumentSnapshot(doc)).toThrow('Invalid template document snapshot');
  } finally {
    doc.destroy();
  }
});
