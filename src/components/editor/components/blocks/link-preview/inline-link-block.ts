import Delta from 'quill-delta';

import { YjsEditor } from '@/application/slate-yjs';
import { findSlateEntryByBlockId, getOffsetPointFromSlateRange } from '@/application/slate-yjs/utils/editor';
import {
  compatibleDataDeltaToYText,
  createBlock,
  dataStringTOJson,
  deleteBlock,
  ensureBlockHasChildren,
  executeOperations,
  getBlock,
  getChildrenArray,
  getSplitBlockType,
  getText,
  updateBlockParent,
} from '@/application/slate-yjs/utils/yjs';
import {
  AlignType,
  AudioUrlType,
  BlockData,
  BlockType,
  LinkPreviewBlockData,
  LinkPreviewType,
  VideoType,
  YjsEditorKey,
} from '@/application/types';
import { parseAudioLink } from '@/components/editor/components/blocks/audio/audio-data';
import { driveLinkData, validDriveSource } from '@/components/editor/components/blocks/google-drive/drive-data';
import { parseVideoLink, videoTypeData } from '@/utils/video-url';

import { markVideoConversion } from '../video/video-embed-history';

import { imageName, imageURL } from '../image/image-data';
import { parsePDFLink } from '../pdf/pdf-data';

import type { Range } from 'slate';

export function inlineLinkBlock(
  url: string,
  target: 'bookmark' | 'embed',
  identity: Pick<LinkPreviewBlockData, 'link_name' | 'is_page_link'> = {}
) {
  if (target === 'embed' && /^https?:\/\//i.test(url)) {
    const audio = parseAudioLink(url);

    if (audio?.isAudio) {
      return {
        ty: BlockType.AudioBlock,
        data: { url: audio.url, name: identity.link_name || audio.name, url_type: AudioUrlType.Network },
      };
    }

    if (validDriveSource(url)) return { ty: BlockType.GoogleDriveBlock, data: driveLinkData(url) };
    const pdf = parsePDFLink(url);

    if (pdf?.isPDF) {
      return {
        ty: BlockType.PDFBlock,
        data: { url, url_type: 'network' as const, name: identity.link_name || pdf.name },
      };
    }

    const image = imageURL(url);

    if (image && /\.(png|jpe?g|webp|gif|avif)$/i.test(new URL(image).pathname)) {
      return {
        ty: BlockType.ImageBlock,
        data: { url, source: 'network' as const, name: identity.link_name || imageName({ url }) },
      };
    }
  }

  if (target === 'embed' && parseVideoLink(url)?.isVideo) {
    return {
      ty: BlockType.VideoBlock,
      data: {
        url,
        align: AlignType.Center,
        ...videoTypeData(VideoType.External),
        ...(identity.link_name && { name: identity.link_name }),
      },
    };
  }

  return { ty: BlockType.LinkPreview, data: { url, preview_type: target as LinkPreviewType, ...identity } };
}

/** Replace only the link's range, keeping the block at its position in the text. */
export function replaceInlineLinkWithBlock(
  editor: YjsEditor,
  blockId: string,
  range: Range,
  target: ReturnType<typeof inlineLinkBlock>
) {
  const root = editor.sharedRoot;
  const source = getBlock(blockId, root);

  if (!source) return;
  const parent = getBlock(source.get(YjsEditorKey.block_parent), root);
  const siblings = parent && getChildrenArray(parent.get(YjsEditorKey.block_children), root);
  const index = siblings?.toArray().indexOf(blockId) ?? -1;

  if (!parent || index < 0 || !source.get(YjsEditorKey.block_children)) return;
  const start = getOffsetPointFromSlateRange(editor, range.anchor).offset;
  const end = getOffsetPointFromSlateRange(editor, range.focus).offset;
  let cardId: string | undefined;

  executeOperations(
    root,
    [
      () => {
        const textId = source.get(YjsEditorKey.block_external_id);
        let text = textId && getText(textId, root);

        if (!text) {
          const data = dataStringTOJson(source.get(YjsEditorKey.block_data)) as BlockData;

          if (!Array.isArray(data?.delta)) return;
          const { delta, ...blockData } = data;

          text = compatibleDataDeltaToYText(root, delta, blockId, textId || blockId);
          source.set(YjsEditorKey.block_data, JSON.stringify(blockData));
        }

        if (start < 0 || end <= start || end > text.length) return;
        const nextLineDelta = new Delta(text.toDelta()).slice(end);
        const children = ensureBlockHasChildren(root, source);
        const card = createBlock(root, target);

        cardId = card.get(YjsEditorKey.block_id);
        if (start === 0) {
          updateBlockParent(root, card, parent, index);
          if (end === text.length && !children.length) {
            deleteBlock(root, blockId);
          } else {
            text.delete(0, end);
          }

          return;
        }

        // Keep a container's existing descendants and their IDs under the same
        // parent. Its new content comes before those descendants in reading order.
        const cardParent = children.length ? source : parent;
        const cardIndex = children.length ? 0 : index + 1;

        text.delete(start, text.length - start);
        updateBlockParent(root, card, cardParent, cardIndex);
        if (nextLineDelta.length()) {
          const suffix = createBlock(root, {
            ty: children.length ? BlockType.Paragraph : getSplitBlockType(source),
            data: {},
          });

          getText(suffix.get(YjsEditorKey.block_external_id), root).applyDelta(nextLineDelta.ops);
          updateBlockParent(root, suffix, cardParent, cardIndex + 1);
        }
      },
    ],
    'replaceInlineLinkWithBlock'
  );

  if (cardId && target.ty === BlockType.VideoBlock) markVideoConversion(editor, cardId);
  const entry = cardId && findSlateEntryByBlockId(editor, cardId);

  if (entry) editor.select(editor.start(entry[1]));
}
