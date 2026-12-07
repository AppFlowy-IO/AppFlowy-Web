import { createEditor, Element } from 'slate';
import { ReactEditor, withReact } from 'slate-react';

import { withTestingYDoc } from '@/application/slate-yjs/__tests__/withTestingYjsEditor';
import { CustomEditor } from '@/application/slate-yjs/command';
import { withYHistory } from '@/application/slate-yjs/plugins/withHistory';
import { withYjs } from '@/application/slate-yjs/plugins/withYjs';
import { slateContentInsertToYData, yDocToSlateContent } from '@/application/slate-yjs/utils/convert';
import { BlockType, CollabOrigin, LinkPreviewType, YDoc } from '@/application/types';

import { convertBookmark } from '../bookmark-actions';

jest.unmock('lodash-es/isEqual');
const fixtures: ReturnType<typeof setup>[] = [];
const url = 'https://example.com/article';
function setup(preview_type = LinkPreviewType.Bookmark) {
  const doc = withTestingYDoc('parent') as YDoc;

  slateContentInsertToYData(
    'parent',
    0,
    [
      {
        type: BlockType.LinkPreview,
        data: { url, preview_type, caption: 'Caption' },
        children: [{ type: 'text', children: [{ text: '' }] }],
      } as Element,
    ],
    doc
  );
  const editor = withYHistory(
    withReact(withYjs(createEditor(), doc, { readOnly: false, localOrigin: CollabOrigin.Local }))
  );

  editor.connect();
  editor.undoManager.stopCapturing();
  const fixture = { editor, doc, id: editor.children[0].blockId! };

  fixtures.push(fixture);
  return fixture;
}
beforeEach(() => {
  jest.spyOn(ReactEditor, 'blur').mockImplementation(() => undefined);
  jest.spyOn(ReactEditor, 'focus').mockImplementation(() => undefined);
});
afterEach(() => {
  jest.restoreAllMocks();
  fixtures.splice(0).forEach(({ editor, doc }) => {
    editor.disconnect();
    doc.destroy();
  });
});

it.each(['mention', 'url', 'text'] as const)(
  'converts a void bookmark to %s with persisted text and atomic undo/redo',
  (target) => {
    const { editor, doc, id } = setup();
    const before = yDocToSlateContent(doc)?.children;

    convertBookmark(editor, id, target);
    const after = yDocToSlateContent(doc)?.children;
    const serialized = JSON.stringify(after);

    expect(after?.[0].type).toBe(BlockType.Paragraph);
    expect(serialized).toContain(url);
    if (target === 'mention') expect(serialized).toContain('externalLink');
    if (target === 'url') expect(serialized).toContain('href');
    if (target === 'text') {
      expect(serialized).not.toContain('mention');
      expect(serialized).not.toContain('href');
    }
    editor.undo();
    expect(yDocToSlateContent(doc)?.children).toEqual(before);
    editor.redo();
    expect(yDocToSlateContent(doc)?.children).toEqual(after);
  }
);

it('keeps consecutive bookmark/embed conversions in separate undo/redo steps', () => {
  const { editor, doc, id } = setup();
  const before = yDocToSlateContent(doc)?.children;

  convertBookmark(editor, id, 'embed');
  editor.flushLocalChanges();
  const embedded = yDocToSlateContent(doc)?.children;

  expect(yDocToSlateContent(doc)?.children[0].data).toEqual({ url, caption: 'Caption', preview_type: 'embed' });
  convertBookmark(editor, id, 'bookmark');
  editor.flushLocalChanges();
  expect(yDocToSlateContent(doc)?.children[0].data).toEqual({ url, caption: 'Caption', preview_type: 'bookmark' });
  editor.undo();
  expect(yDocToSlateContent(doc)?.children).toEqual(embedded);
  editor.undo();
  expect(yDocToSlateContent(doc)?.children).toEqual(before);
  editor.redo();
  expect(yDocToSlateContent(doc)?.children).toEqual(embedded);
  editor.redo();
  expect(yDocToSlateContent(doc)?.children).toEqual(before);
});

it.each([LinkPreviewType.Bookmark, LinkPreviewType.Embed])(
  'isolates %s conversion from pending caption edits on both sides',
  (initial) => {
    const { editor, doc, id } = setup(initial);
    const before = yDocToSlateContent(doc)?.children;
    const target = initial === LinkPreviewType.Bookmark ? LinkPreviewType.Embed : LinkPreviewType.Bookmark;

    CustomEditor.setBlockData(editor, id, { caption: 'Before conversion' });
    convertBookmark(editor, id, target);
    editor.flushLocalChanges();
    const converted = yDocToSlateContent(doc)?.children;

    expect(converted?.[0].data).toEqual({ url, caption: 'Before conversion', preview_type: target });
    CustomEditor.setBlockData(editor, id, { caption: 'After conversion' });
    editor.flushLocalChanges();
    const after = yDocToSlateContent(doc)?.children;

    editor.undo();
    expect(yDocToSlateContent(doc)?.children).toEqual(converted);
    editor.undo();
    expect(yDocToSlateContent(doc)?.children[0].data).toEqual({
      url,
      caption: 'Before conversion',
      preview_type: initial,
    });
    editor.undo();
    expect(yDocToSlateContent(doc)?.children).toEqual(before);
    editor.redo();
    editor.redo();
    expect(yDocToSlateContent(doc)?.children).toEqual(converted);
    editor.redo();
    expect(yDocToSlateContent(doc)?.children).toEqual(after);
  }
);

it('preserves Flutter link identity fields throughout conversion and history', () => {
  const { editor, doc, id } = setup();

  CustomEditor.setBlockData(editor, id, { link_name: 'Original title', is_page_link: true });
  editor.flushLocalChanges();
  const before = yDocToSlateContent(doc)?.children;

  convertBookmark(editor, id, 'embed');
  editor.flushLocalChanges();
  const after = yDocToSlateContent(doc)?.children;

  expect(after?.[0].data).toEqual({ ...before?.[0].data, preview_type: 'embed' });
  editor.undo();
  expect(yDocToSlateContent(doc)?.children).toEqual(before);
  editor.redo();
  expect(yDocToSlateContent(doc)?.children).toEqual(after);
});

it('does not write when the document becomes read-only', () => {
  const { editor, doc, id } = setup();
  const before = yDocToSlateContent(doc)?.children;

  editor.readOnly = true;
  convertBookmark(editor, id, 'text');
  expect(yDocToSlateContent(doc)?.children).toEqual(before);
});
