import { useCallback, useId, useLayoutEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Editor, Element, Range, RangeRef, Text, Transforms } from 'slate';
import { ReactEditor, useReadOnly, useSlateStatic } from 'slate-react';

import { YjsEditor } from '@/application/slate-yjs';
import { YHistoryEditor } from '@/application/slate-yjs/plugins/withHistory';
import { ReactComponent as EarthIcon } from '@/assets/icons/earth.svg';
import { Popover } from '@/components/_shared/popover';
import PageIcon from '@/components/_shared/view-icon/PageIcon';
import { useEditorContext } from '@/components/editor/EditorContext';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { processUrl } from '@/utils/url';

import { useImageLinkPages } from '../../blocks/image/useImageLinkPages';
import { bookmarkUrl } from '../../blocks/link-preview/bookmark-actions';

import { prepareInlineLinkEdit } from './inline-link-range';

export interface LinkSelection {
  range: Range;
  text: string;
  rect: DOMRect;
}

const panel = 'rounded-xl bg-surface-primary p-2 shadow-dialog';

export function InsertLinkPopover({ target, onClose }: { target: LinkSelection; onClose: () => void }) {
  const { t } = useTranslation();
  const editor = useSlateStatic() as YjsEditor;
  const readOnly = useReadOnly();
  const { workspaceId } = useEditorContext();
  // The portal mounts after its parent. Select only on attachment, so
  // subsequent typing or refocusing keeps the user's caret.
  const input = useRef<HTMLInputElement | null>(null);
  const attachInput = useCallback((element: HTMLInputElement | null) => {
    input.current = element;
    if (element) {
      element.focus({ preventScroll: true });
      element.select();
      element.scrollLeft = element.scrollWidth;
    }
  }, []);
  const selection = useRef<RangeRef | null>(null);
  const [value, setValue] = useState(() => (bookmarkUrl(target.text) ? target.text : ''));
  const [index, setIndex] = useState(0);
  const [invalid, setInvalid] = useState(false);
  const query = value.trim();
  const url = bookmarkUrl(query) && processUrl(query);
  const { pages, loading, failed } = useImageLinkPages(query, !!url);
  const external = !!query && !pages.length && !loading && !failed;
  const active = Math.min(index, Math.max(0, pages.length - 1));
  const listId = useId();
  const results = useRef<HTMLDivElement>(null);
  const { rect } = target;
  const above = window.innerHeight - rect.bottom < 274 && rect.top > window.innerHeight - rect.bottom;

  useLayoutEffect(() => {
    const ref = Editor.rangeRef(editor, target.range, { affinity: 'inward' });

    selection.current = ref;
    return () => {
      ref.unref();
      selection.current = null;
    };
  }, [editor, target]);

  useLayoutEffect(() => {
    results.current?.querySelector('[aria-selected=true]')?.scrollIntoView({ block: 'nearest' });
  }, [active, pages]);

  const close = () => {
    const range = selection.current?.current;

    onClose();
    if (!editor.readOnly && !readOnly && range && ReactEditor.hasRange(editor, range)) {
      Transforms.select(editor, range);
      ReactEditor.focus(editor);
    }
  };

  const insert = (pageId?: string) => {
    const range = selection.current?.current;

    if (
      !range ||
      readOnly ||
      editor.readOnly ||
      !ReactEditor.hasRange(editor, range) ||
      Editor.string(editor, range) !== target.text ||
      Editor.nodes(editor, {
        at: range,
        match: (node) => Element.isElement(node) && editor.isElementReadOnly(node),
      }).next().value
    ) {
      onClose();
      return;
    }

    const href = pageId ? new URL(`/app/${workspaceId}/${pageId}`, window.location.origin).href : url;

    if (!href) {
      setInvalid(true);
      input.current?.focus();
      return;
    }

    editor.flushLocalChanges();
    if (YHistoryEditor.isYHistoryEditor(editor)) editor.undoManager.stopCapturing();
    prepareInlineLinkEdit(editor, range);
    Transforms.setNodes<Text>(
      editor,
      { href, is_page_link: pageId ? true : undefined, link_name: undefined },
      {
        at: range,
        match: Text.isText,
        split: true,
      }
    );
    if (selection.current?.current) Transforms.select(editor, Range.end(selection.current.current));
    editor.flushLocalChanges();
    if (YHistoryEditor.isYHistoryEditor(editor)) editor.undoManager.stopCapturing();
    onClose();
    ReactEditor.focus(editor);
  };

  const insertActive = () => {
    if (!loading) insert(pages[active]?.view_id);
  };

  return (
    <Popover
      open
      onClose={close}
      disableAutoFocus
      disableRestoreFocus
      anchorReference='anchorPosition'
      anchorPosition={{ top: above ? rect.top : rect.bottom, left: rect.left }}
      transformOrigin={{ vertical: above ? 'bottom' : 'top', horizontal: 'left' }}
      PaperProps={{ className: '!overflow-visible !bg-transparent !shadow-none' }}
      onMouseDown={(event) => event.stopPropagation()}
      onMouseUp={(event) => event.stopPropagation()}
      onClick={(event) => event.stopPropagation()}
    >
      <div
        data-testid='insert-hyperlink'
        className={`flex w-[320px] max-w-[calc(100vw-32px)] gap-0.5 ${above ? 'flex-col-reverse' : 'flex-col'}`}
      >
        <div className={panel}>
          <div className='flex items-center gap-2'>
            <Input
              ref={attachInput}
              role='combobox'
              aria-label={t('toolbar.addLink')}
              placeholder={t('web.imageBlock.linkPlaceholder')}
              aria-invalid={invalid}
              aria-controls={listId}
              aria-expanded={external || !!pages.length}
              aria-activedescendant={external || pages.length ? `${listId}-${active}` : undefined}
              className='min-w-0 flex-1 selection:bg-fill-text-select selection:text-text-primary'
              value={value}
              onChange={(event) => {
                setValue(event.target.value);
                setIndex(0);
                setInvalid(false);
              }}
              onKeyDown={(event) => {
                if (event.nativeEvent.isComposing) return;
                if (event.key === 'Enter') {
                  event.preventDefault();
                  event.stopPropagation();
                  insertActive();
                } else if (pages.length && (event.key === 'ArrowUp' || event.key === 'ArrowDown')) {
                  event.preventDefault();
                  setIndex((active + (event.key === 'ArrowUp' ? -1 : 1) + pages.length) % pages.length);
                }
              }}
            />
            <Button
              type='button'
              className='h-8 min-w-[72px] px-2 font-semibold'
              disabled={loading}
              onClick={insertActive}
            >
              {t('document.toolbar.insert')}
            </Button>
          </div>
          {invalid && (
            <div role='alert' className='mt-1 text-xs text-text-error'>
              {t('document.plugins.file.networkUrlInvalid')}
            </div>
          )}
        </div>
        {!!(pages.length || external || failed) && (
          <div
            className={`${panel} overflow-y-auto`}
            style={{
              maxHeight: Math.min(208, Math.max(48, (above ? rect.top : window.innerHeight - rect.bottom) - 84)),
            }}
          >
            {!query && !!pages.length && (
              <div className='px-2 py-1.5 text-xs font-semibold leading-5 text-text-tertiary'>
                {t('inlineActions.recentPages')}
              </div>
            )}
            {failed && (
              <div role='alert' className='px-2 text-sm text-text-error'>
                {t('document.mobilePageSelector.failedToLoad')}
              </div>
            )}
            <div role='listbox' ref={results} id={listId} aria-label={t('web.imageBlock.pages')}>
              {(external ? [null] : pages).map((page, i) => (
                <Button
                  key={page?.view_id || 'url'}
                  variant='ghost'
                  type='button'
                  role='option'
                  tabIndex={-1}
                  id={`${listId}-${i}`}
                  aria-selected={i === active}
                  className={`flex h-8 w-full justify-start gap-2 rounded-lg px-2 text-sm font-normal ${
                    i === active ? 'bg-fill-content-hover' : ''
                  }`}
                  onMouseDown={(e) => e.preventDefault()}
                  onMouseMove={() => setIndex(i)}
                  onClick={() => insert(page?.view_id)}
                >
                  {page ? (
                    <PageIcon view={page} iconSize={20} className='h-5 w-5 shrink-0 text-icon-primary' />
                  ) : (
                    <EarthIcon className='!h-5 !w-5 text-icon-primary' />
                  )}
                  <span className='min-w-0 truncate'>
                    {page ? page.name || t('menuAppHeader.defaultNewPageName') : query}
                  </span>
                </Button>
              ))}
            </div>
          </div>
        )}
      </div>
    </Popover>
  );
}
