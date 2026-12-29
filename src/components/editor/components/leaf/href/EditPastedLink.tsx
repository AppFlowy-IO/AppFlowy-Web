import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Editor, Element, Text, Transforms } from 'slate';
import { ReactEditor, useSlateStatic } from 'slate-react';

import { YjsEditor } from '@/application/slate-yjs';
import { YHistoryEditor } from '@/application/slate-yjs/plugins/withHistory';
import { ReactComponent as EarthIcon } from '@/assets/icons/earth.svg';
import { ReactComponent as Unlink } from '@/assets/icons/unlink.svg';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { processUrl } from '@/utils/url';

import { LinkToolbarTooltip } from '../../blocks/link-preview/LinkToolbar';
import { bookmarkUrl } from '../../blocks/link-preview/bookmark-actions';

import { inlineLinkRange, prepareInlineLinkEdit, removeInlineLink } from './inline-link-range';

export function EditPastedLink({ text, onClose }: { text: Text; onClose: () => void }) {
  const { t } = useTranslation();
  const editor = useSlateStatic() as YjsEditor;
  const [address, setAddress] = useState(text.href || '');
  const nameInput = useRef<HTMLInputElement>(null);
  const [originalLabel] = useState(() => {
    const range = inlineLinkRange(editor, text);

    return range && Editor.string(editor, range);
  });
  const [name, setName] = useState(originalLabel ?? text.text);
  const href = processUrl(address.trim());

  const apply = (remove: boolean) => {
    if (editor.readOnly || editor.isElementReadOnly(text as unknown as Element)) return onClose();
    const range = inlineLinkRange(editor, text);

    if (!range || Editor.string(editor, range) !== originalLabel) return onClose();
    if (!remove && (!href || !bookmarkUrl(href))) return;

    editor.flushLocalChanges();
    if (YHistoryEditor.isYHistoryEditor(editor)) editor.undoManager.stopCapturing();
    Editor.withoutNormalizing(editor, () => {
      prepareInlineLinkEdit(editor, range);
      if (remove) {
        removeInlineLink(editor, range);
        return;
      }

      const label = name === originalLabel ? name : name.trim() || href!;
      const marks = {
        href: href!,
        link_name: label !== href ? label : undefined,
        is_page_link: href === text.href ? text.is_page_link : undefined,
      };

      if (label === originalLabel) {
        Transforms.setNodes<Text>(editor, marks, { at: range, match: Text.isText });
        return;
      }

      Transforms.select(editor, range);
      Transforms.delete(editor);
      Transforms.insertNodes(editor, { ...text, ...marks, text: label }, { select: true });
    });
    editor.flushLocalChanges();
    if (YHistoryEditor.isYHistoryEditor(editor)) editor.undoManager.stopCapturing();
    onClose();
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent
        size='sm'
        className='max-w-[calc(100vw-32px)] p-5'
        aria-describedby={undefined}
        onClick={(e) => e.stopPropagation()}
        onMouseDown={(e) => e.stopPropagation()}
        onKeyDown={(e) => e.stopPropagation()}
        onOpenAutoFocus={(event) => {
          const input = nameInput.current;

          if (!input) return;
          event.preventDefault();
          input.focus({ preventScroll: true });
          input.setSelectionRange(input.value.length, input.value.length);
        }}
        onCloseAutoFocus={(e) => {
          e.preventDefault();
          if (editor.selection && ReactEditor.hasRange(editor, editor.selection)) ReactEditor.focus(editor);
        }}
      >
        <DialogTitle>{t('editor.editLink')}</DialogTitle>
        <form
          className='flex flex-col gap-3'
          onSubmit={(e) => {
            e.preventDefault();
            apply(false);
          }}
        >
          <label className='flex flex-col gap-1 text-sm text-text-secondary'>
            {t('web.bookmark.address', { defaultValue: 'Page or URL' })}
            <LinkToolbarTooltip label={address}>
              <span className='relative'>
                <EarthIcon aria-hidden className='pointer-events-none absolute left-2 top-1.5 h-5 w-5' />
                <Input
                  className='w-full pl-9'
                  value={address}
                  onChange={(event) => setAddress(event.target.value)}
                  aria-invalid={!!address && !bookmarkUrl(address)}
                />
              </span>
            </LinkToolbarTooltip>
          </label>
          <label className='flex flex-col gap-1 text-sm text-text-secondary'>
            {t('web.bookmark.linkName', { defaultValue: 'Link Name' })}
            <Input ref={nameInput} value={name} onChange={(event) => setName(event.target.value)} />
          </label>
          <div className='mt-3 flex items-center gap-3'>
            <Button
              type='button'
              variant='outline'
              size='icon'
              aria-label={t('web.bookmark.removeLink')}
              onClick={() => apply(true)}
            >
              <Unlink />
            </Button>
            <Button type='button' variant='outline' className='ml-auto' onClick={onClose}>
              {t('button.cancel')}
            </Button>
            <Button type='submit' disabled={!bookmarkUrl(address)}>
              {t('button.apply')}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
