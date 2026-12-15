import { autoUpdate, flip, offset, shift, useFloating } from '@floating-ui/react';
import { useTranslation } from 'react-i18next';
import { Editor, Element, Text, Transforms } from 'slate';
import { ReactEditor, useReadOnly, useSlateStatic } from 'slate-react';

import { YjsEditor } from '@/application/slate-yjs';
import { YHistoryEditor } from '@/application/slate-yjs/plugins/withHistory';
import { getBlockEntry } from '@/application/slate-yjs/utils/editor';
import { MentionType } from '@/application/types';
import unlinkIcon from '@/assets/icons/bookmark/unlink.svg';
import { ReactComponent as CopyIcon } from '@/assets/icons/copy.svg';
import { ReactComponent as LinkIcon } from '@/assets/icons/link.svg';
import { ReactComponent as MoreIcon } from '@/assets/icons/more.svg';
import { ReactComponent as ConvertIcon } from '@/assets/icons/turn_into.svg';
import { notify } from '@/components/_shared/notify';
import { copyTextToClipboard } from '@/utils/copy';

import { PDFMenuRow } from '../pdf/PDFMenuItems';

import { LinkFormatIcon } from './LinkFormatIcon';
import { LinkToolbarButton, LinkToolbarTooltip } from './LinkToolbar';
import { inlineLinkBlock, replaceInlineLinkWithBlock } from './inline-link-block';

/** The URL/mention hover actions corresponding to Flutter's link-preview conversions. */
export function InlineLinkActions({
  text,
  url,
  onClose,
  rich = false,
}: {
  rich?: boolean;
  text: Text;
  url: string;
  onClose: () => void;
}) {
  const editor = useSlateStatic();
  const readOnly = useReadOnly() || editor.isElementReadOnly(text as unknown as Element);
  const { t } = useTranslation();
  const isMention = !!text.mention;
  const sideMenu = rich && !readOnly;
  const { refs, floatingStyles, update } = useFloating({
    placement: sideMenu ? 'right-end' : 'bottom-end',
    middleware: [offset(8), flip({ padding: 8 }), shift({ padding: 8, crossAxis: true })],
    whileElementsMounted: autoUpdate,
  });

  // Text cells share this leaf renderer but have no document blocks to convert.
  if (!YjsEditor.isYjsEditor(editor)) return null;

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

    if (!Editor.hasPath(editor, path) || Editor.node(editor, path)[0] !== text) {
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
    if (target === 'bookmark' || target === 'embed') {
      replaceInlineLinkWithBlock(editor, block.blockId, range, inlineLinkBlock(url, target, linkIdentity));
    } else if (target === 'text' && !isMention) {
      Transforms.select(editor, range);
      Transforms.unsetNodes(editor, ['href', 'link_name', 'is_page_link'], { at: path });
      Transforms.collapse(editor, { edge: 'end' });
    } else {
      Editor.withoutNormalizing(editor, () => {
        Transforms.select(editor, range);
        Transforms.delete(editor);
        Transforms.insertNodes(
          editor,
          target === 'mention'
            ? { text: '@', mention: { type: MentionType.externalLink, url, ...linkIdentity } }
            : target === 'url'
            ? { text: name || url, href: url, ...linkIdentity }
            : { text: url },
          { select: true }
        );
      });
    }

    editor.flushLocalChanges();
    if (YHistoryEditor.isYHistoryEditor(editor)) editor.undoManager.stopCapturing();
    onClose();
    ReactEditor.toDOMNode(editor, editor).focus({ preventScroll: true });
    ReactEditor.focus(editor);
  };

  const mask = (icon: string) => (
    <span
      aria-hidden
      className='h-5 w-5 bg-current'
      style={{ maskImage: `url("${icon}")`, WebkitMaskImage: `url("${icon}")` }}
    />
  );

  const copy = () => {
    void copyTextToClipboard(url)
      .then(() => notify.success(t('chat.success.copied')))
      .catch(() => notify.error(t('web.bookmark.actionFailed')));
  };

  const copyLabel = t('document.inlineLink.copyLink');

  return (
    <div
      contentEditable={false}
      className='flex items-center'
      data-testid='inline-link-actions'
      onMouseDown={(e) => e.preventDefault()}
    >
      {isMention && !sideMenu && (
        <LinkToolbarButton label={copyLabel} onClick={copy}>
          <LinkIcon className='!h-5 !w-5' />
        </LinkToolbarButton>
      )}
      {!readOnly && (
        <>
          <details onToggle={update}>
            <LinkToolbarTooltip label={t('web.bookmark.convert')}>
              <summary
                ref={refs.setReference}
                className={`flex cursor-pointer items-center justify-center rounded-300 text-icon-primary hover:bg-fill-content-hover ${
                  sideMenu ? 'h-7 w-7' : 'h-8 w-9'
                }`}
                aria-label={t('web.bookmark.convert')}
              >
                {sideMenu ? <MoreIcon width={20} height={20} /> : <ConvertIcon className='!h-5 !w-5' />}
              </summary>
            </LinkToolbarTooltip>
            <div
              ref={refs.setFloating}
              style={floatingStyles}
              className='z-10 max-h-[calc(100vh-16px)] w-[240px] max-w-[calc(100vw-32px)] overflow-y-auto rounded-xl border border-border-primary bg-surface-primary p-2 shadow-md'
            >
              {([isMention ? 'url' : 'mention', 'bookmark', 'embed'] as const).map((target) => {
                const label = t(`document.plugins.urlPreview.pasteAs.${target}`);

                return (
                  <PDFMenuRow
                    key={target}
                    aria-label={label}
                    icon={<LinkFormatIcon format={target} />}
                    onClick={() => convert(target)}
                  >
                    {t('web.bookmark.convert')} {label}
                  </PDFMenuRow>
                );
              })}
              {sideMenu && (
                <>
                  <hr className='my-2 border-border-primary' />
                  <PDFMenuRow icon={<CopyIcon width={20} height={20} />} onClick={copy}>
                    {copyLabel}
                  </PDFMenuRow>
                  <PDFMenuRow icon={mask(unlinkIcon)} onClick={() => convert('text')}>
                    {t('web.bookmark.removeLink')}
                  </PDFMenuRow>
                </>
              )}
            </div>
          </details>
          {!sideMenu && (
            <LinkToolbarButton label={t('editor.removeLink')} onClick={() => convert('text')}>
              {mask(unlinkIcon)}
            </LinkToolbarButton>
          )}
        </>
      )}
    </div>
  );
}
