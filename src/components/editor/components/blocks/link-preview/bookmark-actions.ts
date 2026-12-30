import { ReactEditor } from 'slate-react';

import { YjsEditor } from '@/application/slate-yjs';
import { CustomEditor } from '@/application/slate-yjs/command';
import { YHistoryEditor } from '@/application/slate-yjs/plugins/withHistory';
import { findSlateEntryByBlockId } from '@/application/slate-yjs/utils/editor';
import { writeVideoBlock } from '@/application/slate-yjs/utils/serialize-block-data';
import {
  createBlock,
  deleteBlock,
  executeOperations,
  getBlock,
  getChildrenArray,
  getText,
  updateBlockParent,
} from '@/application/slate-yjs/utils/yjs';
import { AlignType, BlockType, LinkPreviewType, Mention, MentionType, VideoType, YjsEditorKey } from '@/application/types';
import { PageMentionContext, resolvePageLinkMention } from '@/components/editor/components/panels/paste-as-panel/pageLinkMention';
import { LinkPreviewNode } from '@/components/editor/editor.type';
import { processUrl } from '@/utils/url';
import { parseVideoLink, videoTypeData } from '@/utils/video-url';

import { captureMentionFocus, preserveLinkSelection } from './mention-focus';

export const BOOKMARK_ACTION_EVENT = 'appflowy:bookmark-action';
export type BookmarkAction = 'reload' | 'caption' | 'ask' | 'fullscreen';

export function bookmarkUrl(value: string): string | undefined {
  const url = processUrl(value.trim());

  if (!url) return;
  try {
    const parsed = new URL(url);

    if (['http:', 'https:'].includes(parsed.protocol) && !parsed.username && !parsed.password) return parsed.href;
  } catch {
    /* Invalid drafts stay editable. */
  }
}

export function writableBookmark(editor: YjsEditor, blockId: string) {
  const node = findSlateEntryByBlockId(editor, blockId)?.[0];

  return node?.type === BlockType.LinkPreview && !editor.readOnly && !editor.isElementReadOnly(node)
    ? (node as LinkPreviewNode)
    : undefined;
}

export function bookmarkAction(editor: YjsEditor, blockId: string, action: BookmarkAction) {
  const node = findSlateEntryByBlockId(editor, blockId)?.[0];

  if (node)
    ReactEditor.toDOMNode(editor, node).dispatchEvent(new CustomEvent(BOOKMARK_ACTION_EVENT, { detail: action }));
}

/** Change both the block kind and source in one undoable transaction.
 * Preserve its ID, child relationships, alignment and caption. */
export function embedBookmarkVideo(editor: YjsEditor, node: LinkPreviewNode, url: string) {
  const link = parseVideoLink(url);

  if (!link?.isVideo) return false;
  const { caption, align, link_name } = node.data;
  const name = url === node.data.url ? link_name : undefined;

  executeOperations(
    editor.sharedRoot,
    [
      () => {
        const block = getBlock(node.blockId, editor.sharedRoot);

        writeVideoBlock(block, {
          url: link.url,
          ...videoTypeData(VideoType.External),
          align: align ?? AlignType.Center,
          caption,
          name,
        });
      },
    ],
    'embedBookmarkVideo'
  );
  return true;
}

export async function convertBookmarkToMention(editor: YjsEditor, blockId: string, context: PageMentionContext) {
  const source = writableBookmark(editor, blockId);

  if (!source?.data.url) return;
  const shouldFocus = captureMentionFocus(editor);
  const mention = await resolvePageLinkMention(source.data.url, context);

  // Row and tab metadata may arrive after a replacement, Undo or document switch.
  if (!YjsEditor.connected(editor) || writableBookmark(editor, blockId) !== source) return;
  convertBookmark(editor, blockId, 'mention', { mention, focus: shouldFocus() });
}

/** Flutter's Convert to and Remove link are separate from Turn into Page. */
export function convertBookmark(
  editor: YjsEditor,
  blockId: string,
  target: 'embed' | 'bookmark' | 'mention' | 'url' | 'text',
  { mention, focus = true }: { mention?: Mention | null; focus?: boolean } = {}
) {
  const node = writableBookmark(editor, blockId);

  if (!node?.data.url) return;
  // Portaled menu buttons can take DOM focus while Slate still considers the
  // editor focused. Clear that stale state so focus() restores keyboard history.
  if (focus) ReactEditor.blur(editor);
  editor.flushLocalChanges();
  if (YHistoryEditor.isYHistoryEditor(editor)) editor.undoManager.stopCapturing();
  if (target === 'embed' || target === 'bookmark') {
    if (target !== 'embed' || !embedBookmarkVideo(editor, node, node.data.url)) {
      CustomEditor.setBlockData(editor, blockId, { preview_type: target as LinkPreviewType });
    }

    const entry = findSlateEntryByBlockId(editor, blockId);

    if (entry) editor.select(editor.start(entry[1]));
    editor.flushLocalChanges();
    if (YHistoryEditor.isYHistoryEditor(editor)) editor.undoManager.stopCapturing();
    ReactEditor.focus(editor);
    return;
  }

  let id: string | undefined;
  const { url, link_name, is_page_link } = node.data;
  const attributes =
    target === 'mention'
      ? {
          mention: mention ?? {
            type: MentionType.externalLink,
            url,
            ...(link_name && { link_name }),
            ...(is_page_link && { is_page_link }),
          },
        }
      : target === 'url'
      ? { href: url, ...(link_name && { link_name }), ...(is_page_link && { is_page_link }) }
      : undefined;

  // Both the block swap and its text belong to one Yjs transaction. Mixing a
  // direct block command with Slate text insertion can target the old text map.
  const replace = () => executeOperations(
    editor.sharedRoot,
    [
      () => {
        const source = getBlock(blockId, editor.sharedRoot);
        const parent = getBlock(source.get(YjsEditorKey.block_parent), editor.sharedRoot);
        const siblings = getChildrenArray(parent.get(YjsEditorKey.block_children), editor.sharedRoot);
        const paragraph = createBlock(editor.sharedRoot, { ty: BlockType.Paragraph, data: {} });

        id = paragraph.get(YjsEditorKey.block_id);
        updateBlockParent(editor.sharedRoot, paragraph, parent, siblings.toArray().indexOf(blockId));
        const text = getText(paragraph.get(YjsEditorKey.block_external_id), editor.sharedRoot);

        text.delete(0, text.length);
        text.insert(0, target === 'mention' ? '@' : target === 'url' ? link_name || url : url, attributes);
        deleteBlock(editor.sharedRoot, blockId);
      },
    ],
    'convertBookmark'
  );

  if (focus) replace();
  else preserveLinkSelection(editor, replace);
  const entry = focus && id && findSlateEntryByBlockId(editor, id);

  if (entry) editor.select(editor.end(entry[1]));
  editor.flushLocalChanges();
  if (YHistoryEditor.isYHistoryEditor(editor)) editor.undoManager.stopCapturing();
  if (focus) ReactEditor.focus(editor);
}
