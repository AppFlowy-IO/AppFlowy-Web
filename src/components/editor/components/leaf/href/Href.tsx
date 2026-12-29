import React, { memo } from 'react';
import { useTranslation } from 'react-i18next';
import { Element, Text } from 'slate';
import { ReactEditor, useReadOnly, useSlateStatic } from 'slate-react';

import { YjsEditor } from '@/application/slate-yjs';
import { ReactComponent as EditIcon } from '@/assets/icons/edit.svg';
import { ReactComponent as LinkIcon } from '@/assets/icons/link.svg';
import { notify } from '@/components/_shared/notify';
import { Popover } from '@/components/_shared/popover';
import { InlineLinkActions } from '@/components/editor/components/blocks/link-preview/InlineLinkActions';
import { LinkToolbarButton, LinkToolbarTooltip } from '@/components/editor/components/blocks/link-preview/LinkToolbar';
import { useLeafContext } from '@/components/editor/components/leaf/leaf.hooks';
import { useLinkPreviewPopover } from '@/components/editor/components/leaf/useLinkPreviewPopover';
import { copyTextToClipboard } from '@/utils/copy';
import { openUrl } from '@/utils/url';

import { EditPastedLink } from './EditPastedLink';

export const Href = memo(
  ({ text, children, leaf, textColor }: { leaf: Text; children: React.ReactNode; text: Text; textColor?: string }) => {
    const editor = useSlateStatic();

    const readOnly = useReadOnly() || editor.isElementReadOnly(text as unknown as Element);

    const { linkOpen, openLinkPopover } = useLeafContext();
    const preview = useLinkPreviewPopover(200, 200);
    const ref = preview.trigger;
    const showAbove = preview.open && (ref.current?.getBoundingClientRect().top ?? 0) >= 64;
    const [editing, setEditing] = React.useState<Text>();
    const selected = linkOpen === text;
    const { t } = useTranslation();

    // A permission change or a replacement leaf ends this editing session.
    if (editing && (readOnly || editing !== text)) setEditing(undefined);

    return (
      <>
        {editing && !readOnly && <EditPastedLink text={text} onClose={() => setEditing(undefined)} />}
        <span
          ref={preview.triggerRef}
          role={leaf.href ? 'link' : undefined}
          tabIndex={leaf.href ? 0 : undefined}
          aria-haspopup={readOnly ? undefined : 'dialog'}
          aria-expanded={readOnly ? undefined : preview.open}
          aria-keyshortcuts={readOnly ? undefined : 'ArrowDown Shift+F10'}
          onKeyDown={(event) => {
            if (event.target !== event.currentTarget || !leaf.href) return;
            if ((event.key === 'ArrowDown' || (event.key === 'F10' && event.shiftKey)) && !readOnly) {
              event.preventDefault();
              event.stopPropagation();
              preview.openFromKeyboard();
            } else if (event.key === 'Enter') {
              event.preventDefault();
              event.stopPropagation();
              void openUrl(leaf.href, '_blank');
            }
          }}
          onMouseEnter={(e) => {
            if (e.buttons > 0) return;
            if (!readOnly) {
              preview.hide.cancel();
              preview.show();
            }
          }}
          onMouseLeave={() => {
            preview.show.cancel();
            preview.hide();
          }}
          onClick={() => {
            if (leaf.href) {
              void openUrl(leaf.href, '_blank');
            }
          }}
          style={{
            backgroundColor: selected ? 'var(--content-blue-100)' : undefined,
            color: textColor || 'var(--text-action)',
          }}
          className={
            'href-link cursor-pointer select-auto py-0.5 underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-text-action'
          }
        >
          {children}
          {preview.open && !readOnly && (
            <Popover
              onMouseEnter={() => preview.hide.cancel()}
              onMouseLeave={() => preview.hide()}
              onMouseDown={(e) => {
                e.stopPropagation();
              }}
              onClick={(e) => {
                e.stopPropagation();
              }}
              anchorOrigin={{ vertical: showAbove ? 'top' : 'bottom', horizontal: 'left' }}
              transformOrigin={{ vertical: showAbove ? 'bottom' : 'top', horizontal: 'left' }}
              disableRestoreFocus={true}
              disableAutoFocus={true}
              open={preview.open}
              anchorEl={ref.current}
              slotProps={{
                root: {
                  style: {
                    pointerEvents: preview.keyboard ? 'auto' : 'none',
                  },
                },
                paper: {
                  ref: preview.panelRef,
                  role: 'dialog',
                  className: '!rounded-xl !bg-surface-primary !shadow-dialog',
                  'aria-label': leaf.href,
                  style: {
                    pointerEvents: 'auto',
                    overflow: 'visible',
                  },
                },
              }}
              onClose={(_, reason) => preview.close(reason === 'escapeKeyDown' ? ref.current : undefined)}
            >
              <div className='flex h-12 w-[320px] max-w-[calc(100vw-32px)] items-center py-2 pl-3 pr-2 text-text-primary'>
                <LinkToolbarTooltip label={leaf.href || ''}>
                  <span className='min-w-0 flex-1 truncate text-sm leading-5'>{leaf.href}</span>
                </LinkToolbarTooltip>
                <span aria-hidden className='mx-1.5 h-5 w-px shrink-0 bg-border-primary' />
                <LinkToolbarButton
                  label={t('editor.copyLink')}
                  onClick={() => {
                    if (!leaf.href) return;
                    void copyTextToClipboard(leaf.href)
                      .then(() => notify.success(t('chat.success.copied')))
                      .catch(() => notify.error(t('web.bookmark.actionFailed')));
                  }}
                >
                  <LinkIcon className='!h-5 !w-5' />
                </LinkToolbarButton>
                <LinkToolbarButton
                  label={t('editor.editLink')}
                  onClick={(e) => {
                    if (!ref.current) return;
                    e.preventDefault();
                    if (YjsEditor.isYjsEditor(editor)) {
                      preview.close();
                      setEditing(text);
                      return;
                    }

                    const path = ReactEditor.findPath(editor, text);

                    editor.select({
                      anchor: editor.start(path),
                      focus: editor.end(path),
                    });
                    ReactEditor.focus(editor);
                    preview.close();
                    openLinkPopover?.(text);
                  }}
                >
                  <EditIcon className='!h-5 !w-5' />
                </LinkToolbarButton>
                {leaf.href && <InlineLinkActions text={text} url={leaf.href} onClose={() => preview.close()} />}
              </div>
            </Popover>
          )}
        </span>
      </>
    );
  }
);
