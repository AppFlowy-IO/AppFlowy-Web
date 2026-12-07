import { IconButton } from '@mui/material';
import React, { memo, useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { Element, Text } from 'slate';
import { ReactEditor, useReadOnly, useSlateStatic } from 'slate-react';

import { YjsEditor } from '@/application/slate-yjs';
import { ReactComponent as CopyIcon } from '@/assets/icons/copy.svg';
import { ReactComponent as EditIcon } from '@/assets/icons/edit.svg';
import { notify } from '@/components/_shared/notify';
import { Popover } from '@/components/_shared/popover';
import { InlineLinkActions } from '@/components/editor/components/blocks/link-preview/InlineLinkActions';
import { useLeafContext } from '@/components/editor/components/leaf/leaf.hooks';
import { useLinkPreviewPopover } from '@/components/editor/components/leaf/useLinkPreviewPopover';
import { copyTextToClipboard } from '@/utils/copy';
import { openUrl } from '@/utils/url';

export const Href = memo(({ text, children, leaf, textColor }: { leaf: Text; children: React.ReactNode; text: Text; textColor?: string }) => {
  const editor = useSlateStatic() as YjsEditor;

  const readOnly = useReadOnly() || editor.isElementReadOnly(text as unknown as Element);

  const { linkOpen, openLinkPopover } = useLeafContext();
  const preview = useLinkPreviewPopover(200, 200);
  const ref = preview.trigger;
  const [selected, setSelected] = React.useState(false);
  const { t } = useTranslation();

  useEffect(() => {
    setSelected(linkOpen === text);
  }, [linkOpen, text]);

  return (
    <>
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
        className={'href-link cursor-pointer select-auto py-0.5 underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-text-action'}
      >
        {children}
        {preview.open && (
          <Popover
            onMouseEnter={() => preview.hide.cancel()}
            onMouseLeave={() => preview.hide()}
            onMouseDown={(e) => {
              e.stopPropagation();
            }}
            onClick={(e) => {
              e.stopPropagation();
            }}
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
                'aria-label': leaf.href,
                style: {
                  pointerEvents: 'auto',
                },
              },
            }}
            onClose={(_, reason) => preview.close(reason === 'escapeKeyDown' ? ref.current : undefined)}
          >
            <div className={'flex items-center gap-2 p-2'}>
              <div className={'max-w-[400px] flex-1 truncate text-xs text-text-secondary'}>{leaf.href}</div>
              <IconButton
                aria-label={t('document.inlineLink.copyLink')}
                onClick={() => {
                  if (!leaf.href) return;
                  void copyTextToClipboard(leaf.href)
                    .then(() => notify.success(t('chat.success.copied')))
                    .catch(() => notify.error(t('web.bookmark.actionFailed')));
                }}
                size={'small'}
              >
                <CopyIcon />
              </IconButton>
              <IconButton
                aria-label={t('button.edit')}
                onClick={(e) => {
                  if (!ref.current) return;
                  e.preventDefault();
                  const path = ReactEditor.findPath(editor, text);

                  editor.select({
                    anchor: editor.start(path),
                    focus: editor.end(path),
                  });
                  ReactEditor.focus(editor);
                  setSelected(true);

                  setTimeout(() => {
                    openLinkPopover?.(text);
                  }, 50);
                }}
                size={'small'}
              >
                <EditIcon />
              </IconButton>
            </div>
            {leaf.href && <InlineLinkActions text={text} url={leaf.href} onClose={() => preview.close()} />}
          </Popover>
        )}
      </span>
    </>
  );
});
