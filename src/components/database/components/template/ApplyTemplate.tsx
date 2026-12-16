import { fromBase64 } from 'lib0/buffer';
import { useCallback, useId, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';

import { detachedDocument } from '@/application/database-yjs/creation/row-template-graph-data';
import {
  type DatabaseRowTemplate,
  useDatabaseRowTemplates,
  useHasDatabaseRowTemplates,
  templateDecorationsNeedResolution,
} from '@/application/database-yjs/template';
import { decodeTemplateDocumentSnapshot, isBlankRowPage } from '@/application/database-yjs/template/document';
import { templatePage, variableFields } from '@/application/database-yjs/template/variables';
import { ReactComponent as DocumentIcon } from '@/assets/icons/database-template/document.svg';
import { ReactComponent as PlusIcon } from '@/assets/icons/plus.svg';
import { ReactComponent as TableIcon } from '@/assets/icons/table.svg';
import { notify } from '@/components/_shared/notify';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog';

import { useDatabaseTemplateEditor } from './DatabaseTemplateEditor';
import {
  focus,
  rowFocus,
  TemplateChoiceField,
  templateDialogAction,
  TemplateLabel,
  TemplateSelect,
} from './TemplateChoices';
import { useTemplateDestination, type TemplateDestination, type TemplatePage } from './useTemplateDestination';

interface Selection {
  target: TemplateDestination;
  trigger: HTMLButtonElement;
  templateId?: string;
}

export function ApplyTemplate(props: TemplatePage) {
  const { t } = useTranslation();
  const { createTemplate, editor, readOnly } = useDatabaseTemplateEditor();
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

  const needList = blank || !!selection;
  const { templates, store } = useDatabaseRowTemplates(needList);
  const hasRecords = useHasDatabaseRowTemplates(!needList);
  const showApply = needList ? templates.length > 0 : hasRecords;
  const capture = useTemplateDestination(props, store);

  if (readOnly || (!blank && !showApply && !selection && !editor)) return null;

  const choose = async (trigger: HTMLButtonElement, template?: DatabaseRowTemplate | 'new') => {
    if (inserting || selection) return;
    try {
      const target = capture();

      if (!target) return;
      if (template && (!target.empty || !isBlankRowPage(doc))) return;
      if (template === 'new') return createTemplate(store);
      if (template) {
        setInserting(true);
        const result = await target.apply(template);

        if (result.kind === 'failed') notify.error(result.message);
        if (result.kind !== 'options') return;
      }

      setSelection({ target, trigger, templateId: template?.templateId });
    } catch {
      notify.error(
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
        <div className='-mx-2 flex flex-col' data-testid='blank-page-templates'>
          {templates.length > 0 && (
            <>
              <span className='px-2 py-1.5 text-xs font-normal text-text-secondary'>
                {t('grid.rowTemplate.choose', { defaultValue: 'Choose a template' })}
              </span>
              <div className='max-h-36 overflow-y-auto overscroll-contain'>
                {templates.map((template) => (
                  <Button
                    key={template.templateId}
                    type='button'
                    variant='ghost'
                    size='sm'
                    className={`${rowFocus} h-8 w-full justify-start gap-2 rounded-200 px-2 font-normal text-text-secondary max-sm:h-10`}
                    disabled={inserting}
                    aria-label={t('button.apply', { defaultValue: 'Apply' }) + ' ' + template.name}
                    onClick={(event) => void choose(event.currentTarget, template)}
                  >
                    {template.icon ? (
                      <span aria-hidden className='w-5 shrink-0 truncate'>
                        {template.icon}
                      </span>
                    ) : (
                      <DocumentIcon aria-hidden className='h-5 w-5 shrink-0 text-icon-secondary' />
                    )}
                    <TemplateLabel>{template.name}</TemplateLabel>
                  </Button>
                ))}
              </div>
            </>
          )}
          <Button
            type='button'
            variant='ghost'
            data-testid='blank-page-new-template'
            disabled={inserting || !!selection || !!editor}
            className={`${rowFocus} h-8 w-full justify-start gap-2 px-2 text-sm font-normal text-text-action max-sm:h-10`}
            onClick={(event) => void choose(event.currentTarget, 'new')}
          >
            <PlusIcon aria-hidden className='h-5 w-5 text-icon-info-thick' />
            {t('grid.rowTemplate.newTemplate', { defaultValue: 'New template' })}
          </Button>
        </div>
      )}
      {showApply && (
        <Button
          variant='ghost'
          size='sm'
          className={`${focus} -ml-2 h-8 rounded-200 px-2 max-sm:h-10`}
          data-testid='apply-template'
          disabled={inserting}
          onClick={(event) => void choose(event.currentTarget)}
        >
          <TableIcon aria-hidden className='h-5 w-5 text-icon-secondary' />
          {t('grid.rowTemplate.applyTemplate', { defaultValue: 'Apply template' })}
        </Button>
      )}
      {editor}
      {selection && <ApplyDialog {...selection} templates={templates} onClose={() => setSelection(undefined)} />}
    </div>
  );
}

function ApplyDialog({
  trigger,
  target,
  templateId,
  templates,
  onClose,
}: Selection & { templates: DatabaseRowTemplate[]; onClose: () => void }) {
  const { t } = useTranslation();
  // RowPeekSurface moves this element when resizing. A body portal becomes
  // hidden from assistive technology when the centered row dialog opens.
  const [container] = useState(() => trigger.closest<HTMLElement>('.row-peek'));
  const [id, setId] = useState(templateId ?? templates[0]?.templateId ?? '');
  // Keep the exact revision the user chose. A synced edit while this warning is
  // visible must reach the destination's stale-source check with the old value.
  const [replacement, setReplacement] = useState<DatabaseRowTemplate>();
  const confirm = replacement !== undefined;
  const [properties, setProperties] = useState(false);
  const [appearance, setAppearance] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const dialogId = useId();
  const cancelButton = useRef<HTMLButtonElement>(null);
  const replaceButton = useRef<HTMLButtonElement>(null);
  const wasConfirming = useRef(false);
  const selected = replacement ?? templates.find((template) => template.templateId === id);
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
  const canReplace = !target.empty && !emptyBody;
  const actions = canReplace && !confirm ? `${templateDialogAction} sm:min-w-0 sm:px-2` : templateDialogAction;
  const disabled =
    busy ||
    !selected ||
    !!error ||
    (emptyBody && (confirm || !((properties && hasProperties) || (appearance && hasAppearance))));

  useLayoutEffect(() => {
    if (confirm) cancelButton.current?.focus();
    else if (wasConfirming.current) replaceButton.current?.focus();
    wasConfirming.current = confirm;
  }, [confirm]);

  const apply = async () => {
    if (!selected || disabled) return;
    setBusy(true);
    const result = await target.apply(selected, { properties, appearance, replace: confirm });

    if (result.kind === 'applied') return onClose();
    if (result.kind === 'failed') setError(result.message);
    setBusy(false);
    setReplacement(undefined);
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) {
          if (confirm) setReplacement(undefined);
          else onClose();
        }
      }}
    >
      <DialogContent
        container={container}
        onCloseAutoFocus={(event) => {
          if (!trigger.isConnected) return;
          event.preventDefault();
          trigger.focus({ preventScroll: true });
        }}
        size='sm'
        showCloseButton={!busy}
        closeLabel={t('button.close', { defaultValue: 'Close' })}
        closeButtonClassName={`${focus} h-6 w-6 [&_svg]:h-4 [&_svg]:w-4`}
        role={confirm ? 'alertdialog' : 'dialog'}
        aria-describedby={confirm ? dialogId + '-warning' : undefined}
        className='flex max-h-[calc(100dvh-1rem)] min-w-0 flex-col text-base text-text-primary transition-none sm:text-sm'
      >
        <DialogTitle className='mb-4 shrink-0 pr-10'>
          {confirm
            ? t('grid.rowTemplate.confirmReplace', { defaultValue: 'Replace this page’s content?' })
            : t('grid.rowTemplate.applyTemplate', { defaultValue: 'Apply template' })}
        </DialogTitle>
        <div className='-mx-1 min-h-0 overflow-y-auto px-1'>
          {confirm ? (
            <p id={dialogId + '-warning'}>
              {t('grid.rowTemplate.replaceWarning', {
                defaultValue:
                  'The template will replace all current blocks in this row. Other changes are limited to the options you selected.',
              })}
            </p>
          ) : (
            <fieldset disabled={busy} className='flex min-w-0 flex-col gap-3'>
              <TemplateSelect
                testId='apply-template-source'
                label={t('grid.rowTemplate.template', { defaultValue: 'Template' })}
                showLabel={false}
                value={id}
                disabled={busy}
                choices={templates.map((item) => ({ value: item.templateId, label: item.name }))}
                onChange={(value) => {
                  if (value === id) return;
                  setId(value);
                  setProperties(false);
                  setAppearance(false);
                }}
              />
              <div>
                <TemplateChoiceField
                  checked={properties}
                  disabled={!hasProperties && emptyBody}
                  onChange={setProperties}
                  descriptionId={properties ? dialogId + '-properties' : undefined}
                >
                  {t('grid.rowTemplate.applyProperties', { defaultValue: 'Apply saved properties' })}
                </TemplateChoiceField>
                {properties && (
                  <p id={dialogId + '-properties'} className='mt-1 ps-7 text-xs text-text-secondary'>
                    {t('grid.rowTemplate.overwriteWarning', {
                      defaultValue:
                        'Saved properties include the title. Matching values on this row will be overwritten.',
                    })}
                  </p>
                )}
              </div>
              <TemplateChoiceField checked={appearance} disabled={!hasAppearance && emptyBody} onChange={setAppearance}>
                {t('grid.rowTemplate.applyAppearance', { defaultValue: 'Apply icon and cover' })}
              </TemplateChoiceField>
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
        </div>
        <div
          key={confirm ? 'replace' : 'apply'}
          className='mt-4 flex shrink-0 flex-col justify-end gap-2 sm:flex-row sm:flex-wrap'
        >
          {!confirm && canReplace && (
            <Button
              ref={replaceButton}
              className={actions}
              variant='destructive-outline'
              disabled={disabled}
              onClick={() => setReplacement(selected)}
            >
              {t('grid.rowTemplate.replace', { defaultValue: 'Replace content' })}
            </Button>
          )}
          <Button
            ref={cancelButton}
            className={actions}
            variant='outline'
            disabled={busy}
            onClick={() => (confirm ? setReplacement(undefined) : onClose())}
          >
            {t('button.cancel')}
          </Button>
          <Button
            className={actions}
            variant={confirm ? 'destructive' : 'default'}
            disabled={disabled}
            loading={busy}
            onClick={() => void apply()}
            data-testid='confirm-apply-template'
          >
            {confirm
              ? t('grid.rowTemplate.replace', { defaultValue: 'Replace content' })
              : canReplace
              ? t('grid.rowTemplate.append', { defaultValue: 'Append content' })
              : target.empty && !properties && !appearance
              ? t('grid.rowTemplate.insert', { defaultValue: 'Insert content' })
              : t('button.apply', { defaultValue: 'Apply' })}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
