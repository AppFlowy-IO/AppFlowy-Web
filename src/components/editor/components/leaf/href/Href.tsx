import { IconButton } from '@mui/material';
import { debounce } from 'lodash-es';
import React, { memo, useEffect, useMemo, useRef } from 'react';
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
import { copyTextToClipboard } from '@/utils/copy';
import { openUrl } from '@/utils/url';

export const Href = memo(({ text, children, leaf, textColor }: { leaf: Text; children: React.ReactNode; text: Text; textColor?: string }) => {
  const editor = useSlateStatic() as YjsEditor;

  const readOnly = useReadOnly() || editor.isElementReadOnly(text as unknown as Element);

  const { linkOpen, openLinkPopover } = useLeafContext();
  const [hovered, setHovered] = React.useState(false);
  const ref = useRef<HTMLSpanElement | null>(null);
  const [selected, setSelected] = React.useState(false);
  const { t } = useTranslation();

  const debounceShow = useMemo(() => {
    return debounce(() => {
      setHovered(true);
    }, 200);
  }, []);

  const debounceHide = useMemo(() => {
    return debounce(() => {
      setHovered(false);
    }, 200);
  }, []);

  useEffect(
    () => () => {
      debounceShow.cancel();
      debounceHide.cancel();
    },
    [debounceShow, debounceHide]
  );

  useEffect(() => {
    setSelected(linkOpen === text);
  }, [linkOpen, text]);

  return (
    <>
      <span
        ref={ref}
        role={leaf.href ? 'link' : undefined}
        tabIndex={leaf.href ? 0 : undefined}
        onKeyDown={(event) => {
          if (event.key === 'Enter' && leaf.href) {
            event.preventDefault();
            event.stopPropagation();
            void openUrl(leaf.href, '_blank');
          }
        }}
        onMouseEnter={(e) => {
          if (e.buttons > 0) return;
          if (!readOnly) {
            debounceHide.cancel();
            debounceShow();
          }
        }}
        onMouseLeave={() => {
          debounceShow.cancel();
          debounceHide();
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
        {hovered && (
          <Popover
            onMouseEnter={() => debounceHide.cancel()}
            onMouseLeave={() => debounceHide()}
            onMouseDown={(e) => {
              e.stopPropagation();
            }}
            onClick={(e) => {
              e.stopPropagation();
            }}
            disableRestoreFocus={true}
            disableAutoFocus={true}
            open={hovered}
            anchorEl={ref.current}
            slotProps={{
              root: {
                style: {
                  pointerEvents: 'none',
                },
              },
              paper: {
                style: {
                  pointerEvents: 'auto',
                },
              },
            }}
            onClose={() => setHovered(false)}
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
            {leaf.href && <InlineLinkActions text={text} url={leaf.href} onClose={() => setHovered(false)} />}
          </Popover>
        )}
      </span>
    </>
  );
});
