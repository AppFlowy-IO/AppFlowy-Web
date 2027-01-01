import { useCallback, useMemo } from 'react';

import { FieldType } from '@/application/database-yjs';
import { getCellDataText } from '@/application/database-yjs/cell.parse';
import {
  getInlineViewRowOrders,
  materializeVisibleRowOrders,
  readVisibleRowOrders,
} from '@/application/database-yjs/row-order-visibility';
import { waitForDatabaseRowHydration } from '@/application/database-yjs/row.hydration';
import { getRowKey } from '@/application/database-yjs/row_meta';
import { AIService, ViewService } from '@/application/services/domains';
import { duplicateRowDocument as duplicateRowDocumentAPI } from '@/application/services/js-services/http/collab-api';
import {
  CreateRow,
  DatabasePrompt,
  DatabasePromptField,
  GenerateAISummaryRowPayload,
  GenerateAITranslateRowPayload,
  LoadRowDocumentOptions,
  LoadView,
  LoadViewMeta,
  RowDocumentSourcePayload,
  Types,
  YDatabase,
  YDatabaseRow,
  YDoc,
  YjsDatabaseKey,
  YjsEditorKey,
} from '@/application/types';
import { isPermissionDeniedError, isRecordNotFoundError } from '@/application/utils/error-utils';
import { openRowSubDocument } from '@/application/view-loader';
import { isDatabaseContainer, isEmbeddedDatabaseViewWithoutChildren } from '@/application/view-utils';
import { useLatest } from '@/components/_shared/hooks/useLatest';
import { PromptDatabaseConfiguration } from '@/components/chat';
import { Log } from '@/utils/log';

import { useAuthInternal } from '../contexts/AuthInternalContext';

const DUPLICATE_ROW_DOCUMENT_PRE_SYNC_TIMEOUT_MS = 15000;

async function waitForSyncOrTimeout(sync: Promise<void>): Promise<void> {
  let timeoutId: number | undefined;

  try {
    await Promise.race([
      sync,
      new Promise<void>((resolve) => {
        timeoutId = window.setTimeout(resolve, DUPLICATE_ROW_DOCUMENT_PRE_SYNC_TIMEOUT_MS);
      }),
    ]);
  } finally {
    if (timeoutId !== undefined) {
      window.clearTimeout(timeoutId);
    }
  }
}

// Hook for managing database-related operations
export function useDatabaseOperations(
  loadView?: LoadView,
  createRow?: CreateRow,
  syncAllToServer?: (workspaceId: string) => Promise<void>,
  loadViewMeta?: LoadViewMeta
) {
  const { currentWorkspaceId, aiEnabled } = useAuthInternal();

  // Trash and outline changes replace the lookup. They should not trigger a
  // refresh of every prompt provider that depends on loadDatabasePrompts.
  const promptLoaders = useLatest({ currentWorkspaceId, loadViewMeta, createRow });

  // Generate AI summary for row
  const generateAISummaryForRow = useCallback(
    async (payload: GenerateAISummaryRowPayload) => {
      if (!currentWorkspaceId) {
        throw new Error('No workspace or service found');
      }

      if (aiEnabled === false) {
        throw new Error('AI features are disabled');
      }

      try {
        const res = await AIService.generateSummaryForRow(currentWorkspaceId, payload);

        return res;
      } catch (e) {
        return Promise.reject(e);
      }
    },
    [aiEnabled, currentWorkspaceId]
  );

  // Generate AI translation for row
  const generateAITranslateForRow = useCallback(
    async (payload: GenerateAITranslateRowPayload) => {
      if (!currentWorkspaceId) {
        throw new Error('No workspace or service found');
      }

      if (aiEnabled === false) {
        throw new Error('AI features are disabled');
      }

      try {
        const res = await AIService.generateTranslateForRow(currentWorkspaceId, payload);

        return res;
      } catch (e) {
        return Promise.reject(e);
      }
    },
    [aiEnabled, currentWorkspaceId]
  );

  const getPromptRow = useMemo(() => {
    if (!currentWorkspaceId) return;

    // createRow registers a sync owner. Share the pending acquisition as well
    // as the live document within this workspace.
    const rows = new Map<string, Promise<YDoc>>();

    return (key: string, acquire: CreateRow) => {
      const existing = rows.get(key);

      if (existing) return existing;

      const pending = acquire(key);
      const evict = () => {
        if (rows.get(key) === pending) rows.delete(key);
      };

      rows.set(key, pending);
      void pending.then((row) => row.once('destroy', evict), evict);
      return pending;
    };
  }, [currentWorkspaceId]);

  const getRows = useCallback(
    async (viewId: string, database: YDatabase, guid: string) => {
      if (!getPromptRow || promptLoaders.current.currentWorkspaceId !== currentWorkspaceId) return [];

      // The picker can save a folder container ID. Only a confirmed container
      // uses the inline rows. A missing tab must not expand to all rows, and a
      // tab gives the rows it shows, whichever way it stores them.
      const view = database.get(YjsDatabaseKey.views).get(viewId);

      if (!view) {
        const meta = await promptLoaders.current.loadViewMeta?.(viewId);

        // Web also flags linked tabs without children as containers.
        if (!isDatabaseContainer(meta) || isEmbeddedDatabaseViewWithoutChildren(meta)) return [];
      }

      // The user can switch workspaces while a container lookup is pending.
      const { createRow: acquire, currentWorkspaceId: activeId } = promptLoaders.current;

      if (!acquire || activeId !== currentWorkspaceId) return [];
      const inline = view ? undefined : getInlineViewRowOrders(database)?.toArray();
      const orders = (view ? readVisibleRowOrders(database, view) : materializeVisibleRowOrders(inline, inline)) ?? [];

      return Promise.all(orders.map(async ({ id }) => {
        const row = await getPromptRow(getRowKey(guid, id), acquire);

        // Row documents can open before their first update arrives. A later
        // refresh can reuse the document even if this wait times out.
        const loaded = await waitForDatabaseRowHydration(row);
        const data = loaded?.getMap(YjsEditorKey.data_section).get(YjsEditorKey.database_row) as YDatabaseRow | undefined;

        return data ? { id, data } : undefined;
      }));
    },
    [currentWorkspaceId, getPromptRow, promptLoaders]
  );

  const loadPromptDatabase = useCallback(
    async (viewId: string) => {
      if (!currentWorkspaceId || !loadView) throw new Error('Workspace is unavailable');

      const doc = await loadView(viewId, false, false, { preserveViewMetadata: true });
      const database = doc.getMap(YjsEditorKey.data_section).get(YjsEditorKey.database) as YDatabase | undefined;

      if (!database) throw new Error('Cannot find prompt database');

      const fields = Array.from(database.get(YjsDatabaseKey.fields).entries())
        .map(([id, field]) => {
          const isPrimary = field.get(YjsDatabaseKey.is_primary) || false;
          const name = field.get(YjsDatabaseKey.name) || '';
          const fieldType = Number(field.get(YjsDatabaseKey.type));
          const isSelect = fieldType === FieldType.SingleSelect || fieldType === FieldType.MultiSelect;

          return {
            id,
            name,
            fieldType,
            isPrimary,
            isSelect,
            data: field,
          };
        })
        .filter((f) => [FieldType.RichText, FieldType.SingleSelect, FieldType.MultiSelect].includes(f.fieldType));

      return { database, guid: doc.guid, fields };
    },
    [currentWorkspaceId, loadView]
  );

  const loadDatabasePrompts = useCallback(
    async (
      config: PromptDatabaseConfiguration
    ): Promise<{
      rawDatabasePrompts: DatabasePrompt[];
      fields: DatabasePromptField[];
    }> => {
      const { database, guid, fields } = await loadPromptDatabase(config.databaseViewId);
      const titleField = fields.find((field) => field.id === config.titleFieldId);

      if (!titleField) {
        throw new Error('Cannot find title field');
      }

      const contentField = fields.find((field) => field.id === config.contentFieldId);

      if (!contentField) {
        throw new Error('Cannot find content field');
      }

      const exampleField = config.exampleFieldId
        ? fields.find((field) => field.id === config.exampleFieldId)
        : undefined;

      const categoryField = config.categoryFieldId
        ? fields.find((field) => field.id === config.categoryFieldId)
        : undefined;

      const rows = await getRows(config.databaseViewId, database, guid);

      const rawDatabasePrompts = rows
        .map((row) => {
          if (!row) return null;
          const cells = row.data.get(YjsDatabaseKey.cells);

          const nameCell = cells?.get(titleField.id);
          const name = nameCell && titleField ? getCellDataText(nameCell, titleField.data) : '';

          const contentCell = cells?.get(contentField.id);
          const content = contentCell && contentField ? getCellDataText(contentCell, contentField.data) : '';

          if (!name || !content) return null;

          const exampleCell = exampleField ? cells?.get(exampleField.id) : null;
          const example = exampleCell && exampleField ? getCellDataText(exampleCell, exampleField.data) : '';

          const categoryCell = categoryField ? cells?.get(categoryField.id) : null;
          const category = categoryCell && categoryField ? getCellDataText(categoryCell, categoryField.data) : '';

          return {
            id: row.id,
            name,
            content,
            example,
            category,
          };
        })
        .filter((prompt): prompt is DatabasePrompt => prompt !== null);

      return {
        rawDatabasePrompts,
        fields: fields.map((field) => ({
          id: field.id,
          name: field.name,
          isPrimary: field.isPrimary,
          isSelect: field.isSelect,
        })),
      };
    },
    [getRows, loadPromptDatabase]
  );

  // Test database prompt configuration
  const testDatabasePromptConfig = useCallback(
    async (viewId: string) => {
      const { fields } = await loadPromptDatabase(viewId);
      const titleField = fields.find((field) => field.isPrimary);

      if (!titleField) {
        throw new Error('Cannot find primary field');
      }

      // Match Desktop's defaults without assigning the title or content twice.
      const textFields = fields.filter((field) => !field.isPrimary && field.fieldType === FieldType.RichText);
      const contentField = textFields.find((field) => field.name.toLowerCase() === 'content') ?? textFields[0];

      if (!contentField) {
        throw new Error('Cannot find content field');
      }

      const exampleField = textFields.find((field) => field !== contentField && field.name.toLowerCase() === 'example');
      const categoryField = fields.find(
        (field) => !field.isPrimary && field !== contentField && field.name.toLowerCase() === 'category'
      );

      const config: PromptDatabaseConfiguration = {
        databaseViewId: viewId,
        titleFieldId: titleField.id,
        contentFieldId: contentField.id,
        exampleFieldId: exampleField?.id || null,
        categoryFieldId: categoryField?.id || null,
      };

      return { config, fields };
    },
    [loadPromptDatabase]
  );

  // Check if row document exists
  const checkIfRowDocumentExists = useCallback(
    async (documentId: string) => {
      if (!currentWorkspaceId) {
        throw new Error('No service found');
      }

      return ViewService.checkCollabExists(currentWorkspaceId, documentId) || Promise.resolve(false);
    },
    [currentWorkspaceId]
  );

  // Load a row sub-document (document content inside a database row)
  const loadRowDocument = useCallback(
    async (documentId: string, options?: LoadRowDocumentOptions): Promise<YDoc | null> => {
      if (!currentWorkspaceId) {
        Log.warn('[loadRowDocument] workspaceId not available');
        return null;
      }

      try {
        const result = await openRowSubDocument(currentWorkspaceId, documentId, options);

        if (!result) return null;
        const { doc } = result;

        // Set metadata for sync binding
        const docWithMeta = doc as YDoc & {
          object_id?: string;
          view_id?: string;
          _collabType?: Types;
          _syncBound?: boolean;
        };

        docWithMeta.object_id = documentId;
        docWithMeta.view_id = documentId;
        docWithMeta._collabType = Types.Document;
        if (docWithMeta._syncBound === undefined) {
          docWithMeta._syncBound = false;
        }

        Log.debug('[loadRowDocument] loaded', { documentId });
        return doc;
      } catch (e) {
        // Empty row pages are initialized by the caller after this authoritative
        // miss. Preserve that signal without logging normal first opens as errors.
        if (isRecordNotFoundError(e)) throw e;
        Log.error('[loadRowDocument] failed to load', e);
        if (isPermissionDeniedError(e)) throw e;
        return null;
      }
    },
    [currentWorkspaceId]
  );

  // Create a row document on the server (orphaned view)
  const createRowDocument = useCallback(
    async (documentId: string, source?: RowDocumentSourcePayload): Promise<Uint8Array | null> => {
      if (!currentWorkspaceId) {
        Log.warn('[createRowDocument] service or workspaceId not available');
        return null;
      }

      try {
        Log.debug('[createRowDocument] creating', { documentId, source });
        const docState = await ViewService.createOrphaned(currentWorkspaceId, {
          document_id: documentId,
          row_document_source: source,
        });

        return docState;
      } catch (e) {
        Log.error('[createRowDocument] failed', e);
        if (isPermissionDeniedError(e)) throw e;
        return null;
      }
    },
    [currentWorkspaceId]
  );

  const duplicateRowDocument = useCallback(
    async (
      databaseId: string,
      sourceRowId: string,
      newRowId: string,
      clientDocStateB64?: string,
      prepareSource?: () => Promise<void>
    ) => {
      if (!currentWorkspaceId) return;
      try {
        if (syncAllToServer) {
          await waitForSyncOrTimeout(syncAllToServer(currentWorkspaceId));
        }

        // Template sources are intentionally absent from every view's
        // row_orders. Register their orphan document only after the database
        // collab (including that hidden row) has reached the server.
        await prepareSource?.();

        await duplicateRowDocumentAPI(currentWorkspaceId, databaseId, sourceRowId, newRowId, clientDocStateB64);
      } catch (e) {
        Log.error('[duplicateRowDocument] failed', e);
        throw e;
      }
    },
    [currentWorkspaceId, syncAllToServer]
  );

  return {
    generateAISummaryForRow,
    generateAITranslateForRow,
    loadDatabasePrompts,
    testDatabasePromptConfig,
    checkIfRowDocumentExists,
    loadRowDocument,
    createRowDocument,
    duplicateRowDocument,
  };
}
