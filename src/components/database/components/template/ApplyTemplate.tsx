import { Dialog } from '@mui/material';
import { fromBase64 } from 'lib0/buffer';
import { FilePlus2 } from 'lucide-react';
import { useCallback, useId, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';

import { detachedDocument } from '@/application/database-yjs/creation/row-template-graph-data';
import {
  type DatabaseRowTemplate,
  useDatabaseRowTemplates,
  templateDecorationsNeedResolution,
} from '@/application/database-yjs/template';
import { decodeTemplateDocumentSnapshot, isBlankRowPage } from '@/application/database-yjs/template/document';
import { templatePage, variableFields } from '@/application/database-yjs/template/variables';
import { ReactComponent as DocumentIcon } from '@/assets/icons/database-template/document.svg';
import { ReactComponent as PlusIcon } from '@/assets/icons/plus.svg';
import { Button } from '@/components/ui/button';

import { useDatabaseTemplateEditor } from './DatabaseTemplateEditor';
import { useTemplateDestination, type TemplateDestination, type TemplatePage } from './useTemplateDestination';

const focus = 'focus-visible:ring-2 focus-visible:ring-border-theme-thick';
const action = `${focus} rounded-200 max-sm:h-10 max-sm:rounded-300 max-sm:text-base`;
const choice = `${focus} h-4 w-4 shrink-0 accent-fill-theme-thick`;

interface Selection {
  target: TemplateDestination;
  templateId?: string;
}

export function ApplyTemplate(props: TemplatePage) {
  const { t } = useTranslation();
  const { templates, store } = useDatabaseRowTemplates();
  const { createTemplate, editor, readOnly } = useDatabaseTemplateEditor();
  const capture = useTemplateDestination(props, store);
  const [selection, setSelection] = useState<Selection>();
  const [inserting, setInserting] = useState(false);
  const { doc } = props;
  const subscribe = useCallback(
    (update: () => void) => {
      doc.on('update', update);
      return () => doc.off('update', update);
    },
    [doc]
  );
  const blank = useSyncExternalStore(subscribe, () => isBlankRowPage(doc));

  if (readOnly || (!blank && !templates.length && !selection && !editor)) return null;

  const choose = async (template?: DatabaseRowTemplate | 'new') => {
    if (inserting || selection) return;
    try {
      const target = capture();

      if (!target) return;
      if (template && (!target.empty || !isBlankRowPage(doc))) return;
      if (template === 'new') return createTemplate(store);
      if (template) {
        setInserting(true);
        const result = await target.apply(template);

        if (result.kind === 'failed') toast.error(result.message);
        if (result.kind !== 'options') return;
      }

      setSelection({ target, templateId: template?.templateId });
    } catch {
      toast.error(
        t('grid.rowTemplate.stale', {
          defaultValue: 'The page or template changed. Close this dialog and try again.',
        })
      );
    } finally {
      setInserting(false);
    }
  };

  return (
    <div className='px-[var(--row-page-inset,96px)] max-sm:px-6'>
      {blank && (
        <div className='-mx-2 flex max-h-56 flex-col overflow-y-auto' data-testid='blank-page-templates'>
          {templates.length > 0 && (
            <span className='px-2 py-1 text-xs font-medium text-text-secondary'>
              {t('grid.rowTemplate.choose', { defaultValue: 'Choose a template' })}
            </span>
          )}
          {templates.map((template) => (
            <Button
              key={template.templateId}
              type='button'
              variant='ghost'
              size='sm'
              className={`${focus} w-full shrink-0 justify-start gap-2 rounded-200 px-2 font-normal text-text-secondary max-sm:h-10`}
              disabled={inserting}
              title={template.name}
              onClick={() => void choose(template)}
            >
              {template.icon ? (
                <span aria-hidden className='w-5 shrink-0 truncate'>
                  {template.icon}
                </span>
              ) : (
                <DocumentIcon aria-hidden className='h-5 w-5 shrink-0 text-icon-secondary' />
              )}
              <span className='truncate'>{template.name}</span>
            </Button>
          ))}
          <Button
            type='button'
            variant='ghost'
            data-testid='blank-page-new-template'
            disabled={inserting || !!selection || !!editor}
            className={`${action} h-8 w-full justify-start gap-2 px-2 text-sm font-normal text-text-action`}
            onClick={() => void choose('new')}
          >
            <PlusIcon aria-hidden className='h-5 w-5' />
            {t('grid.rowTemplate.newTemplate', { defaultValue: 'New template' })}
          </Button>
        </div>
      )}
      {templates.length > 0 && (
        <Button
          variant='ghost'
          size='sm'
          className={`${focus} -ml-2 rounded-200 px-2 text-text-secondary max-sm:h-10`}
          data-testid='apply-template'
          disabled={inserting}
          onClick={() => void choose()}
        >
          <FilePlus2 aria-hidden className='h-5 w-5 text-icon-secondary' />
          {t('grid.rowTemplate.applyTemplate', { defaultValue: 'Apply template' })}
        </Button>
      )}
      {editor}
      {selection && <ApplyDialog {...selection} templates={templates} onClose={() => setSelection(undefined)} />}
    </div>
  );
}

function ApplyDialog({
  target,
  templateId,
  templates,
  onClose,
}: Selection & { templates: DatabaseRowTemplate[]; onClose: () => void }) {
  const { t } = useTranslation();
  const [id, setId] = useState(templateId ?? templates[0]?.templateId ?? '');
  const [replace, setReplace] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [properties, setProperties] = useState(false);
  const [appearance, setAppearance] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const dialogId = useId();
  const cancelButton = useRef<HTMLButtonElement>(null);
  const submitButton = useRef<HTMLButtonElement>(null);
  const wasConfirming = useRef(false);
  const selected = templates.find((template) => template.templateId === id);
  // Older writers may have saved the wrong flag for an inline Flutter paragraph.
  // Decode only the selected archive. The submit path reports any corrupt data.
  const { emptyBody, hasProperties } = useMemo(() => {
    const hasProperties = !!selected && Object.keys(selected.defaultCells).length > 0;

    try {
      const snapshot = decodeTemplateDocumentSnapshot(selected?.documentData);
      const emptyBody = snapshot?.isDocumentEmpty ?? selected?.isDocumentEmpty;

      // A blank page can still carry dynamic dates or people in page metadata.
      if (emptyBody && snapshot && !hasProperties) {
        const source = detachedDocument(fromBase64(snapshot.encodedState));

        try {
          return { emptyBody, hasProperties: Object.keys(variableFields(templatePage(source).data)).length > 0 };
        } finally {
          source.destroy();
        }
      }

      return { emptyBody, hasProperties };
    } catch {
      return { emptyBody: false, hasProperties };
    }
  }, [selected]);
  const hasAppearance =
    !!selected && (!!selected.icon || !!selected.cover || templateDecorationsNeedResolution(selected));
  const nothingToApply = emptyBody && !hasProperties && !hasAppearance;
  const disabled =
    busy ||
    !selected ||
    !!error ||
    (emptyBody && (replace || !((properties && hasProperties) || (appearance && hasAppearance))));

  useLayoutEffect(() => {
    if (confirm) cancelButton.current?.focus();
    else if (wasConfirming.current) submitButton.current?.focus();
    wasConfirming.current = confirm;
  }, [confirm]);

  const apply = async () => {
    if (!selected || disabled) return;
    if (replace && !confirm) return setConfirm(true);
    setBusy(true);
    const result = await target.apply(selected, { properties, appearance, replace });

    if (result.kind === 'applied') return onClose();
    if (result.kind === 'failed') setError(result.message);
    setBusy(false);
    setConfirm(false);
  };

  return (
    <Dialog
      open
      onClose={() => !busy && (confirm ? setConfirm(false) : onClose())}
      aria-labelledby={dialogId}
      aria-describedby={confirm ? dialogId + '-warning' : undefined}
      maxWidth={false}
      slotProps={{
        paper: {
          role: confirm ? 'alertdialog' : 'dialog',
          className: '!m-2 w-[300px] !max-w-[calc(100vw-16px)] !rounded-500 !bg-surface-layer-03 sm:w-[400px]',
        },
      }}
    >
      <div className='min-w-0 px-5 py-4 text-base text-text-primary sm:text-sm [[data-dark-mode=true]_&]:[color-scheme:dark]'>
        <h2 id={dialogId} className='mb-4 text-base font-semibold'>
          {confirm
            ? t('grid.rowTemplate.confirmReplace', { defaultValue: 'Replace the current content?' })
            : t('grid.rowTemplate.applyTemplate', { defaultValue: 'Apply template' })}
        </h2>
        {confirm ? (
          <p id={dialogId + '-warning'}>
            {t('grid.rowTemplate.replaceWarning', { defaultValue: 'All existing blocks on this page will be removed.' })}
          </p>
        ) : (
          <fieldset disabled={busy} className='flex min-w-0 flex-col gap-3'>
            <select
              className='h-8 w-full min-w-0 max-w-full rounded-200 border border-border-primary bg-surface-layer-03 px-2 hover:border-border-primary-hover focus-visible:border-border-theme-thick focus-visible:outline-none max-sm:h-10'
              data-testid='apply-template-source'
              aria-label={t('grid.rowTemplate.template', { defaultValue: 'Template' })}
              value={id}
              onChange={(event) => {
                setId(event.target.value);
                setReplace(false);
                setProperties(false);
                setAppearance(false);
              }}
            >
              {templates.map((item) => (
                <option key={item.templateId} value={item.templateId}>
                  {item.name}
                </option>
              ))}
            </select>
            {!target.empty && (
              <fieldset className='flex min-w-0 flex-wrap gap-4'>
                <legend className='sr-only'>{t('grid.rowTemplate.applyMode', { defaultValue: 'Page content' })}</legend>
                <label className='flex items-center gap-2'>
                  <input
                    type='radio'
                    className={choice}
                    name={dialogId}
                    checked={!replace}
                    onChange={() => setReplace(false)}
                  />
                  {t('grid.rowTemplate.append', { defaultValue: 'Append' })}
                </label>
                <label className='flex items-center gap-2'>
                  <input
                    type='radio'
                    name={dialogId}
                    className={choice}
                    checked={replace}
                    disabled={emptyBody}
                    onChange={() => setReplace(true)}
                  />
                  {t('grid.rowTemplate.replace', { defaultValue: 'Replace' })}
                </label>
              </fieldset>
            )}
            <label className='flex items-center gap-2'>
              <input
                type='checkbox'
                className={choice}
                checked={properties}
                disabled={!hasProperties && emptyBody}
                onChange={(event) => setProperties(event.target.checked)}
              />
              {t('grid.rowTemplate.applyProperties', { defaultValue: 'Apply properties, including the title' })}
            </label>
            <label className='flex items-center gap-2'>
              <input
                type='checkbox'
                className={choice}
                checked={appearance}
                disabled={!hasAppearance && emptyBody}
                onChange={(event) => setAppearance(event.target.checked)}
              />
              {t('grid.rowTemplate.applyAppearance', { defaultValue: 'Apply icon and cover' })}
            </label>
            {nothingToApply && (
              <p role='status' className='text-text-secondary'>
                {t('grid.rowTemplate.nothingToApply', {
                  defaultValue: 'This template has no content, properties, icon or cover to apply.',
                })}
              </p>
            )}
          </fieldset>
        )}
        {error && (
          <div role='alert' className='mt-3 text-text-error'>
            {error}
          </div>
        )}
        <div key={confirm ? 'replace' : 'apply'} className='mt-4 flex flex-wrap justify-end gap-2'>
          <Button
            ref={cancelButton}
            className={action}
            variant='outline'
            disabled={busy}
            onClick={() => (confirm ? setConfirm(false) : onClose())}
          >
            {t('button.cancel')}
          </Button>
          <Button
            ref={submitButton}
            className={action}
            variant={confirm ? 'destructive' : 'default'}
            disabled={disabled}
            loading={busy}
            onClick={() => void apply()}
            data-testid='confirm-apply-template'
          >
            {confirm
              ? t('grid.rowTemplate.replace', { defaultValue: 'Replace' })
              : target.empty && !properties && !appearance
              ? t('grid.rowTemplate.insert', { defaultValue: 'Insert content' })
              : t('button.apply', { defaultValue: 'Apply' })}
          </Button>
        </div>
      </div>
    </Dialog>
  );
}
