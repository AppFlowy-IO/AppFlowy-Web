import { createEditor, Element } from 'slate';
import { ReactEditor, withReact } from 'slate-react';
import * as Y from 'yjs';

import { withTestingYDoc } from '@/application/slate-yjs/__tests__/withTestingYjsEditor';
import { CustomEditor } from '@/application/slate-yjs/command';
import { withYHistory } from '@/application/slate-yjs/plugins/withHistory';
import { withYjs } from '@/application/slate-yjs/plugins/withYjs';
import { slateContentInsertToYData, yDocToSlateContent } from '@/application/slate-yjs/utils/convert';
import { serializeVideoDocumentRequest } from '@/application/slate-yjs/utils/serialize-block-data';
import { getBlock } from '@/application/slate-yjs/utils/yjs';
import videoFixture from '../../../../../../../playwright/fixtures/bookmark/video-embed.json';
import { BlockType, CollabOrigin, LinkPreviewType, View, YDoc, YjsEditorKey } from '@/application/types';

import { updateVideoMetadata } from '../../video/video-embed-history';
import { convertBookmark, convertBookmarkToMention, embedBookmarkVideo, writableBookmark } from '../bookmark-actions';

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

it.each([
  ['https://example.com/clip.MP4?download=1', BlockType.VideoBlock],
  ['https://youtu.be/dQw4w9WgXcQ?t=10', BlockType.VideoBlock],
  ['https://www.youtube.com/watch?v=dQw4w9WgXcQ', BlockType.VideoBlock],
  ['https://vimeo.com/76979871', BlockType.LinkPreview],
  ['https://example.com/live.m3u8', BlockType.LinkPreview],
  ['https://example.com/live.mpd', BlockType.LinkPreview],
])('renders %s as Video and saves a Flutter-compatible %s', (source, type) => {
  const { editor, doc, id } = setup();
  const block = getBlock(id, editor.sharedRoot);

  CustomEditor.setBlockData(editor, id, { url: source, link_name: 'Film' });
  editor.flushLocalChanges();
  const before = yDocToSlateContent(doc)?.children;

  convertBookmark(editor, id, 'embed');
  const after = yDocToSlateContent(doc)?.children;

  expect(after?.[0]).toMatchObject({
    blockId: id,
    type: BlockType.VideoBlock,
    data: { url: source, caption: 'Caption', name: 'Film' },
  });
  expect(editor.children[0].type).toBe(BlockType.VideoBlock);
  expect(block.get(YjsEditorKey.block_type)).toBe(type);
  const data = JSON.parse(block.get(YjsEditorKey.block_data));

  expect(data.preview_type).toBe(type === BlockType.LinkPreview ? 'embed' : undefined);
  expect(data.link_name).toBe(type === BlockType.LinkPreview ? 'Film' : undefined);
  expect(data.name).toBe(type === BlockType.VideoBlock ? 'Film' : undefined);
  for (const key of ['ty', 'type']) {
    const request = [{ [key]: BlockType.VideoBlock, data: after?.[0].data }];

    expect(JSON.parse(serializeVideoDocumentRequest(request)!)).toEqual([{ [key]: type, data }]);
  }
  editor.undo();
  expect(yDocToSlateContent(doc)?.children).toEqual(before);
  editor.redo();
  expect(yDocToSlateContent(doc)?.children).toEqual(after);
});

it('reopens Flutter edits and switches shared formats when the video is replaced', () => {
  const { editor, doc, id } = setup();
  const block = getBlock(id, editor.sharedRoot);
  const fixture = videoFixture[0];
  const { url: source } = JSON.parse(fixture.data);

  CustomEditor.setBlockData(editor, id, { url: source });
  editor.flushLocalChanges();
  convertBookmark(editor, id, 'embed');
  expect(JSON.parse(block.get(YjsEditorKey.block_data))).toEqual(JSON.parse(fixture.data));
  for (const [link, type] of [
    ['https://example.com/file.mp4', BlockType.VideoBlock],
    [source, BlockType.LinkPreview],
  ]) {
    CustomEditor.setBlockData(editor, id, { url: link, caption: 'Updated' });
    editor.flushLocalChanges();
    expect(block.get(YjsEditorKey.block_type)).toBe(type);
    expect(yDocToSlateContent(doc)?.children[0]).toMatchObject({
      type: BlockType.VideoBlock,
      data: { url: link, caption: 'Updated' },
    });
  }
  block.set(YjsEditorKey.block_data, fixture.flutterEditedData);
  expect(editor.children[0]).toMatchObject({ type: BlockType.LinkPreview, data: JSON.parse(fixture.flutterEditedData) });
  expect(yDocToSlateContent(doc)?.children[0].type).toBe(BlockType.LinkPreview);
});

it('undoes delayed metadata with the conversion and keeps the next edit independent', () => {
  const { editor, id } = setup();

  CustomEditor.setBlockData(editor, id, { url: 'https://example.com/clip.mp4' });
  editor.flushLocalChanges();
  convertBookmark(editor, id, 'embed');
  updateVideoMetadata(editor, id, { width: 480, height: 270 });
  CustomEditor.setBlockData(editor, id, { caption: 'Later' });
  editor.flushLocalChanges();
  editor.undo();
  expect(editor.children[0]).toMatchObject({ type: BlockType.VideoBlock, data: { width: 480, caption: 'Caption' } });
  editor.undo();
  expect(editor.children[0]).toMatchObject({ type: BlockType.LinkPreview, data: { preview_type: 'bookmark' } });
  editor.redo();
  expect(editor.children[0]).toMatchObject({ type: BlockType.VideoBlock, data: { width: 480, height: 270 } });
});

it('preserves a named Vimeo embed in the shared link preview when its caption changes', () => {
  const { editor, id } = setup();
  const block = getBlock(id, editor.sharedRoot);
  const source = 'https://vimeo.com/76979871';
  const original = { url: source, preview_type: 'embed', link_name: 'My trip', caption: 'Old' };

  block.set(YjsEditorKey.block_data, JSON.stringify(original));
  expect(editor.children[0]).toMatchObject({ type: BlockType.VideoBlock, data: { name: 'My trip' } });
  CustomEditor.setBlockData(editor, id, { caption: 'New' });
  editor.flushLocalChanges();
  expect(block.get(YjsEditorKey.block_type)).toBe(BlockType.LinkPreview);
  const saved = JSON.parse(block.get(YjsEditorKey.block_data));

  expect(saved).toMatchObject({ ...original, caption: 'New' });
  // Flutter changes preview_type when converting the embed back to a bookmark.
  block.set(YjsEditorKey.block_data, JSON.stringify({ ...saved, preview_type: '' }));
  convertBookmark(editor, id, 'url');
  expect(editor.string([0])).toBe('My trip');
});

it.each(['https://example.com/movie.mp4', 'https://vimeo.com/76979871'])(
  'does not let another player invalidate Undo of an embed replacement with %s',
  (source) => {
    const { editor, doc, id } = setup(LinkPreviewType.Embed);
    const before = yDocToSlateContent(doc);

    embedBookmarkVideo(editor, writableBookmark(editor, id)!, source);
    const after = yDocToSlateContent(doc);
    const peerDoc = new Y.Doc() as YDoc;

    Y.applyUpdate(peerDoc, Y.encodeStateAsUpdate(doc));
    const peer = withReact(withYjs(createEditor(), peerDoc, { readOnly: false, localOrigin: CollabOrigin.Local }));

    try {
      peer.connect();
      updateVideoMetadata(peer, id, { width: 480, height: 270, name: 'Provider title' });
      Y.applyUpdate(doc, Y.encodeStateAsUpdate(peerDoc), CollabOrigin.Remote);
      editor.undo();
      expect(yDocToSlateContent(doc)).toEqual(before);
      editor.redo();
      expect(yDocToSlateContent(doc)).toEqual(after);
      expect(yDocToSlateContent(peerDoc)).toEqual(after);
    } finally {
      peer.disconnect();
      peerDoc.destroy();
    }
  }
);

it('does not migrate an existing Flutter MP4 preview just because the player loaded', () => {
  const { editor, id } = setup();
  const block = getBlock(id, editor.sharedRoot);
  const original = JSON.stringify({ url: 'https://example.com/movie.mp4', preview_type: 'embed' });

  block.set(YjsEditorKey.block_data, original);
  expect(editor.children[0].type).toBe(BlockType.VideoBlock);
  updateVideoMetadata(editor, id, { width: 480, height: 270 });
  expect(block.get(YjsEditorKey.block_type)).toBe(BlockType.LinkPreview);
  expect(block.get(YjsEditorKey.block_data)).toBe(original);
});

it('normalizes a scheme-less URL when projecting and saving an embedded video', () => {
  const { editor, id } = setup();
  const block = getBlock(id, editor.sharedRoot);
  const source = 'example.com/movie.mp4';

  CustomEditor.setBlockData(editor, id, { url: source });
  editor.flushLocalChanges();
  convertBookmark(editor, id, 'embed');
  expect(editor.children[0]).toMatchObject({ type: BlockType.VideoBlock, data: { url: 'https://' + source } });
  editor.undo();
  block.set(YjsEditorKey.block_data, JSON.stringify({ url: source, preview_type: 'embed' }));
  expect(editor.children[0]).toMatchObject({ type: BlockType.VideoBlock, data: { url: 'https://' + source } });
});

it('keeps Redo available when metadata arrives after undoing a caption edit', () => {
  const { editor, id } = setup();

  CustomEditor.setBlockData(editor, id, { url: 'https://example.com/movie.mp4' });
  editor.flushLocalChanges();
  convertBookmark(editor, id, 'embed');
  CustomEditor.setBlockData(editor, id, { caption: 'Updated' });
  editor.flushLocalChanges();
  editor.undoManager.stopCapturing();
  editor.undo();
  expect(editor.children[0]).toMatchObject({ data: { caption: 'Caption' } });
  expect(editor.undoManager.redoStack).toHaveLength(1);

  updateVideoMetadata(editor, id, { width: 480, height: 270 });
  editor.flushLocalChanges();
  editor.redo();
  expect(editor.children[0]).toMatchObject({ data: { caption: 'Updated' } });
});

it('keeps a pending caption edit undoable when metadata arrives in the same tick', () => {
  const { editor, id } = setup();

  CustomEditor.setBlockData(editor, id, { url: 'https://example.com/movie.mp4' });
  editor.flushLocalChanges();
  convertBookmark(editor, id, 'embed');
  CustomEditor.setBlockData(editor, id, { caption: 'Updated' });
  updateVideoMetadata(editor, id, { width: 480, height: 270 });
  expect(editor.children[0]).toMatchObject({ data: { caption: 'Updated', width: 480 } });
  editor.undo();
  expect(editor.children[0]).toMatchObject({ type: BlockType.VideoBlock, data: { caption: 'Caption' } });
  editor.undo();
  expect(editor.children[0].type).toBe(BlockType.LinkPreview);
});

it('undoes a redone conversion in one step when the first dimensions arrive after Redo', () => {
  const { editor, id } = setup();

  CustomEditor.setBlockData(editor, id, { url: 'https://example.com/movie.mp4' });
  editor.flushLocalChanges();
  convertBookmark(editor, id, 'embed');
  editor.undo();
  editor.redo();
  expect(editor.children[0].type).toBe(BlockType.VideoBlock);
  editor.undoManager.stopCapturing();
  updateVideoMetadata(editor, id, { width: 480, height: 270 });
  editor.flushLocalChanges();
  editor.undo();
  expect(editor.children[0].type).toBe(BlockType.LinkPreview);
});

describe('native page mentions from link cards', () => {
  const workspaceId = '00000000-0000-4000-8000-000000000001';
  const pageId = '00000000-0000-4000-8000-000000000002';
  const tabId = '00000000-0000-4000-8000-000000000003';
  const page = window.location.origin + '/app/' + workspaceId + '/' + pageId;

  it.each([LinkPreviewType.Embed, LinkPreviewType.Bookmark])('preserves the block target from a %s', async type => {
    const { editor, doc, id } = setup(type);

    CustomEditor.setBlockData(editor, id, { url: page + '?blockId=linked-block' });
    editor.flushLocalChanges();
    const before = yDocToSlateContent(doc)?.children;

    await convertBookmarkToMention(editor, id, { workspaceId });
    const after = yDocToSlateContent(doc)?.children;

    expect(after?.[0]).toMatchObject({
      type: BlockType.Paragraph,
      children: [{ children: [{ text: '@', mention: { type: 'page', page_id: pageId, block_id: 'linked-block' } }] }],
    });
    editor.undo();
    expect(yDocToSlateContent(doc)?.children).toEqual(before);
    editor.redo();
    expect(yDocToSlateContent(doc)?.children).toEqual(after);
  });

  it.each([
    page.replace(workspaceId, tabId),
    page.replace(window.location.origin, 'https://other.example'),
    page + '?v=' + tabId,
    page + '?r=' + tabId,
    page + '?unknown=1',
    page + '#details',
    page + '?blockId=one&blockId=two',
    page + '?blockId=',
    page + '?v=' + tabId + '#details',
  ])('keeps a URL mention for an unverified target %s', async source => {
    const { editor, doc, id } = setup(LinkPreviewType.Embed);

    CustomEditor.setBlockData(editor, id, { url: source, link_name: 'Custom label' });
    editor.flushLocalChanges();
    await convertBookmarkToMention(editor, id, {
      workspaceId,
      loadViewMeta: async () => ({ view_id: tabId, parent_view_id: 'unrelated' } as View),
    });
    expect(yDocToSlateContent(doc)?.children[0]).toMatchObject({
      children: [{ children: [{ mention: { type: 'externalLink', url: source, link_name: 'Custom label' } }] }],
    });
  });

  it('does not replace a newer URL after tab resolution', async () => {
    const { editor, doc, id } = setup(LinkPreviewType.Embed);

    CustomEditor.setBlockData(editor, id, { url: page + '?v=' + tabId });
    editor.flushLocalChanges();
    let release!: (view: View) => void;
    const lookup = new Promise<View>(resolve => { release = resolve; });
    const pending = convertBookmarkToMention(editor, id, { workspaceId, loadViewMeta: () => lookup });

    CustomEditor.setBlockData(editor, id, { url });
    editor.flushLocalChanges();
    const replacement = yDocToSlateContent(doc)?.children;

    release({ view_id: tabId, parent_view_id: pageId } as View);
    await pending;
    expect(yDocToSlateContent(doc)?.children).toEqual(replacement);
  });
});
