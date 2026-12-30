import { useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { v4 as uuidv4 } from 'uuid';

import { assertAtomicCreationAvailable, captureAtomicCreationOwner } from '@/application/atomic-creation';
import {
  DatabaseContext,
  useDatabase,
  useDatabaseContext,
  useDatabaseView,
  useReadOnly,
} from '@/application/database-yjs/context';
import { getPrimaryFieldId } from '@/application/database-yjs/selector';
import type { DatabaseRowTemplate, DatabaseRowTemplateStore } from '@/application/database-yjs/template';
import { blankTemplateBody, TemplateDraft } from '@/application/database-yjs/template/draft';
import { TemplateDepthError } from '@/application/database-yjs/template/schedule';
import { rowDocumentIdFromRowId } from '@/application/row-document/lifecycle';
import type { YjsEditor } from '@/application/slate-yjs';
import { YjsDatabaseKey } from '@/application/types';
import { loadDatabaseDisplayView } from '@/application/view-utils';
import { ReactComponent as CloseIcon } from '@/assets/icons/close.svg';
import { ReactComponent as InfoIcon } from '@/assets/icons/info.svg';
import { notify } from '@/components/_shared/notify';
import { DatabaseRowProperties } from '@/components/database/components/database-row';
import DatabaseRowHeader from '@/components/database/components/header/DatabaseRowHeader';
import { saveEditedCell } from '@/components/database/utils/save-edited-cell';
import { Editor } from '@/components/editor';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogPortal, DialogTitle } from '@/components/ui/dialog';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { getErrorMessage } from '@/utils/errors';
import { Log } from '@/utils/log';

import { focus, TemplateLabel } from './TemplateChoices';
import { TemplateParentContext } from './TemplateParentContext';

import '@/components/database/row-peek/row-peek.css';

// New templates always get a private document and row. In particular, creating
// one from a blank row must never copy that row's values or apply the template.
export function useDatabaseTemplateEditor(databaseName?: string) {
  const { t } = useTranslation();
  const parent = useContext(TemplateParentContext);
  const viewReadOnly = useReadOnly();
  const database = useDatabase();
  const { activeViewId, canWrite, workspaceId, databaseDoc } = useDatabaseContext();
  const readOnly = viewReadOnly || canWrite === false;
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
  const [editing, setEditing] = useState<TemplateDraft | null>(null);

  useEffect(() => {
    if (!editing) return;
    return () => editing.dispose();
  }, [editing]);

  const openTemplate = useCallback(
    (source: DatabaseRowTemplate, original = source) => {
      assertWritable();
      setEditing(new TemplateDraft(database, source, assertWritable, original));
    },
    [assertWritable, database]
  );

  const insertTemplate = useCallback(
    async (store: DatabaseRowTemplateStore, item: DatabaseRowTemplate) => {
      assertWritable();
      if (!parent?.draft) return store.upsert(item);
      const owner = captureAtomicCreationOwner(workspaceId, assertWritable);

      try {
        return await parent.draft.addChildTemplate(owner, parent.depth, database, item);
      } catch (error) {
        if (!mountedRef.current) return;
        if (!(error instanceof TemplateDepthError)) throw error;
        notify.error(
          t('grid.rowTemplate.nesting', {
            defaultValue: 'Use up to three template levels. A daily template can’t contain another template.',
          })
        );
      }
    },
    [assertWritable, database, parent, t, workspaceId]
  );

  const createTemplate = async (store: DatabaseRowTemplateStore) => {
    if (readOnly || editing) return;
    try {
      assertWritable();
      assertAtomicCreationAvailable(captureAtomicCreationOwner(workspaceId, assertWritable));
      const templateId = uuidv4();
      const docViewId = rowDocumentIdFromRowId(templateId);
      const now = Date.now();
      const primary = getPrimaryFieldId(database);
      const name = t('grid.rowTemplate.newTemplate', { defaultValue: 'New template' });
      const template = await insertTemplate(store, {
        templateId,
        documentData: blankTemplateBody(docViewId),
        name,
        docViewId,
        isDocumentEmpty: true,
        embeddedDatabases: [],
        icon: '',
        cover: '',
        defaultCells: primary ? { [primary]: { type: 'text', value: name } } : {},
        createdAtMs: now,
        updatedAtMs: now,
      });

      if (template) openTemplate(template);
    } catch (error) {
      Log.error('[DatabaseTemplateEditor] Failed to create template', error);
      notify.error(getErrorMessage(error));
    }
  };

  const editor =
    editing && !readOnly ? (
      <DatabaseTemplateEditor editing={editing} databaseName={databaseName} onClose={() => setEditing(null)} />
    ) : null;

  return { assertWritable, readOnly, createTemplate, insertTemplate, openTemplate, editor };
}

function DatabaseTemplateEditor({
  editing,
  databaseName: providedName,
  onClose,
}: {
  editing: TemplateDraft;
  databaseName?: string;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const parentContext = useDatabaseContext();
  const { databasePageId, loadViewMeta } = parentContext;
  const view = useDatabaseView();
  const [loadedName, setLoadedName] = useState<string>();
  const databaseName = providedName || loadedName || String(view?.get(YjsDatabaseKey.name) || 'this view');

  useEffect(() => {
    // The blank row can open in a peek or full page with no mounted database tabs.
    if (providedName || !loadViewMeta || !databasePageId) return;
    let active = true;

    void loadDatabaseDisplayView(databasePageId, loadViewMeta)
      .then((meta) => {
        if (active) setLoadedName(meta?.name);
      })
      .catch(() => {
        // The tab name remains usable when the outline is unavailable offline.
      });

    return () => {
      active = false;
    };
  }, [providedName, databasePageId, loadViewMeta]);

  const ancestor = useContext(TemplateParentContext);
  const editorRef = useRef<YjsEditor | null>(null);
  const backdrop = useRef<HTMLDivElement>(null);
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
        notify.error(saveError);
      }
    };
  }, [editing, save, saveError]);

  const finish = () => {
    finished.current = true;
    window.clearTimeout(timer.current);
    onClose();
  };

  const close = () => {
    saveEditedCell();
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
      modal={false}
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      {/* The document and database fields open their own portals. A modal
          focus lock would intercept their inputs. Only our own backdrop
          should dismiss the draft when a pointer lands outside the panel. */}
      <DialogPortal>
        <div ref={backdrop} aria-hidden className='fixed inset-0 z-50 bg-surface-overlay' />
      </DialogPortal>
      <DialogContent
        onInteractOutside={(event) => {
          if (event.target !== backdrop.current) event.preventDefault();
        }}
        onEscapeKeyDown={(event) => {
          const target = event.target;

          if (
            target instanceof Element &&
            target !== document.body &&
            !target.closest('[data-testid="database-template-editor"], [data-slot="dialog-content"]')
          ) {
            event.preventDefault();
          }
        }}
        showCloseButton={false}
        className='flex h-[70vh] max-h-[calc(100dvh-48px)] w-[70vw] min-w-[min(320px,calc(100vw-32px))] max-w-[calc(100vw-32px)] flex-col overflow-hidden overscroll-contain bg-surface-layer-02 p-0 max-sm:w-full sm:max-w-[calc(100vw-32px)]'
      >
        <div className='flex h-full min-h-0 w-full flex-col' data-testid='database-template-editor'>
          <DialogTitle className='sr-only'>
            {t('grid.rowTemplate.editorTitle', { defaultValue: 'Edit database template' })}
          </DialogTitle>
          <DialogDescription className='sr-only'>
            {t('grid.rowTemplate.editorDescription', {
              defaultValue: 'Changes to this page and its properties are used when the template creates a new row.',
            })}
          </DialogDescription>
          <div
            className='flex shrink-0 items-center gap-2 border-b border-border-primary bg-fill-warning-light px-3 py-1 text-sm font-normal text-text-warning-on-fill'
            data-testid='database-template-editor-banner'
          >
            <InfoIcon aria-hidden className='h-5 w-5 shrink-0 text-icon-warning-thick' />
            <span className='min-w-0 flex-1'>
              <TemplateLabel multiline>
                {t('grid.rowTemplate.editingTemplateIn', {
                  databaseName,
                  defaultValue: `You're editing a template in ${databaseName}`,
                })}
              </TemplateLabel>
            </span>
            <Tooltip delayDuration={500}>
              <TooltipTrigger asChild>
                <Button
                  variant='ghost'
                  size='icon'
                  className={focus}
                  aria-label={t('button.close', { defaultValue: 'Close' })}
                  data-testid='database-template-editor-close'
                  onClick={close}
                >
                  <CloseIcon aria-hidden className='h-5 w-5' />
                </Button>
              </TooltipTrigger>
              <TooltipContent sideOffset={4}>{t('button.close', { defaultValue: 'Close' })}</TooltipContent>
            </Tooltip>
          </div>
          {failed && (
            <div
              role='alert'
              className='flex shrink-0 flex-wrap items-center gap-2 border-b border-border-primary px-4 py-2 text-sm text-text-error'
            >
              <span className='min-w-[12rem] flex-1'>{saveError}</span>
              <Button className={focus} variant='outline' onClick={finish}>
                {t('grid.rowTemplate.discard', { defaultValue: 'Discard my changes' })}
              </Button>
              <Button className={focus} onClick={close}>
                {t('button.retry', { defaultValue: 'Retry' })}
              </Button>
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
      </DialogContent>
    </Dialog>
  );
}
