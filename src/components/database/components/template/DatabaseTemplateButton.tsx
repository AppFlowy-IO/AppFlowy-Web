import { Dialog } from '@mui/material';
import { ChevronDown, LoaderCircle, Repeat2 } from 'lucide-react';
import { useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { v4 as uuidv4 } from 'uuid';
import * as Y from 'yjs';

import { assertAtomicCreationAvailable, captureAtomicCreationOwner } from '@/application/atomic-creation';
import {
  DatabaseContext,
  useCreateRow,
  useDatabase,
  useDatabaseContext,
  useDatabaseView,
  useDocGuid,
  useReadOnly,
} from '@/application/database-yjs';
import { useNewRowDispatch } from '@/application/database-yjs/dispatch';
import { getRowKey } from '@/application/database-yjs/row_meta';
import { getPrimaryFieldId } from '@/application/database-yjs/selector';
import {
  DatabaseRowTemplate,
  initializeTemplateSourceRow,
  mergeTemplateViewDecorations,
  templateDecorationsNeedResolution,
  templateCoverToViewCover,
  updateTemplateFromSourceRow,
} from '@/application/database-yjs/template';
import {
  decodeTemplateDocumentSnapshot,
  encodeTemplateDocument,
  readTemplateDocumentEmptiness,
} from '@/application/database-yjs/template/document';
import { freezeTemplate, TemplateScope } from '@/application/database-yjs/template/schedule';
import { useDatabaseRowTemplates } from '@/application/database-yjs/template/hooks';
import { materializeTemplateSource } from '@/application/database-yjs/template/materialize';
import { getCachedProviderDoc } from '@/application/db';
import { getRowDocumentSourceFromView, rowDocumentIdFromRowId } from '@/application/row-document/lifecycle';
import { ensureAtomicTemplateDocument } from '@/application/row-document/template-document';
import { getCachedRowSubDoc } from '@/application/services/js-services/cache';
import { ViewIconType, YDoc, YjsDatabaseKey, YjsEditorKey } from '@/application/types';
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
import { DatabaseRowProperties, RowSubDocument } from '@/components/database/components/database-row';
import DragItem from '@/components/database/components/drag-and-drop/DragItem';
import { DragContext, useDragContextValue } from '@/components/database/components/drag-and-drop/useDragContext';
import DatabaseRowHeader from '@/components/database/components/header/DatabaseRowHeader';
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

type EditingTemplate = {
  wasFrozen: boolean;
  templateId: string;
  rowId: string;
  rowDoc: YDoc;
};

const TEMPLATE_EDITOR_PAPER_PROPS = {
  className:
    'block h-[70vh] max-h-[calc(100vh-48px)] w-[70vw] min-w-[320px] !max-w-[calc(100vw-80px)] overflow-hidden overscroll-contain !rounded-[16px] bg-surface-primary p-0',
} as const;

function DatabaseTemplateEditor({
  editing,
  template,
  databaseName,
  scope,
  onClose,
  onSave,
}: {
  editing: EditingTemplate;
  template: DatabaseRowTemplate;
  databaseName: string;
  scope: TemplateScope;
  onClose: (template: DatabaseRowTemplate) => void;
  onSave: (template: DatabaseRowTemplate) => DatabaseRowTemplate;
}) {
  const { t } = useTranslation();
  const parentContext = useDatabaseContext();
  const database = useDatabase();
  const ancestor = useContext(TemplateParentContext);
  const needsArchive = useRef(false);
  const editorDocument = useRef<Y.Doc>();
  const [archiving, setArchiving] = useState(false);
  const [failed, setFailed] = useState(false);
  const closing = useRef<AbortController>();
  const parent = useMemo(
    () => ({
      documentId: template.docViewId,
      databaseId: database.get(YjsDatabaseKey.id),
      depth: (ancestor?.depth ?? 0) + 1,
      changed: () => {
        needsArchive.current = true;
      },
      loaded: (doc: Y.Doc) => {
        editorDocument.current = doc;
      },
    }),
    [database, template.docViewId, ancestor?.depth]
  );

  useEffect(() => () => closing.current?.abort(), []);
  const saveTimer = useRef<number>();
  const hasPendingSave = useRef(false);
  const pendingDocumentMetaFlushRef = useRef<(() => void) | null>(null);
  const templateRef = useRef(template);
  const onSaveRef = useRef(onSave);

  useLayoutEffect(() => {
    templateRef.current = template;
    onSaveRef.current = onSave;
  }, [onSave, template]);

  const save = useCallback(() => {
    window.clearTimeout(saveTimer.current);
    saveTimer.current = undefined;
    hasPendingSave.current = false;
    const template = templateRef.current;
    const updated = updateTemplateFromSourceRow(template, editing.rowDoc, database);
    const document = getCachedRowSubDoc(template.docViewId) ?? getCachedProviderDoc(template.docViewId);
    const isDocumentEmpty = document ? readTemplateDocumentEmptiness(document) : undefined;
    const savedTemplate = onSaveRef.current(isDocumentEmpty === undefined ? updated : { ...updated, isDocumentEmpty });

    templateRef.current = savedTemplate;
    return savedTemplate;
  }, [database, editing.rowDoc]);

  const flushPendingSave = useCallback(() => {
    return hasPendingSave.current ? save() : templateRef.current;
  }, [save]);

  const flushPendingTemplateChanges = useCallback(() => {
    // The document editor derives IsDocumentEmpty asynchronously from Slate.
    // Flush that child state before taking the final row/template snapshot.
    pendingDocumentMetaFlushRef.current?.();
    return flushPendingSave();
  }, [flushPendingSave]);

  const registerPendingDocumentMetaFlush = useCallback((flush: (() => void) | null) => {
    pendingDocumentMetaFlushRef.current = flush;
  }, []);

  const close = useCallback(() => {
    if (closing.current) return;
    const savedTemplate = flushPendingTemplateChanges();
    const done = (saved: DatabaseRowTemplate) => {
      ancestor?.changed();
      onClose(saved);
    };

    if (!needsArchive.current && !(editing.wasFrozen && editorDocument.current)) return done(savedTemplate);
    const controller = new AbortController();

    closing.current = controller;
    setArchiving(true);
    setFailed(false);
    void freezeTemplate(scope, savedTemplate, controller.signal, editorDocument.current)
      .then(done)
      .catch(() => {
        if (controller.signal.aborted) return;
        closing.current = undefined;
        setArchiving(false);
        setFailed(true);
      });
  }, [ancestor, editing.wasFrozen, flushPendingTemplateChanges, onClose, scope]);

  useEffect(() => {
    const root = editing.rowDoc.getMap(YjsEditorKey.data_section);
    const row = root.get(YjsEditorKey.database_row) as Y.Map<unknown> | undefined;
    const meta = root.get(YjsEditorKey.meta) as Y.Map<unknown> | undefined;

    if (!row || !meta) return;

    const onChange = () => {
      window.clearTimeout(saveTimer.current);
      hasPendingSave.current = true;
      saveTimer.current = window.setTimeout(save, 250);
    };

    row.observeDeep(onChange);
    meta.observe(onChange);
    return () => {
      pendingDocumentMetaFlushRef.current?.();
      row.unobserveDeep(onChange);
      meta.unobserve(onChange);
      flushPendingSave();
    };
  }, [editing.rowDoc, flushPendingSave, save]);

  const editorContext = useMemo(
    () => ({
      ...parentContext,
      isDatabaseRowPage: false,
      templateEditingRowId: editing.rowId,
      rowMap: { ...(parentContext.rowMap ?? {}), [editing.rowId]: editing.rowDoc },
      ensureRow: (rowId: string) =>
        rowId === editing.rowId ? Promise.resolve(editing.rowDoc) : parentContext.ensureRow?.(rowId),
    }),
    [editing.rowDoc, editing.rowId, parentContext]
  );

  return (
    <Dialog
      open
      maxWidth={false}
      onClose={close}
      aria-labelledby='database-template-editor-title'
      aria-describedby='database-template-editor-description'
      PaperProps={TEMPLATE_EDITOR_PAPER_PROPS}
    >
      <div className='h-full w-full' data-testid='database-template-editor'>
        <div id='database-template-editor-title' className='sr-only'>
          Edit database template
        </div>
        <div id='database-template-editor-description' className='sr-only'>
          Changes to this page and its properties are used when the template creates a new row.
        </div>
        <TemplateParentContext.Provider value={parent}>
          <DatabaseContext.Provider value={editorContext}>
            <div className='appflowy-scroll-container h-full w-full overflow-y-auto pb-10'>
              <div
                className='border-b border-[#F5A623]/40 bg-[#F5A623]/20 px-3 py-4 text-sm font-normal text-text-primary'
                data-testid='database-template-editor-banner'
              >
                {t('grid.rowTemplate.editingTemplateIn', {
                  databaseName,
                  defaultValue: `You're editing a template in ${databaseName}`,
                })}
              </div>
              {archiving && (
                <div role='status' className='px-4 py-2 text-sm'>
                  {t('grid.rowTemplate.saving', { defaultValue: 'Saving template…' })}
                </div>
              )}
              {failed && (
                <div role='alert' className='flex items-center gap-3 px-4 py-2 text-sm text-text-error'>
                  {t('grid.rowTemplate.syncError', {
                    defaultValue: 'Could not save this snapshot. Let the template sync and try again.',
                  })}
                  <Button onClick={close}>{t('button.retry')}</Button>
                  <Button variant='outline' onClick={() => onClose(templateRef.current)}>
                    {t('button.close', { defaultValue: 'Close' })}
                  </Button>
                </div>
              )}
              <div className='mt-6'>
                <DatabaseRowHeader rowId={editing.rowId} templateStyle />
              </div>
              <div className='mt-4 pl-10 pr-[60px] max-sm:px-6'>
                <DatabaseRowProperties rowId={editing.rowId} templateStyle />
              </div>
              <div className='mx-[60px] mt-5 border-t border-border-primary max-sm:mx-6' />
              <div className='mt-2 h-[clamp(260px,45vh,520px)]'>
                <RowSubDocument
                  rowId={editing.rowId}
                  contentPadding='template'
                  onRegisterPendingMetaFlush={registerPendingDocumentMetaFlush}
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
  variant: variantProp,
  compact = false,
}: {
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
  const {
    activeViewId,
    canWrite,
    createRowDocument,
    duplicateRowDocument,
    loadRowDocument,
    loadViewMeta,
    updatePage,
    workspaceId,
    databaseDoc,
    checkIfRowDocumentExists,
  } = useDatabaseContext();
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
  const createRow = useCreateRow();
  const guid = useDocGuid();
  const createNewRow = useNewRowDispatch();
  const [repeatId, setRepeatId] = useState<string | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [editing, setEditing] = useState<EditingTemplate | null>(null);
  const [pendingDelete, setPendingDelete] = useState<DatabaseRowTemplate | null>(null);
  const { templates, defaultTemplateId, databaseDefaultId, viewDefaultId, store } = useDatabaseRowTemplates(
    menuOpen || editing !== null || pendingDelete !== null || repeatId !== null,
    activeViewId
  );
  const [templateListElement, setTemplateListElement] = useState<HTMLDivElement | null>(null);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const databaseId = database.get(YjsDatabaseKey.id);
  const viewName = String(currentView?.get(YjsDatabaseKey.name) || 'this view');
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

  const registerSource = useCallback(
    async (templateId: string) => {
      await createRowDocument?.(rowDocumentIdFromRowId(templateId), {
        database_id: databaseId,
        database_view_id: activeViewId,
        row_id: templateId,
      });
    },
    [activeViewId, createRowDocument, databaseId]
  );

  const ensureTemplateRow = useCallback(
    async (template: DatabaseRowTemplate, assertCurrent = assertWritable, rowId = template.templateId) => {
      assertCurrent();
      if (!createRow) throw new Error('No createRow function');

      const rowDoc = await createRow(getRowKey(guid, rowId));

      assertCurrent();
      const root = rowDoc.getMap(YjsEditorKey.data_section);

      if (!root.has(YjsEditorKey.database_row)) {
        initializeTemplateSourceRow(rowDoc, database, { ...template, templateId: rowId });
      }

      return rowDoc;
    },
    [createRow, database, guid, assertWritable]
  );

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

  const templateSourceRowId = useCallback(
    async (template: DatabaseRowTemplate) => {
      if (
        !template.docViewId ||
        template.docViewId === rowDocumentIdFromRowId(template.templateId) ||
        template.documentData?.length ||
        template.embeddedDatabases.length ||
        !loadViewMeta
      ) return template.templateId;

      const source = getRowDocumentSourceFromView(await loadViewMeta(template.docViewId));

      // The server's document-source metadata owns this identity. Template registry IDs remain
      // stable when an archived Desktop edit needs a new hidden Web backing document.
      if (source && source.database_id === databaseId && rowDocumentIdFromRowId(source.row_id) === template.docViewId) {
        return source.row_id;
      }

      return template.templateId;
    },
    [databaseId, loadViewMeta]
  );

  const migrateSnapshotBackedTemplate = useCallback(
    async (template: DatabaseRowTemplate, assertCurrent = assertWritable) => {
      const sourceRowId = await templateSourceRowId(template);
      const hasPersistedSnapshot = (template.documentData?.length ?? 0) > 0 || template.embeddedDatabases.length > 0;

      assertCurrent();
      if (template.docViewId === rowDocumentIdFromRowId(sourceRowId) && !hasPersistedSnapshot) {
        // The row-document editor creates the orphan view when it mounts. The
        // server source only has to be registered synchronously immediately
        // before a duplication request.
        return { template, rowId: sourceRowId, rowDoc: await ensureTemplateRow(template, assertCurrent, sourceRowId) };
      }

      const snapshot = decodeTemplateDocumentSnapshot(template.documentData);
      const sourceTemplate = snapshot ? { ...template, isDocumentEmpty: snapshot.isDocumentEmpty } : template;
      // A previous Web editor may already own the old destination. Deep-copy into a fresh
      // hidden source, and switch the registry pointer only after the copy succeeds.
      const targetRowId = uuidv4();
      const targetDocumentId = rowDocumentIdFromRowId(targetRowId);
      const publish = (targetRowDoc: YDoc) => {
        assertCurrent();
        const migrated = store.upsert({
          ...updateTemplateFromSourceRow(template, targetRowDoc, database),
          docViewId: targetDocumentId,
          documentData: undefined,
          embeddedDatabases: [],
        });

        return { template: migrated, rowId: targetRowId, rowDoc: targetRowDoc };
      };

      if (sourceTemplate.isDocumentEmpty && !snapshot) {
        return publish(await ensureTemplateRow(sourceTemplate, assertCurrent, targetRowId));
      }

      const sourceDocument = snapshot ? null : await loadTemplateDocument(sourceTemplate);
      const encodedState =
        snapshot?.encodedState ?? (sourceDocument ? encodeTemplateDocument(sourceDocument) : undefined);

      if (!encodedState) {
        throw new Error('Template document is unavailable for live editing');
      }

      if (sourceTemplate.embeddedDatabases.length) {
        const rowDoc = await materializeTemplateSource({
          workspaceId, databaseDoc, database, sourceViewId: activeViewId,
          guid, rowId: targetRowId, template: sourceTemplate, encodedState, assertCurrent,
          registerRow: () => ensureTemplateRow(sourceTemplate, assertCurrent, targetRowId),
        });

        return publish(rowDoc);
      }

      if (!duplicateRowDocument) throw new Error('Template document duplication is unavailable');
      const targetRowDoc = await ensureTemplateRow(sourceTemplate, assertCurrent, targetRowId);

      initializeTemplateSourceRow(targetRowDoc, database, { ...sourceTemplate, templateId: targetRowId });
      const stagingId = uuidv4();
      const stagingTemplate: DatabaseRowTemplate = {
        ...sourceTemplate,
        templateId: stagingId,
        name: '',
        docViewId: rowDocumentIdFromRowId(stagingId),
      };
      const stagingRowDoc = await ensureTemplateRow(stagingTemplate, assertCurrent);

      assertCurrent();
      initializeTemplateSourceRow(stagingRowDoc, database, stagingTemplate);
      // Text-only legacy snapshots use a temporary live source for the duplication API.
      store.upsertTransientMigrationSource(stagingTemplate);
      try {
        await duplicateRowDocument(databaseId, stagingId, targetRowId, encodedState, () =>
          registerSource(stagingId)
        );
      } finally {
        store.deleteTransientMigrationSource(stagingId);
      }

      return publish(targetRowDoc);
    },
    [activeViewId, assertWritable, database, databaseDoc, databaseId, duplicateRowDocument, ensureTemplateRow, guid, loadTemplateDocument, registerSource, store, templateSourceRowId, workspaceId]
  );

  const editTemplate = useCallback(
    async (template: DatabaseRowTemplate) => {
      const owner = captureAtomicCreationOwner(workspaceId, assertWritable);
      let editableTemplate = template;

      if (templateDecorationsNeedResolution(template) && template.docViewId && loadViewMeta) {
        try {
          editableTemplate = mergeTemplateViewDecorations(template, await loadViewMeta(template.docViewId));
        } catch (error) {
          Log.warn('[DatabaseTemplateButton] failed to resolve template view decorations', {
            templateId: template.templateId,
            error,
          });
        }
      }

      owner.assertCurrent();
      const { template: migrated, rowDoc, rowId } = await migrateSnapshotBackedTemplate(editableTemplate, owner.assertCurrent);

      owner.assertCurrent();
      if (migrated !== template && (migrated.icon !== template.icon || migrated.cover !== template.cover)) {
        store.upsert(migrated);
      }

      if (!checkIfRowDocumentExists) throw new Error('Template document creation is unavailable.');
      await ensureAtomicTemplateDocument({
        workspaceId,
        documentId: migrated.docViewId,
        databaseDoc,
        rowDoc,
        name: '',
        source: { database_id: databaseId, database_view_id: activeViewId, row_id: rowId },
        assertWritable: owner.assertCurrent,
        exists: checkIfRowDocumentExists,
      });
      owner.assertCurrent();
      setEditing({ templateId: template.templateId, rowId, rowDoc, wasFrozen: Boolean(template.documentData?.length) });
    },
    [
      loadViewMeta,
      migrateSnapshotBackedTemplate,
      store,
      workspaceId,
      databaseDoc,
      databaseId,
      activeViewId,
      assertWritable,
      checkIfRowDocumentExists,
    ]
  );

  const createTemplate = useCallback(async () => {
    assertAtomicCreationAvailable(captureAtomicCreationOwner(workspaceId, assertWritable));
    const templateId = uuidv4();
    const now = Date.now();
    const primaryFieldId = getPrimaryFieldId(database);
    const template = store.upsert({
      templateId,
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

  const syncTemplateViewMetadata = useCallback(
    async (template: DatabaseRowTemplate) => {
      try {
        const existingView = await loadViewMeta?.(template.docViewId).catch(() => null);

        await updatePage?.(template.docViewId, {
          name: template.name,
          icon: { ty: ViewIconType.Emoji, value: template.icon ?? '' },
          extra: {
            ...(existingView?.extra ?? {}),
            cover: templateCoverToViewCover(template.cover),
            database_row_template: true,
            database_view_id: activeViewId,
            template_id: template.templateId,
          },
        });
      } catch (error) {
        Log.warn('[DatabaseTemplateButton] failed to sync template view metadata', {
          templateId: template.templateId,
          error,
        });
      }
    },
    [activeViewId, loadViewMeta, updatePage]
  );

  const duplicateTemplate = useCallback(
    async (source: DatabaseRowTemplate) => {
      const preparedSource = store.prepareForRowCreation(source.templateId) ?? source;
      const snapshot = decodeTemplateDocumentSnapshot(preparedSource.documentData);
      const sourceTemplate = snapshot
        ? { ...preparedSource, isDocumentEmpty: snapshot.isDocumentEmpty }
        : preparedSource;

      if (!sourceTemplate.isDocumentEmpty && !duplicateRowDocument) {
        throw new Error('Template document duplication is unavailable');
      }

      const templateId = uuidv4();
      const now = Date.now();
      const name = `${source.name} ${t('grid.rowTemplate.copySuffix', { defaultValue: '(Copy)' })}`;
      const primaryFieldId = getPrimaryFieldId(database);
      const duplicate: DatabaseRowTemplate = {
        ...sourceTemplate,
        templateId,
        name,
        // The editor saves its primary cell as the template name. Keep the
        // copied row title consistent so an unrelated edit cannot rename it.
        defaultCells: {
          ...sourceTemplate.defaultCells,
          ...(primaryFieldId ? { [primaryFieldId]: { type: 'text' as const, value: name } } : {}),
        },
        docViewId: rowDocumentIdFromRowId(templateId),
        // An empty body can still carry dynamic title and property settings.
        documentData: snapshot && sourceTemplate.isDocumentEmpty ? sourceTemplate.documentData : undefined,
        embeddedDatabases: [],
        createdAtMs: now,
        updatedAtMs: now,
      };

      if (!sourceTemplate.isDocumentEmpty && sourceTemplate.embeddedDatabases.length) {
        if (!snapshot) throw new Error('Template document snapshot is unavailable');
        await materializeTemplateSource({
          workspaceId, databaseDoc, database, sourceViewId: activeViewId, guid,
          rowId: templateId, template: { ...sourceTemplate, name, defaultCells: duplicate.defaultCells },
          encodedState: snapshot.encodedState, assertCurrent: assertWritable,
          registerRow: () => ensureTemplateRow(duplicate),
        });
      } else {
        const sourceDocumentPromise =
          snapshot || sourceTemplate.isDocumentEmpty ? Promise.resolve(null) : loadTemplateDocument(sourceTemplate);
        const sourceRowId = await templateSourceRowId(sourceTemplate);
        const [sourceRowDoc, targetRowDoc, sourceDocument] = await Promise.all([
          ensureTemplateRow(sourceTemplate, assertWritable, sourceRowId),
          ensureTemplateRow(duplicate),
          sourceDocumentPromise,
        ]);

        initializeTemplateSourceRow(sourceRowDoc, database, { ...sourceTemplate, templateId: sourceRowId });
        initializeTemplateSourceRow(targetRowDoc, database, duplicate);

        if (!sourceTemplate.isDocumentEmpty && duplicateRowDocument) {
          await duplicateRowDocument(
            databaseId,
            sourceRowId,
            duplicate.templateId,
            snapshot?.encodedState ?? (sourceDocument ? encodeTemplateDocument(sourceDocument) : undefined),
            () => registerSource(sourceRowId)
          );
        } else {
          await registerSource(duplicate.templateId);
        }
      }

      const persistedDuplicate = store.upsert(duplicate);

      void syncTemplateViewMetadata(persistedDuplicate);
      const sourceIndex = templates.findIndex((template) => template.templateId === source.templateId);
      const followingTemplate = templates[sourceIndex + 1];

      if (followingTemplate) {
        store.move(duplicate.templateId, followingTemplate.templateId);
      }
    },
    [
      activeViewId,
      databaseDoc,
      guid,
      workspaceId,
      database,
      assertWritable,
      databaseId,
      duplicateRowDocument,
      ensureTemplateRow,
      loadTemplateDocument,
      registerSource,
      store,
      syncTemplateViewMetadata,
      templates,
      t,
      templateSourceRowId,
    ]
  );

  const saveEditingTemplate = useCallback(
    (template: DatabaseRowTemplate) => {
      // Cleanup flushes a pending debounced edit. A remote deletion or
      // replacement of the backing document must win over that cleanup.
      const current = store.read().templates.find((item) => item.templateId === template.templateId);

      if (!writableRef.current || current?.docViewId !== template.docViewId) return template;
      return store.upsert(template);
    },
    [store]
  );

  const closeTemplateEditor = useCallback(
    (template: DatabaseRowTemplate) => {
      void syncTemplateViewMetadata(template);
      setEditing(null);
    },
    [syncTemplateViewMetadata]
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
  const repeatTemplate = templates.find((item) => item.templateId === repeatId);
  const activeTemplate = editing ? templates.find((template) => template.templateId === editing.templateId) : undefined;

  if (readOnly) return null;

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
              className='h-6 w-6 shrink-0 rounded-none bg-transparent p-1 text-text-on-fill hover:bg-fill-theme-thick-hover [&_svg]:h-4 [&_svg]:w-4'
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
            <span aria-hidden='true' className='h-3 w-px shrink-0 bg-white/30' />
          </>
        ) : (
          <Button
            className={`${small ? 'h-6' : 'h-7'} rounded-r-none px-1.5 text-xs font-normal leading-3`}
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
          <DropdownMenuTrigger asChild>
            <Button
              aria-label='Open database templates'
              className={
                iconVariant
                  ? 'h-6 w-5 shrink-0 rounded-none bg-transparent p-0 text-text-on-fill hover:bg-fill-theme-thick-hover data-[state=open]:bg-fill-theme-thick-hover [&_svg]:h-4 [&_svg]:w-4'
                  : `relative ${
                      small ? 'h-6 w-6' : 'h-7 w-7'
                    } rounded-l-none p-0 before:absolute before:left-0 before:top-1/2 before:h-4 before:w-px before:-translate-y-1/2 before:bg-white/30`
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
          <DropdownMenuContent
            align='end'
            className='flex max-h-[400px] w-[300px] min-w-[220px] max-w-[calc(100vw-16px)] flex-col overflow-hidden rounded-[10px] p-[6px] shadow-[var(--shadows-sm)]'
            data-testid='database-template-menu'
          >
            <DropdownMenuLabel className='min-h-0 shrink-0 px-[6px] pb-3 pt-[6px] leading-[14px]'>
              {t('grid.rowTemplate.templatesFor', {
                databaseName: viewName,
                defaultValue: `Templates for ${viewName}`,
              })}
            </DropdownMenuLabel>
            <DropdownMenuSeparator className='mx-0 my-0 shrink-0' />
            <DropdownMenuItem
              className='shrink-0 gap-2 text-sm'
              onSelect={() =>
                void runBusyAction('Failed to create empty database row', () =>
                  createNewRow({ skipDefaultTemplate: true, tailing: true, openAfterCreate: true })
                )
              }
              data-testid='database-template-empty-row'
            >
              <DocumentIcon className='h-4 w-4 text-icon-secondary' />
              {t('grid.rowTemplate.emptyRow', { defaultValue: 'Empty row' })}
            </DropdownMenuItem>
            <DropdownMenuSeparator className='mx-0 my-0 shrink-0' />
            {templates.length > 0 && activeViewId && (
              <DropdownMenuItem
                data-testid='database-template-empty-default'
                onSelect={() => store.setViewDefault(activeViewId, viewDefaultId === '' ? undefined : '')}
              >
                {viewDefaultId === '' ? <CheckCircleFilledIcon /> : <CheckCircleOutlinedIcon />}
                {viewDefaultId === ''
                  ? t('grid.rowTemplate.inheritDefault', { defaultValue: 'Use database default in this view' })
                  : t('grid.rowTemplate.emptyDefault', { defaultValue: 'Start blank in this view' })}
              </DropdownMenuItem>
            )}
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
                      className='group min-h-7 items-stretch rounded-[6px] px-[6px] focus-within:bg-fill-content-hover hover:bg-fill-content-hover'
                      dragHandleLabel={`Reorder ${template.name}`}
                      onMoveUp={
                        index > 0 ? () => store.move(template.templateId, templates[index - 1].templateId) : undefined
                      }
                      onMoveDown={
                        index < templates.length - 1
                          ? () => store.move(template.templateId, templates[index + 1].templateId)
                          : undefined
                      }
                      dragIcon={
                        <DragIcon className='h-4 w-4 text-icon-secondary' data-testid='database-template-drag-handle' />
                      }
                    >
                      <div
                        className='flex min-w-0 flex-1 items-stretch'
                        data-testid={`database-template-row-${template.templateId}`}
                      >
                        <DropdownMenuItem
                          className='min-h-7 min-w-0 flex-1 gap-2 rounded-r-none bg-transparent px-0 py-[2px] text-sm hover:bg-transparent focus:bg-transparent [&_svg]:h-4 [&_svg]:w-4'
                          onSelect={() =>
                            void runBusyAction('Failed to create row from template', () =>
                              createNewRow({ templateId: template.templateId, tailing: true, openAfterCreate: true })
                            )
                          }
                          data-testid={`database-template-${template.templateId}`}
                        >
                          <DocumentIcon className='text-icon-secondary' data-testid='database-template-document-icon' />
                          <span className='min-w-0 flex-1 truncate leading-[17px]'>{template.name}</span>
                          {defaultTemplateId === template.templateId ? (
                            <span className='flex-none rounded bg-fill-theme-select px-1.5 py-0.5 text-[11px] font-medium leading-[13px] text-text-action'>
                              {viewDefaultId
                                ? t('grid.rowTemplate.viewDefault', { defaultValue: 'View default' })
                                : t('colors.default', { defaultValue: 'Default' })}
                            </span>
                          ) : null}
                        </DropdownMenuItem>
                        <DropdownMenuSub>
                          <DropdownMenuSubTrigger
                            aria-label={`Actions for ${template.name}`}
                            className='ml-1.5 min-h-7 w-6 flex-none gap-0 rounded-l-none bg-transparent p-0 hover:bg-transparent focus:bg-transparent [&>svg]:hidden [&_svg]:h-4 [&_svg]:w-4'
                            data-testid={`database-template-actions-${template.templateId}`}
                          >
                            <span className='flex h-4 w-4 items-center justify-center text-icon-secondary'>
                              <MoreIcon />
                            </span>
                          </DropdownMenuSubTrigger>
                          <DropdownMenuSubContent className='min-w-[210px] max-w-[240px] rounded-[10px] border border-border-primary p-[6px] shadow-[var(--shadows-sm)] [&_svg]:h-4 [&_svg]:w-4'>
                            <DropdownMenuItem
                              onSelect={() =>
                                void runBusyAction('Failed to open database template', () => editTemplate(template))
                              }
                              data-testid={`database-template-edit-${template.templateId}`}
                            >
                              <EditIcon data-testid='database-template-edit-icon' />{' '}
                              {t('button.edit', { defaultValue: 'Edit' })}
                            </DropdownMenuItem>
                            <DropdownMenuSeparator className='mx-0 my-0' />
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
                                ? t('grid.rowTemplate.clearDefault', { defaultValue: 'Clear default' })
                                : t('grid.rowTemplate.setAsDefault', { defaultValue: 'Set as default' })}
                            </DropdownMenuItem>
                            <DropdownMenuSeparator className='mx-0 my-0' />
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
                                  : t('grid.rowTemplate.forThisView', { defaultValue: 'Set as default for this view' })}
                              </DropdownMenuItem>
                            )}
                            <DropdownMenuItem
                              data-testid={`database-template-repeat-${template.templateId}`}
                              onSelect={() => setRepeatId(template.templateId)}
                            >
                              <Repeat2 />
                              {t('grid.rowTemplate.repeating', { defaultValue: 'Repeat' })}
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
            <DropdownMenuSeparator className='mx-0 my-0 shrink-0' />
            <DropdownMenuItem
              className='min-h-0 shrink-0 gap-1.5 px-3 py-2 text-sm leading-4 text-text-action [&_svg]:h-4 [&_svg]:w-4'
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
      {editing && activeTemplate ? (
        <DatabaseTemplateEditor
          scope={scope}
          editing={editing}
          template={activeTemplate}
          databaseName={viewName}
          onClose={closeTemplateEditor}
          onSave={saveEditingTemplate}
        />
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
