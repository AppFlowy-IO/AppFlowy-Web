import { useEffect, useId, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSlateStatic } from 'slate-react';

import { YjsEditor } from '@/application/slate-yjs';
import { CustomEditor } from '@/application/slate-yjs/command';
import { notify } from '@/components/_shared/notify';
import { bookmarkUrl, writableBookmark } from '@/components/editor/components/blocks/link-preview/bookmark-actions';
import { Button } from '@/components/ui/button';

export default function LinkPreviewPopoverContent({ blockId, onClose }: { blockId: string; onClose: () => void }) {
  const editor = useSlateStatic() as YjsEditor;
  const { t } = useTranslation();
  const original = useRef(writableBookmark(editor, blockId)?.data.url);
  const [draft, setDraft] = useState(original.current || '');
  const [error, setError] = useState(false);
  const errorId = useId();
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    // The block-menu close restores selection after the picker mounts. Focus
    // once that handoff finishes, without reselecting subsequent draft edits.
    const frame = requestAnimationFrame(() => {
      inputRef.current?.focus({ preventScroll: true });
      inputRef.current?.select();
    });

    return () => cancelAnimationFrame(frame);
  }, []);

  return (
    <form
      data-testid='bookmark-picker'
      className='flex flex-col gap-4 p-5 text-sm'
      onKeyDown={(event) => {
        event.stopPropagation();
        if (event.key === 'Escape') onClose();
      }}
      onSubmit={(event) => {
        event.preventDefault();
        const url = bookmarkUrl(draft);

        if (!url) {
          setError(true);
          notify.error(t('web.bookmark.invalidUrl'));
          return;
        }

        const live = writableBookmark(editor, blockId);

        if (!live || live.data.url !== original.current) {
          onClose();
          return;
        }

        CustomEditor.setBlockData(editor, blockId, { url, link_name: undefined, is_page_link: undefined });
        onClose();
      }}
    >
      <input
        autoFocus
        aria-label={t('web.bookmark.pasteLink')}
        aria-invalid={error}
        aria-describedby={error ? errorId : undefined}
        className='h-[42px] w-full rounded-lg border border-border-primary bg-transparent px-2 py-2.5 text-text-primary outline-none placeholder:text-text-tertiary focus:border-border-theme-thick'
        placeholder={t('web.bookmark.pasteLink')}
        value={draft}
        ref={inputRef}
        onChange={(event) => {
          setDraft(event.target.value);
          setError(false);
        }}
      />
      {error && (
        <p id={errorId} role='alert' className='text-text-error'>
          {t('web.bookmark.invalidUrl')}
        </p>
      )}
      <Button type='submit' className='h-8 w-full' disabled={!draft.trim()}>
        {t('web.bookmark.create')}
      </Button>
      <p className='text-text-secondary'>{t('web.bookmark.hint')}</p>
    </form>
  );
}
