import { Dialog } from '@mui/material';
import { ChevronDown, Info, LoaderCircle, Repeat2, X } from 'lucide-react';
import { useCallback, useContext, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { v4 as uuidv4 } from 'uuid';

import { assertAtomicCreationAvailable, captureAtomicCreationOwner } from '@/application/atomic-creation';
import {
  DatabaseContext,
  useDatabase,
  useDatabaseContext,
  useDatabaseView,
  useReadOnly,
} from '@/application/database-yjs';
import { useNewRowDispatch } from '@/application/database-yjs/dispatch';
import { getPrimaryFieldId } from '@/application/database-yjs/selector';
import {
  DatabaseRowTemplate,
  mergeTemplateViewDecorations,
  templateDecorationsNeedResolution,
} from '@/application/database-yjs/template';
import { TemplateDraft, blankTemplateBody } from '@/application/database-yjs/template/draft';
import { templatePreview } from '@/application/database-yjs/template/draft-database';
import { duplicateTemplateArchive } from '@/application/database-yjs/template/duplicate';
import { useDatabaseRowTemplates } from '@/application/database-yjs/template/hooks';
import { freezeTemplate, TemplateScope } from '@/application/database-yjs/template/schedule';
import { getCachedProviderDoc } from '@/application/db';
import { rowDocumentIdFromRowId } from '@/application/row-document/lifecycle';
import { getCachedRowSubDoc } from '@/application/services/js-services/cache';
import type { YjsEditor } from '@/application/slate-yjs';
import { YjsDatabaseKey } from '@/application/types';
import { ReactComponent as ChevronDownIcon } from '@/assets/icons/alt_arrow_down.svg';
import { ReactComponent as CheckCircleFilledIcon } from '@/assets/icons/database-template/check-circle-filled.svg';
import { ReactComponent as CheckCircleOutlinedIcon } from '@/assets/icons/database-template/check-circle-outlined.svg';
import { ReactComponent as MoreIcon } from '@/assets/icons/database-template/details-horizontal.svg';
import { ReactComponent as DocumentIcon } from '@/assets/icons/database-template/document.svg';
import { ReactComponent as DragIcon } from '@/assets/icons/database-template/drag-element.svg';
import { ReactComponent as DuplicateIcon } from '@/assets/icons/database-template/duplicate.svg';
import { ReactComponent as EditIcon } from '@/assets/icons/database-template/edit.svg';
import { ReactComponent as DeleteIcon } from '@/assets/icons/delete.svg';
import { ReactComponent as PlusIcon } from '@/assets/icons/plus.svg';
import { ConfirmModal } from '@/components/_shared/modal/ConfirmModal';
import { DatabaseRowProperties } from '@/components/database/components/database-row';
import DragItem from '@/components/database/components/drag-and-drop/DragItem';
import { DragContext, useDragContextValue } from '@/components/database/components/drag-and-drop/useDragContext';
import DatabaseRowHeader from '@/components/database/components/header/DatabaseRowHeader';
import { Editor } from '@/components/editor';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { getErrorMessage } from '@/utils/errors';
import { Log } from '@/utils/log';

import { TemplateParentContext } from './TemplateParentContext';
import { TemplateRepeatDialog } from './TemplateRepeatDialog';

const TEMPLATE_EDITOR_PAPER_PROPS = {
  className:
    'h-[70vh] max-h-[calc(100dvh-48px)] w-[70vw] min-w-[min(320px,calc(100vw-32px))] !max-w-[calc(100vw-32px)] overflow-hidden overscroll-contain !rounded-[16px] !bg-surface-layer-02 p-0 max-sm:!m-4 max-sm:w-full',
} as const;

function DefaultBadge({ children }: { children: string }) {
  return (
    <span
      className='max-w-full truncate rounded-200 bg-fill-theme-select px-1.5 py-0.5 text-xs text-text-action'
      title={children}
    >
      {children}
    </span>
  );
}

function DatabaseTemplateEditor({
  editing,
  databaseName,
  onClose,
}: {
  editing: TemplateDraft;
  databaseName: string;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const parentContext = useDatabaseContext();
  const ancestor = useContext(TemplateParentContext);
  const editorRef = useRef<YjsEditor | null>(null);
  const titleId = useId();
  const descriptionId = useId();
  const finished = useRef(false);
  const [failed, setFailed] = useState(false);
  const timer = useRef<number>();
  const saveError = t('grid.rowTemplate.syncError', {
    defaultValue: 'Could not save this snapshot. Let the template sync and try again.',
  });
  const parent = useMemo(
    () => ({
      documentId: editing.doc.guid,
      databaseId: editing.databaseId,
      depth: (ancestor?.depth ?? 0) + 1,
      changed: editing.changed,
      draft: editing,
    }),
    [editing, ancestor?.depth]
  );
  const save = useCallback(() => {
    window.clearTimeout(timer.current);
    try {
      editorRef.current?.flushLocalChanges();
      editing.save();
      setFailed(false);
      return true;
    } catch {
      setFailed(true);
      return false;
    }
  }, [editing]);

  useLayoutEffect(() => {
    const unsubscribe = editing.subscribe(() => {
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(save, 350);
    });

    return () => {
      unsubscribe();
      window.clearTimeout(timer.current);
      // A guarded close already saved. An explicit discard must never retry the write.
      if (finished.current) return;
      try {
        editorRef.current?.flushLocalChanges();
        editing.save();
      } catch (error) {
        Log.error('[DatabaseTemplateEditor] Could not save before unmount', error);
        toast.error(saveError);
      }
    };
  }, [editing, save, saveError]);

  const finish = () => {
    finished.current = true;
    window.clearTimeout(timer.current);
    onClose();
  };

  const close = () => {
    if (save()) finish();
  };

  const editorContext = useMemo(
    () => ({
      ...parentContext,
      isDatabaseRowPage: false,
      addPage: editing.addPage,
      openPageModal: undefined,
      deletePage: undefined,
      updatePage: undefined,
      duplicatePage: undefined,
      templateEditingRowId: editing.rowId,
      rowMap: { ...(parentContext.rowMap ?? {}), [editing.rowId]: editing.rowDoc },
      ensureRow: (rowId: string) =>
        rowId === editing.rowId ? Promise.resolve(editing.rowDoc) : parentContext.ensureRow?.(rowId),
    }),
    [editing, parentContext]
  );

  return (
    <Dialog
      open
      maxWidth={false}
      onClose={close}
      aria-labelledby={titleId}
      aria-describedby={descriptionId}
      PaperProps={TEMPLATE_EDITOR_PAPER_PROPS}
    >
      <div className='flex h-full min-h-0 w-full flex-col' data-testid='database-template-editor'>
        <div id={titleId} className='sr-only'>
          {t('grid.rowTemplate.editorTitle', { defaultValue: 'Edit database template' })}
        </div>
        <div id={descriptionId} className='sr-only'>
          {t('grid.rowTemplate.editorDescription', {
            defaultValue: 'Changes to this page and its properties are used when the template creates a new row.',
          })}
        </div>
        <div
          className='flex shrink-0 items-center gap-2 border-b border-border-primary bg-fill-warning-light px-4 py-2 text-sm text-text-primary'
          data-testid='database-template-editor-banner'
        >
          <Info aria-hidden className='h-5 w-5 shrink-0 text-icon-warning-thick' />
          <span className='min-w-0 flex-1 truncate' title={databaseName}>
            {t('grid.rowTemplate.editingTemplateIn', {
              databaseName,
              defaultValue: `You're editing a template in ${databaseName}`,
            })}
          </span>
          <Button
            variant='ghost'
            size='icon-lg'
            className='focus-visible:ring-2 focus-visible:ring-border-theme-thick'
            aria-label={t('button.close', { defaultValue: 'Close' })}
            data-testid='database-template-editor-close'
            onClick={close}
          >
            <X aria-hidden className='h-5 w-5' />
          </Button>
        </div>
        {failed && (
          <div
            role='alert'
            className='flex shrink-0 flex-wrap items-center gap-2 border-b border-border-primary px-4 py-2 text-sm text-text-error'
          >
            <span className='min-w-[12rem] flex-1'>{saveError}</span>
            <Button variant='outline' onClick={finish}>
              {t('grid.rowTemplate.discard', { defaultValue: 'Discard changes' })}
            </Button>
            <Button onClick={close}>{t('button.retry', { defaultValue: 'Retry' })}</Button>
          </div>
        )}
        <TemplateParentContext.Provider value={parent}>
          <DatabaseContext.Provider value={editorContext}>
            <div className='appflowy-scroll-container min-h-0 w-full flex-1 overflow-y-auto pb-10'>
              <div className='mt-6'>
                <DatabaseRowHeader rowId={editing.rowId} templateStyle />
              </div>
              <div className='mt-4 pl-10 pr-[60px] max-sm:px-6'>
                <DatabaseRowProperties rowId={editing.rowId} templateStyle />
              </div>
              <div className='mx-[60px] mt-5 border-t border-border-primary max-sm:mx-6' />
              <div className='mt-2 h-[clamp(260px,45vh,520px)]'>
                <Editor
                  {...editorContext}
                  fullWidth
                  contentPadding='template'
                  workspaceId={parentContext.workspaceId}
                  viewId={editing.doc.guid}
                  doc={editing.doc}
                  canComment={false}
                  onEditorConnected={(editor) => {
                    editorRef.current = editor;
                  }}
                />
              </div>
            </div>
          </DatabaseContext.Provider>
        </TemplateParentContext.Provider>
      </div>
    </Dialog>
  );
}

/**
 * How the split button looks: `default` ("New ▾" in a page toolbar), `compact`
 * (a 24px tall toolbar) or `icon` (a dashboard widget header, WP09 §1.3: a 24
 * tall accent `+ ▾` with a 24×24 `+`, a 1×12 divider and a 20×24 chevron).
 */
export type DatabaseTemplateButtonVariant = 'default' | 'compact' | 'icon';

export function DatabaseTemplateButton({
  databaseName,
  variant: variantProp,
  compact = false,
}: {
  databaseName?: string;
  variant?: DatabaseTemplateButtonVariant;
  /** Alias of `variant='compact'`. */
  compact?: boolean;
}) {
  const variant: DatabaseTemplateButtonVariant = variantProp ?? (compact ? 'compact' : 'default');
  const small = variant !== 'default';
  const iconVariant = variant === 'icon';
  const { t } = useTranslation();
  const viewReadOnly = useReadOnly();
  const database = useDatabase();
  const currentView = useDatabaseView();
  const { activeViewId, canWrite, loadRowDocument, loadViewMeta, workspaceId, databaseDoc } = useDatabaseContext();
  const readOnly = viewReadOnly || canWrite === false;
  const linkedPreview = templatePreview(databaseDoc)?.linked;
  const writableRef = useRef(!readOnly);
  const mountedRef = useRef(true);
  const sourceRef = useRef({ workspaceId, databaseDoc, activeViewId });

  writableRef.current = !readOnly;
  sourceRef.current = { workspaceId, databaseDoc, activeViewId };
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);
  const assertWritable = useCallback(() => {
    if (
      !mountedRef.current ||
      !writableRef.current ||
      sourceRef.current.workspaceId !== workspaceId ||
      sourceRef.current.databaseDoc !== databaseDoc ||
      sourceRef.current.activeViewId !== activeViewId
    )
      throw new Error('The template is no longer writable.');
  }, [workspaceId, databaseDoc, activeViewId]);
  const createNewRow = useNewRowDispatch();
  const [repeatId, setRepeatId] = useState<string | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [editing, setEditing] = useState<TemplateDraft | null>(null);

  useEffect(() => {
    if (!editing) return;
    return () => editing.dispose();
  }, [editing]);
  const [pendingDelete, setPendingDelete] = useState<DatabaseRowTemplate | null>(null);
  const { templates, databaseDefaultId, viewDefaultId, store } = useDatabaseRowTemplates(
    menuOpen || editing !== null || pendingDelete !== null || repeatId !== null,
    activeViewId
  );
  const [templateListElement, setTemplateListElement] = useState<HTMLDivElement | null>(null);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);

  const viewName = databaseName?.trim() || String(currentView?.get(YjsDatabaseKey.name) || 'this view');
  const templateDragData = useMemo(() => templates.map((template) => ({ id: template.templateId })), [templates]);
  const reorderTemplates = useCallback(
    ({
      oldData,
      startIndex,
      finishIndex,
    }: {
      oldData: { id: string }[];
      newData: { id: string }[];
      startIndex: number;
      finishIndex: number;
    }) => {
      const source = oldData[startIndex];
      const target = oldData[finishIndex];

      if (source && target) store.move(source.id, target.id);
    },
    [store]
  );
  const templateDragContext = useDragContextValue({
    data: templateDragData,
    container: templateListElement,
    reorderAction: reorderTemplates,
  });

  const runBusyAction = useCallback(async (fallbackMessage: string, action: () => Promise<unknown>) => {
    if (busyRef.current) return;

    busyRef.current = true;
    setBusy(true);
    try {
      await action();
    } catch (error) {
      Log.error('[DatabaseTemplateButton] action failed', { fallbackMessage, error });
      toast.error(getErrorMessage(error));
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }, []);

  const loadTemplateDocument = useCallback(
    async (template: DatabaseRowTemplate) => {
      return (
        getCachedRowSubDoc(template.docViewId) ??
        getCachedProviderDoc(template.docViewId) ??
        (await loadRowDocument?.(template.docViewId)) ??
        null
      );
    },
    [loadRowDocument]
  );

  const scope = useMemo<TemplateScope>(
    () => ({
      workspaceId,
      database,
      databaseDoc,
      viewId: activeViewId,
      assertCurrent: assertWritable,
      load: loadTemplateDocument,
    }),
    [workspaceId, database, databaseDoc, activeViewId, assertWritable, loadTemplateDocument]
  );

  const prepareArchive = useCallback(
    async (template: DatabaseRowTemplate) => {
      let source = template;

      if (!template.documentData?.length) {
        if (!template.isDocumentEmpty)
          source = await freezeTemplate(scope, template, new AbortController().signal, false);
        if (templateDecorationsNeedResolution(source) && source.docViewId && loadViewMeta) {
          const meta = await loadViewMeta(source.docViewId);

          if (meta) source = mergeTemplateViewDecorations(source, meta);
        }
      }

      assertWritable();
      return source;
    },
    [assertWritable, scope, loadViewMeta]
  );

  const editTemplate = useCallback(
    async (template: DatabaseRowTemplate) => {
      const owner = captureAtomicCreationOwner(workspaceId, assertWritable);
      const source = await prepareArchive(template);

      owner.assertCurrent();
      setEditing(new TemplateDraft(database, source, assertWritable, template));
    },
    [workspaceId, assertWritable, prepareArchive, database]
  );

  const createTemplate = useCallback(async () => {
    assertAtomicCreationAvailable(captureAtomicCreationOwner(workspaceId, assertWritable));
    const templateId = uuidv4();
    const now = Date.now();
    const primaryFieldId = getPrimaryFieldId(database);
    const template = store.upsert({
      templateId,
      documentData: blankTemplateBody(rowDocumentIdFromRowId(templateId)),
      name: t('grid.rowTemplate.newTemplate', { defaultValue: 'New template' }),
      docViewId: rowDocumentIdFromRowId(templateId),
      isDocumentEmpty: true,
      embeddedDatabases: [],
      icon: '',
      cover: '',
      defaultCells: primaryFieldId
        ? {
            [primaryFieldId]: {
              type: 'text',
              value: t('grid.rowTemplate.newTemplate', { defaultValue: 'New template' }),
            },
          }
        : {},
      createdAtMs: now,
      updatedAtMs: now,
    });

    await editTemplate(template);
  }, [database, editTemplate, store, t, workspaceId, assertWritable]);

  const duplicateTemplate = useCallback(
    async (source: DatabaseRowTemplate) => {
      const archived = await prepareArchive(source);
      const templateId = uuidv4();
      const now = Date.now();
      const name = source.name + ' ' + t('grid.rowTemplate.copySuffix', { defaultValue: '(Copy)' });
      const primary = getPrimaryFieldId(database);
      const docViewId = rowDocumentIdFromRowId(templateId);
      const duplicate: DatabaseRowTemplate = {
        ...archived,
        templateId,
        name,
        docViewId,
        defaultCells: {
          ...archived.defaultCells,
          ...(primary ? { [primary]: { type: 'text' as const, value: name } } : {}),
        },
        ...duplicateTemplateArchive(archived, docViewId, database.get(YjsDatabaseKey.id)),
        createdAtMs: now,
        updatedAtMs: now,
      };

      store.upsert(duplicate);
      const following = templates[templates.findIndex((item) => item.templateId === source.templateId) + 1];

      if (following) store.move(templateId, following.templateId);
    },
    [database, prepareArchive, store, t, templates]
  );

  const repeatTemplate = templates.find((item) => item.templateId === repeatId);

  if (readOnly) return null;

  const emptyDefaultLabel =
    viewDefaultId === ''
      ? t('grid.rowTemplate.inheritDefault', { defaultValue: 'Use database default in this view' })
      : t('grid.rowTemplate.emptyDefault', { defaultValue: 'Start blank in this view' });

  return (
    <>
      <div
        aria-busy={busy}
        className={
          iconVariant
            ? 'flex h-6 items-center overflow-hidden rounded-200 bg-dash-accent text-text-on-fill'
            : `flex items-stretch ${small ? 'h-6' : 'h-7'}`
        }
        data-parity-id={iconVariant ? 'dash-widget-tool-new' : undefined}
        data-testid='database-template-split-button'
        data-variant={variant}
        onClick={iconVariant ? (event) => event.stopPropagation() : undefined}
      >
        {iconVariant ? (
          <>
            <Button
              aria-label={t('grid.createView', { defaultValue: 'New' })}
              className='h-6 w-6 shrink-0 rounded-none bg-transparent p-1 text-text-on-fill hover:bg-fill-theme-thick-hover focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-text-on-fill [&_svg]:h-4 [&_svg]:w-4'
              disabled={busy}
              onClick={() =>
                void runBusyAction('Failed to create database row', () =>
                  createNewRow({ tailing: true, openAfterCreate: true })
                )
              }
              data-testid='database-new-row-button'
            >
              {busy ? (
                <LoaderCircle aria-hidden='true' className='h-4 w-4 animate-spin' />
              ) : (
                <PlusIcon aria-hidden='true' data-parity-id='dash-widget-tool-new__icon' />
              )}
            </Button>
            <span aria-hidden='true' className='bg-text-on-fill/30 h-3 w-px shrink-0' />
          </>
        ) : (
          <Button
            className={`${
              small ? 'h-6' : 'h-7'
            } rounded-r-none px-2 text-sm font-normal leading-5 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-text-on-fill`}
            disabled={busy}
            loading={busy}
            onClick={() =>
              void runBusyAction('Failed to create database row', () =>
                createNewRow({ tailing: true, openAfterCreate: true })
              )
            }
            data-testid='database-new-row-button'
          >
            {busy ? <LoaderCircle aria-hidden='true' className='h-4 w-4 animate-spin' /> : null}
            {t('grid.createView', { defaultValue: 'New' })}
          </Button>
        )}
        <DropdownMenu open={menuOpen} onOpenChange={setMenuOpen}>
          {!linkedPreview && (
            <DropdownMenuTrigger asChild>
              <Button
                aria-label={t('grid.rowTemplate.openTemplates', { defaultValue: 'Open database templates' })}
                className={
                  iconVariant
                    ? 'h-6 w-5 shrink-0 rounded-none bg-transparent p-0 text-text-on-fill hover:bg-fill-theme-thick-hover focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-text-on-fill data-[state=open]:bg-fill-theme-thick-hover [&_svg]:h-4 [&_svg]:w-4'
                    : `relative ${
                        small ? 'h-6 w-6' : 'h-7 w-7'
                      } before:bg-text-on-fill/30 rounded-l-none p-0 before:absolute before:left-0 before:top-1/2 before:h-4 before:w-px before:-translate-y-1/2 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-text-on-fill`
                }
                disabled={busy}
                data-testid='database-template-menu-trigger'
              >
                {iconVariant ? (
                  <ChevronDownIcon aria-hidden='true' data-parity-id='dash-widget-tool-new__chevron' />
                ) : (
                  <ChevronDown aria-hidden='true' className='h-4 w-4' />
                )}
              </Button>
            </DropdownMenuTrigger>
          )}
          <DropdownMenuContent
            align='end'
            className='flex max-h-[min(400px,var(--radix-dropdown-menu-content-available-height))] w-[300px] min-w-0 max-w-[calc(100vw-16px)] flex-col overflow-y-auto bg-surface-layer-04'
            data-testid='database-template-menu'
          >
            <DropdownMenuLabel className='shrink-0 truncate leading-4' title={viewName}>
              {t('grid.rowTemplate.templatesFor', {
                databaseName: viewName,
                defaultValue: `Templates for ${viewName}`,
              })}
            </DropdownMenuLabel>
            <DropdownMenuSeparator className='mx-0 my-0 shrink-0' />
            {templates.length === 0 ? (
              <div className='shrink-0 p-4 text-center text-[13px] leading-4 text-text-tertiary'>
                {t('grid.rowTemplate.noTemplatesYet', { defaultValue: 'No templates yet' })}
              </div>
            ) : (
              <DragContext.Provider value={templateDragContext}>
                <div
                  ref={setTemplateListElement}
                  className='min-h-0 overflow-y-auto overscroll-contain'
                  data-testid='database-template-list'
                >
                  {templates.map((template, index) => (
                    <DragItem
                      key={template.templateId}
                      id={template.templateId}
                      className='group min-h-8 items-stretch rounded-300 px-1 focus-within:bg-fill-content-hover hover:bg-fill-content-hover'
                      dragHandleLabel={t('grid.rowTemplate.reorder', {
                        name: template.name,
                        defaultValue: `Reorder ${template.name}`,
                      })}
                      onMoveUp={
                        index > 0 ? () => store.move(template.templateId, templates[index - 1].templateId) : undefined
                      }
                      onMoveDown={
                        index < templates.length - 1
                          ? () => store.move(template.templateId, templates[index + 1].templateId)
                          : undefined
                      }
                      dragIcon={
                        <DragIcon className='h-5 w-5 text-icon-secondary' data-testid='database-template-drag-handle' />
                      }
                    >
                      <div
                        className='flex min-w-0 flex-1 items-stretch'
                        data-testid={`database-template-row-${template.templateId}`}
                      >
                        <DropdownMenuItem
                          className='min-w-0 flex-1 rounded-200 px-1 py-1 text-sm focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-border-theme-thick'
                          onPointerLeave={(event) => {
                            // A left-opening submenu can cover the stationary pointer.
                            // Radix would refocus the parent and immediately close it.
                            const target = event.relatedTarget;

                            if (target instanceof Element && target.closest('[data-slot="dropdown-menu-sub-content"]')) {
                              event.preventDefault();
                            }
                          }}
                          onSelect={() =>
                            void runBusyAction('Failed to create row from template', () =>
                              createNewRow({ templateId: template.templateId, tailing: true, openAfterCreate: true })
                            )
                          }
                          data-testid={`database-template-${template.templateId}`}
                        >
                          <DocumentIcon className='text-icon-secondary' data-testid='database-template-document-icon' />
                          <span className='flex min-w-0 flex-1 flex-col items-start gap-0.5'>
                            <span className='max-w-full truncate' title={template.name}>
                              {template.name}
                            </span>
                            {databaseDefaultId === template.templateId && (
                              <DefaultBadge>
                                {t('grid.rowTemplate.databaseDefaultBadge', { defaultValue: 'Database default' })}
                              </DefaultBadge>
                            )}
                            {viewDefaultId === template.templateId && (
                              <DefaultBadge>
                                {t('grid.rowTemplate.viewDefault', { defaultValue: 'View default' })}
                              </DefaultBadge>
                            )}
                          </span>
                        </DropdownMenuItem>
                        <DropdownMenuSub>
                          <DropdownMenuSubTrigger
                            aria-label={t('grid.rowTemplate.actionsFor', {
                              name: template.name,
                              defaultValue: `Actions for ${template.name}`,
                            })}
                            className='w-8 flex-none justify-center rounded-200 p-0 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-border-theme-thick [&>svg]:hidden'
                            data-testid={`database-template-actions-${template.templateId}`}
                          >
                            <span className='flex h-5 w-5 items-center justify-center text-icon-secondary'>
                              <MoreIcon />
                            </span>
                          </DropdownMenuSubTrigger>
                          <DropdownMenuSubContent className='max-h-[var(--radix-dropdown-menu-content-available-height)] max-w-[260px] overflow-y-auto border border-border-primary bg-surface-layer-04'>
                            <DropdownMenuItem
                              data-testid={`database-template-repeat-${template.templateId}`}
                              onSelect={() => setRepeatId(template.templateId)}
                            >
                              <Repeat2 />
                              {t('grid.rowTemplate.repeating', { defaultValue: 'Repeat' })}
                              <ChevronDown aria-hidden className='ml-auto text-icon-secondary' />
                            </DropdownMenuItem>
                            {activeViewId && (
                              <DropdownMenuItem
                                data-testid={`database-template-view-default-${template.templateId}`}
                                onSelect={() =>
                                  store.setViewDefault(
                                    activeViewId,
                                    viewDefaultId === template.templateId ? undefined : template.templateId
                                  )
                                }
                              >
                                {viewDefaultId === template.templateId ? (
                                  <CheckCircleFilledIcon />
                                ) : (
                                  <CheckCircleOutlinedIcon />
                                )}
                                {viewDefaultId === template.templateId
                                  ? t('grid.rowTemplate.inheritDefault', {
                                      defaultValue: 'Use database default in this view',
                                    })
                                  : t('grid.rowTemplate.forThisView', {
                                      defaultValue: 'Set as default for this view',
                                    })}
                              </DropdownMenuItem>
                            )}
                            <DropdownMenuItem
                              onSelect={() =>
                                store.setDefault(
                                  databaseDefaultId === template.templateId ? undefined : template.templateId
                                )
                              }
                              data-testid={`database-template-default-${template.templateId}`}
                            >
                              {databaseDefaultId === template.templateId ? (
                                <CheckCircleFilledIcon
                                  data-icon-style='filled'
                                  data-testid='database-template-default-icon'
                                />
                              ) : (
                                <CheckCircleOutlinedIcon
                                  data-icon-style='outlined'
                                  data-testid='database-template-default-icon'
                                />
                              )}{' '}
                              {databaseDefaultId === template.templateId
                                ? t('grid.rowTemplate.clearDatabaseDefault', { defaultValue: 'Clear database default' })
                                : t('grid.rowTemplate.databaseDefault', { defaultValue: 'Set as database default' })}
                            </DropdownMenuItem>
                            <DropdownMenuItem
                              onSelect={() =>
                                void runBusyAction('Failed to open database template', () => editTemplate(template))
                              }
                              data-testid={`database-template-edit-${template.templateId}`}
                            >
                              <EditIcon data-testid='database-template-edit-icon' />{' '}
                              {t('button.edit', { defaultValue: 'Edit' })}
                            </DropdownMenuItem>
                            <DropdownMenuItem
                              onSelect={() =>
                                void runBusyAction('Failed to duplicate database template', () =>
                                  duplicateTemplate(template)
                                )
                              }
                              data-testid={`database-template-duplicate-${template.templateId}`}
                            >
                              <DuplicateIcon data-testid='database-template-duplicate-icon' />{' '}
                              {t('button.duplicate', { defaultValue: 'Duplicate' })}
                            </DropdownMenuItem>
                            <DropdownMenuSeparator className='mx-0 my-0' />
                            <DropdownMenuItem
                              variant='destructive'
                              onSelect={() => setPendingDelete(template)}
                              data-testid={`database-template-delete-${template.templateId}`}
                            >
                              <DeleteIcon data-testid='database-template-delete-icon' />{' '}
                              {t('button.delete', { defaultValue: 'Delete' })}
                            </DropdownMenuItem>
                          </DropdownMenuSubContent>
                        </DropdownMenuSub>
                      </div>
                    </DragItem>
                  ))}
                </div>
              </DragContext.Provider>
            )}
            <div className='flex shrink-0 items-stretch gap-1'>
              <DropdownMenuItem
                className='min-w-0 flex-1 gap-2 text-sm'
                onSelect={() =>
                  void runBusyAction('Failed to create empty database row', () =>
                    createNewRow({ skipDefaultTemplate: true, tailing: true, openAfterCreate: true })
                  )
                }
                data-testid='database-template-empty-row'
              >
                <DocumentIcon className='text-icon-secondary' />
                {t('grid.rowTemplate.emptyRow', { defaultValue: 'Empty row' })}
                {viewDefaultId === '' && (
                  <span className='ml-auto flex min-w-0'>
                    <DefaultBadge>{t('grid.rowTemplate.viewDefault', { defaultValue: 'View default' })}</DefaultBadge>
                  </span>
                )}
              </DropdownMenuItem>
              {(templates.length > 0 || viewDefaultId === '') && activeViewId && (
                <DropdownMenuItem
                  className='w-8 shrink-0 justify-center px-0 text-icon-secondary'
                  aria-label={emptyDefaultLabel}
                  title={emptyDefaultLabel}
                  data-testid='database-template-empty-default'
                  onSelect={() => store.setViewDefault(activeViewId, viewDefaultId === '' ? undefined : '')}
                >
                  {viewDefaultId === '' ? <CheckCircleFilledIcon /> : <CheckCircleOutlinedIcon />}
                </DropdownMenuItem>
              )}
            </div>
            <DropdownMenuSeparator className='mx-0 my-0 shrink-0' />
            <DropdownMenuItem
              className='shrink-0 text-sm leading-4 text-text-action'
              onSelect={() => void runBusyAction('Failed to create database template', () => createTemplate())}
              data-testid='database-template-create'
            >
              <PlusIcon data-testid='database-template-create-icon' />{' '}
              {t('grid.rowTemplate.newTemplate', { defaultValue: 'New template' })}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      {repeatTemplate && (
        <TemplateRepeatDialog
          scope={scope}
          name={repeatTemplate.name}
          templateId={repeatTemplate.templateId}
          onClose={() => setRepeatId(null)}
        />
      )}
      {editing ? (
        <DatabaseTemplateEditor editing={editing} databaseName={viewName} onClose={() => setEditing(null)} />
      ) : null}
      <ConfirmModal
        open={pendingDelete !== null}
        onClose={() => setPendingDelete(null)}
        title={t('button.delete', { defaultValue: 'Delete' })}
        description={
          pendingDelete
            ? t('grid.rowTemplate.deleteTemplateConfirmation', {
                templateName: pendingDelete.name,
                defaultValue: `Are you sure you want to delete "${pendingDelete.name}"?`,
              })
            : ''
        }
        cancelText={t('button.cancel', { defaultValue: 'Cancel' })}
        confirmText={t('button.delete', { defaultValue: 'Delete' })}
        onConfirm={() => {
          if (pendingDelete) store.delete(pendingDelete.templateId);
          setPendingDelete(null);
        }}
        dialogTestId='database-template-delete-dialog'
        confirmTestId='database-template-delete-confirm'
      />
    </>
  );
}

export default DatabaseTemplateButton;
