import { useLayoutEffect, useId, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSlateStatic } from 'slate-react';

import { YjsEditor } from '@/application/slate-yjs';
import { CustomEditor } from '@/application/slate-yjs/command';
import { YHistoryEditor } from '@/application/slate-yjs/plugins/withHistory';
import { LinkPreviewType } from '@/application/types';
import { notify } from '@/components/_shared/notify';
import {
  bookmarkUrl,
  embedBookmarkVideo,
  writableBookmark,
} from '@/components/editor/components/blocks/link-preview/bookmark-actions';
import { Button } from '@/components/ui/button';

export default function LinkPreviewPopoverContent({ blockId, onClose }: { blockId: string; onClose: () => void }) {
  const editor = useSlateStatic() as YjsEditor;
  const { t } = useTranslation();
  const [original] = useState(() => writableBookmark(editor, blockId)?.data);
  const originalUrl = original?.url;
  const isEmbed = original?.preview_type === LinkPreviewType.Embed;
  const [draft, setDraft] = useState(originalUrl || '');
  const [error, setError] = useState(false);
  const errorId = useId();
  const inputRef = useRef<HTMLInputElement>(null);

  useLayoutEffect(() => {
    // Select the replacement before typing can begin. Selecting on a later
    // animation frame can overwrite the first characters the user has typed.
    inputRef.current?.focus({ preventScroll: true });
    inputRef.current?.select();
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

        if (
          live &&
          live.data.preview_type === original?.preview_type &&
          live.data.url === originalUrl &&
          url !== bookmarkUrl(originalUrl || '')
        ) {
          editor.flushLocalChanges();
          if (YHistoryEditor.isYHistoryEditor(editor)) editor.undoManager.stopCapturing();
          if (!isEmbed || !embedBookmarkVideo(editor, live, url)) {
            CustomEditor.setBlockData(editor, blockId, { url, link_name: undefined, is_page_link: undefined });
          }

          editor.flushLocalChanges();
          if (YHistoryEditor.isYHistoryEditor(editor)) editor.undoManager.stopCapturing();
        }

        onClose();
      }}
    >
      <input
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
        {isEmbed ? t('web.bookmark.embed') : t('web.bookmark.create')}
      </Button>
      {!isEmbed && <p className='text-text-secondary'>{t('web.bookmark.hint')}</p>}
    </form>
  );
}
