import { Dialog } from '@mui/material';
import { fromBase64 } from 'lib0/buffer';
import isEqual from 'lodash-es/isEqual';
import { FilePlus2 } from 'lucide-react';
import { type RefObject, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';

import { useDatabase, useDatabaseContext } from '@/application/database-yjs/context';
import { detachedDocument } from '@/application/database-yjs/creation/row-template-graph-data';
import { RowMetaKey } from '@/application/database-yjs/database.type';
import { useUpdateAnyCellDispatch } from '@/application/database-yjs/dispatch/cell';
import { useUpdateRelationCellDispatch } from '@/application/database-yjs/dispatch/relation';
import { useUpdateRowMetaDispatch } from '@/application/database-yjs/dispatch/row';
import { getRelationRowIdsFromCell } from '@/application/database-yjs/relation/cell';
import {
  useDatabaseRowTemplates,
  sanitizeTemplateCells,
  templateCellToRawData,
  mergeTemplateViewDecorations,
  templateDecorationsNeedResolution,
} from '@/application/database-yjs/template';
import { captureTemplateDestination, ChangedPageError } from '@/application/database-yjs/template/apply';
import { copyTemplateViews } from '@/application/database-yjs/template/apply-views';
import {
  decodeTemplateDocumentSnapshot,
  readTemplateDocumentEmptiness,
} from '@/application/database-yjs/template/document';
import { resolveTemplate, templatePage, variableFields } from '@/application/database-yjs/template/variables';
import { getCachedProviderDoc } from '@/application/db';
import { getCachedRowSubDoc } from '@/application/services/js-services/cache';
import type { YjsEditor } from '@/application/slate-yjs';
import { YDatabaseRow, YjsDatabaseKey } from '@/application/types';
import { useCurrentUserOptional } from '@/components/main/app.hooks';
import { Button } from '@/components/ui/button';
import { Log } from '@/utils/log';

import type { Doc } from 'yjs';

interface Props {
  doc: Doc;
  editorRef: RefObject<YjsEditor>;
  row: YDatabaseRow;
  rowId: string;
  documentId: string;
  workspaceId: string;
}
type Destination = ReturnType<typeof captureTemplateDestination>;
const focus = 'focus-visible:ring-2 focus-visible:ring-border-theme-thick';
const action = `${focus} rounded-200 max-sm:h-10 max-sm:rounded-300 max-sm:text-base`;
const choice = `${focus} h-4 w-4 shrink-0 accent-fill-theme-thick`;

export function ApplyTemplate(props: Props) {
  const { t } = useTranslation();
  const { templates } = useDatabaseRowTemplates();
  const [target, setTarget] = useState<Destination>();

  if (!templates.length && !target) return null;
  return (
    <>
      <Button
        variant='ghost'
        size='sm'
        className={`${focus} ml-3 rounded-200 px-2 text-text-secondary max-sm:h-10`}
        data-testid='apply-template'
        onClick={() => {
          const editor = props.editorRef.current;

          if (!editor || editor.readOnly || editor.sharedRoot.doc !== props.doc) return;
          try {
            editor.flushLocalChanges();
            setTarget(captureTemplateDestination(props.doc));
          } catch {
            toast.error(
              t('grid.rowTemplate.stale', {
                defaultValue: 'The page or template changed. Close this dialog and try again.',
              })
            );
          }
        }}
      >
        <FilePlus2 aria-hidden className='h-5 w-5 text-icon-secondary' />
        {t('grid.rowTemplate.applyTemplate', { defaultValue: 'Apply template' })}
      </Button>
      {target && <ApplyDialog {...props} target={target} onClose={() => setTarget(undefined)} />}
    </>
  );
}

function ApplyDialog({
  doc,
  row,
  rowId,
  documentId,
  workspaceId,
  editorRef,
  target,
  onClose,
}: Props & { target: Destination; onClose: () => void }) {
  const { t } = useTranslation();
  const context = useDatabaseContext();
  const database = useDatabase();
  const actor = useCurrentUserOptional();
  const updateCell = useUpdateAnyCellDispatch();
  const updateRelation = useUpdateRelationCellDispatch();
  const updateMeta = useUpdateRowMetaDispatch(rowId);
  const { templates, store } = useDatabaseRowTemplates();
  const [id, setId] = useState(templates[0]?.templateId ?? '');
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
  const active = useRef(false);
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

  const initial = useRef({
    row,
    doc,
    database,
    workspaceId,
    rowId,
    documentId,
    user: actor?.uuid,
    editor: editorRef.current,
    restore: context.databaseDoc.databaseRestoreId,
    version: context.databaseDoc.version,
  });

  useLayoutEffect(() => {
    const start = initial.current;

    active.current =
      start.row === row &&
      start.doc === doc &&
      start.database === database &&
      start.workspaceId === workspaceId &&
      start.user === actor?.uuid &&
      start.rowId === rowId &&
      start.documentId === documentId &&
      !context.readOnly &&
      context.canWrite !== false;
    return () => {
      active.current = false;
    };
  }, [row, doc, database, workspaceId, actor?.uuid, rowId, documentId, context.readOnly, context.canWrite]);

  const apply = async () => {
    if (!selected || disabled) return;
    if (replace && !confirm) return setConfirm(true);
    const assertWritable = () => {
      const editor = editorRef.current;

      if (
        !active.current ||
        !editor ||
        editor !== initial.current.editor ||
        editor.readOnly ||
        editor.sharedRoot.doc !== doc ||
        context.databaseDoc.databaseRestoreId !== initial.current.restore ||
        context.databaseDoc.version !== initial.current.version
      )
        throw new ChangedPageError();
    };

    const assertCurrent = () => {
      assertWritable();
      editorRef.current?.flushLocalChanges();
      target.assertCurrent();
      if (
        !isEqual(
          store.read().templates.find((item) => item.templateId === id),
          selected
        )
      )
        throw new ChangedPageError();
    };

    setBusy(true);
    setError('');
    let started = false;
    const created = new Set<string>();

    try {
      assertCurrent();
      let live;
      const sourceId = selected.docViewId;

      if (!selected.documentData?.length && !selected.isDocumentEmpty) {
        const cached = getCachedRowSubDoc(sourceId) ?? getCachedProviderDoc(sourceId);

        live =
          cached && readTemplateDocumentEmptiness(cached) === false ? cached : await context.loadRowDocument?.(sourceId);
        if (!live || readTemplateDocumentEmptiness(live) !== false) throw new Error('Missing template body');
      }

      const resolved = resolveTemplate(selected, documentId, actor, live ?? undefined);
      let template = resolved.template;

      if (appearance && templateDecorationsNeedResolution(template) && sourceId && context.loadViewMeta) {
        template = mergeTemplateViewDecorations(template, await context.loadViewMeta(sourceId));
      }

      assertCurrent();
      if (resolved.documentState) {
        const source = detachedDocument(resolved.documentState, sourceId);

        try {
          await copyTemplateViews({
            context,
            database,
            source,
            workspaceId,
            rowId,
            documentId,
            template,
            created,
            assertCurrent,
            assertWritable,
            firstBody: Boolean(editorRef.current?.firstBody),
          });
          assertCurrent();
          target.commit(source, replace);
          started = true;
        } finally {
          source.destroy();
        }
      } else if (!template.isDocumentEmpty || (!appearance && !properties) || replace) {
        throw new Error('Missing template content');
      }

      if (properties) {
        const fields = database.get(YjsDatabaseKey.fields);
        const group = {};

        for (const [fieldId, value] of Object.entries(sanitizeTemplateCells(database, template.defaultCells))) {
          assertWritable();
          const type = Number(fields.get(fieldId)?.get(YjsDatabaseKey.type));

          started = true;
          if (value.type === 'relation') {
            const previous = getRelationRowIdsFromCell(row.get(YjsDatabaseKey.cells)?.get(fieldId));

            await updateRelation(rowId, fieldId, {
              insertedRowIds: value.value.filter((id) => !previous.includes(id)),
              removedRowIds: previous.filter((id) => !value.value.includes(id)),
            });
          } else {
            const date =
              value.type === 'date_time'
                ? { includeTime: !!value.includeTime, isRange: false, endTimestamp: '' }
                : undefined;
            const status = await updateCell(
              rowId,
              fieldId,
              templateCellToRawData(value, type),
              { historyGroup: group },
              date
            );

            if (status !== 'written' && status !== 'noop') throw new Error('Property write failed');
          }
        }
      }

      if (appearance) {
        assertWritable();
        started = true;
        if (template.icon !== undefined) updateMeta(RowMetaKey.IconId, template.icon);
        if (template.cover !== undefined) updateMeta(RowMetaKey.CoverId, template.cover);
      }

      onClose();
    } catch (reason) {
      Log.warn('[ApplyTemplate] Failed to apply template', { name: reason instanceof Error ? reason.name : 'unknown' });
      if (!started) await Promise.allSettled([...created].map((id) => context.deletePage?.(id)));
      setError(
        started
          ? t('grid.rowTemplate.partial', {
              defaultValue: 'Some changes were saved. Review the page before trying again.',
            })
          : reason instanceof ChangedPageError
          ? t('grid.rowTemplate.stale', {
              defaultValue: 'The page or template changed. Close this dialog and try again.',
            })
          : t('grid.rowTemplate.applyFailed', {
              defaultValue: 'Could not copy the complete template. Your page is unchanged.',
            })
      );
      setBusy(false);
      setConfirm(false);
    }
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
