import { useTranslation } from 'react-i18next';
import { Editor, Element, Text, Transforms } from 'slate';
import { ReactEditor, useReadOnly, useSlateStatic } from 'slate-react';

import { YjsEditor } from '@/application/slate-yjs';
import { CustomEditor } from '@/application/slate-yjs/command';
import { YHistoryEditor } from '@/application/slate-yjs/plugins/withHistory';
import { getBlockEntry } from '@/application/slate-yjs/utils/editor';
import { BlockType, LinkPreviewBlockData, LinkPreviewType, MentionType } from '@/application/types';
import { notify } from '@/components/_shared/notify';
import { copyTextToClipboard } from '@/utils/copy';

import { PDFMenuRow, pdfIcons } from '../pdf/PDFMenuItems';

/** The URL/mention hover actions corresponding to Flutter's link-preview conversions. */
export function InlineLinkActions({ text, url, onClose }: { text: Text; url: string; onClose: () => void }) {
  const editor = useSlateStatic() as YjsEditor;
  const readOnly = useReadOnly() || editor.isElementReadOnly(text as unknown as Element);
  const { t } = useTranslation();
  const isMention = !!text.mention;
  const convert = (target: 'bookmark' | 'embed' | 'mention' | 'url' | 'text') => {
    if (editor.readOnly || editor.isElementReadOnly(text as unknown as Element)) return;
    // A collaborator may replace this leaf while its hover card is open.
    let path;

    try {
      path = ReactEditor.findPath(editor, text);
    } catch {
      onClose();
      return;
    }

    if (Editor.node(editor, path)[0] !== text) {
      onClose();
      return;
    }

    const range = Editor.range(editor, path);
    const block = getBlockEntry(editor, range.anchor)?.[0];
    const identity = text.mention || text;
    const name = identity.link_name || (!isMention && text.text !== url ? text.text : undefined);
    const linkIdentity = {
      ...(name && { link_name: name }),
      ...(typeof identity.is_page_link === 'boolean' && { is_page_link: identity.is_page_link }),
    };

    if (!block?.blockId) return;
    ReactEditor.blur(editor);
    editor.flushLocalChanges();
    if (YHistoryEditor.isYHistoryEditor(editor)) editor.undoManager.stopCapturing();
    Editor.withoutNormalizing(editor, () => {
      Transforms.select(editor, range);
      Transforms.delete(editor);
      if (target === 'mention' || target === 'url' || target === 'text') {
        Transforms.insertNodes(
          editor,
          target === 'mention'
            ? { text: '@', mention: { type: MentionType.externalLink, url, ...linkIdentity } }
            : target === 'url'
            ? { text: name || url, href: url, ...linkIdentity }
            : { text: url },
          { select: true }
        );
      }
    });
    editor.flushLocalChanges();
    if (target === 'bookmark' || target === 'embed') {
      const data: LinkPreviewBlockData = { url, preview_type: target as LinkPreviewType, ...linkIdentity };
      const remaining = editor.selection && getBlockEntry(editor, editor.selection.anchor)?.[0];

      if (remaining && !CustomEditor.getBlockTextContent(remaining, 2))
        CustomEditor.turnToBlock(editor, block.blockId, BlockType.LinkPreview, data);
      else CustomEditor.addBelowBlock(editor, block.blockId, BlockType.LinkPreview, data);
    }

    editor.flushLocalChanges();
    if (YHistoryEditor.isYHistoryEditor(editor)) editor.undoManager.stopCapturing();
    onClose();
    ReactEditor.focus(editor);
  };

  return (
    <div contentEditable={false} className='border-t border-border-primary p-2' data-testid='inline-link-actions'>
      {isMention && (
        <PDFMenuRow
          icon={pdfIcons.link}
          onClick={() => {
            void copyTextToClipboard(url)
              .then(() => notify.success(t('chat.success.copied')))
              .catch(() => notify.error(t('web.bookmark.actionFailed')));
          }}
        >
          {t('document.inlineLink.copyLink')}
        </PDFMenuRow>
      )}
      {!readOnly && (
        <>
          <details>
            <summary className='cursor-pointer rounded-md px-2 py-1.5 text-sm text-text-primary hover:bg-fill-content-hover'>
              {t('web.bookmark.convert')}
            </summary>
            {(['bookmark', 'embed', isMention ? 'url' : 'mention'] as const).map((target) => (
              <PDFMenuRow key={target} onClick={() => convert(target)}>
                {target === 'url' ? 'URL' : t(`web.bookmark.${target}`)}
              </PDFMenuRow>
            ))}
          </details>
          <PDFMenuRow onClick={() => convert('text')}>{t('web.bookmark.removeLink')}</PDFMenuRow>
        </>
      )}
    </div>
  );
}
