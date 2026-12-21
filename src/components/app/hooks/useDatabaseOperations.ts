import { useCallback, useRef } from 'react';

import { FieldType } from '@/application/database-yjs';
import { getCellDataText } from '@/application/database-yjs/cell.parse';
import { getInlineViewRowOrders, materializeVisibleRowOrders } from '@/application/database-yjs/row-order-visibility';
import { waitForDatabaseRowHydration } from '@/application/database-yjs/row.hydration';
import { getRowKey } from '@/application/database-yjs/row_meta';
import { AIService, ViewService } from '@/application/services/domains';
import { duplicateRowDocument as duplicateRowDocumentAPI } from '@/application/services/js-services/http/collab-api';
import {
  DatabasePrompt,
  DatabasePromptField,
  GenerateAISummaryRowPayload,
  GenerateAITranslateRowPayload,
  LoadRowDocumentOptions,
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
  loadView?: (viewId: string, isSubDocument?: boolean, loadAwareness?: boolean) => Promise<YDoc | null>,
  createRow?: (rowKey: string) => Promise<YDoc>,
  syncAllToServer?: (workspaceId: string) => Promise<void>,
  loadViewMeta?: LoadViewMeta
) {
  const { currentWorkspaceId, aiEnabled } = useAuthInternal();

  const rowDocsRef = useRef(new Map<string, YDoc>());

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

  const getRows = useCallback(
    async (viewId: string) => {
      if (!currentWorkspaceId || !createRow) return [];

      const doc = await loadView?.(viewId);
      const database = doc?.getMap(YjsEditorKey.data_section).get(YjsEditorKey.database) as YDatabase | undefined;

      if (!doc || !database) return [];

      // The picker can save a folder container ID. Only a confirmed container
      // uses the inline rows. A missing or empty tab must not expand to all rows.
      const view = database.get(YjsDatabaseKey.views).get(viewId);
      const inline = getInlineViewRowOrders(database);
      const selected = view?.get(YjsDatabaseKey.row_orders);

      if (!view) {
        const meta = await loadViewMeta?.(viewId);

        // Web also flags linked tabs without children as containers.
        if (!isDatabaseContainer(meta) || isEmbeddedDatabaseViewWithoutChildren(meta)) return [];
      }

      const orders = materializeVisibleRowOrders((view ? selected : inline)?.toArray(), inline?.toArray()) ?? [];

      return Promise.all(orders.map(async ({ id }) => {
        const key = getRowKey(doc.guid, id);
        let row = rowDocsRef.current.get(key);

        if (!row) {
          row = await createRow(key);
          rowDocsRef.current.set(key, row);
          row.once('destroy', () => {
            if (rowDocsRef.current.get(key) === row) rowDocsRef.current.delete(key);
          });
        }

        // Row documents can open before their first update arrives. A later
        // refresh can reuse the document even if this wait times out.
        const loaded = await waitForDatabaseRowHydration(row);
        const data = loaded?.getMap(YjsEditorKey.data_section).get(YjsEditorKey.database_row) as YDatabaseRow | undefined;

        return data ? { id, data } : undefined;
      }));
    },
    [createRow, currentWorkspaceId, loadView, loadViewMeta]
  );

  // Get fields from database view
  const getFields = useCallback(
    async (viewId: string) => {
      if (!currentWorkspaceId) return [];

      const doc = await loadView?.(viewId);
      const database = doc?.getMap(YjsEditorKey.data_section)?.get(YjsEditorKey.database) as YDatabase;
      const fields = database.get(YjsDatabaseKey.fields);

      return Array.from(fields.entries())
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
    },
    [currentWorkspaceId, loadView]
  );

  // Load database prompts with fields
  const loadDatabasePromptsWithFields = useCallback(
    async (
      config: PromptDatabaseConfiguration,
      fields: {
        id: string;
        name: string;
        isPrimary: boolean;
        fieldType: FieldType;
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        data: any;
      }[]
    ) => {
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

      const rows = await getRows(config.databaseViewId);

      return rows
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
    },
    [getRows]
  );

  // Load database prompts
  const loadDatabasePrompts = useCallback(
    async (
      config: PromptDatabaseConfiguration
    ): Promise<{
      rawDatabasePrompts: DatabasePrompt[];
      fields: DatabasePromptField[];
    }> => {
      const fields = await getFields(config.databaseViewId);

      const rawDatabasePrompts = await loadDatabasePromptsWithFields(config, fields);

      return {
        rawDatabasePrompts,
        fields: fields.map((field) => ({
          id: field.id,
          name: field.name,
          isPrimary: field.isPrimary,
          isSelect: field.fieldType === FieldType.SingleSelect || field.fieldType === FieldType.MultiSelect,
        })),
      };
    },
    [getFields, loadDatabasePromptsWithFields]
  );

  // Test database prompt configuration
  const testDatabasePromptConfig = useCallback(
    async (viewId: string) => {
      const fields = await getFields(viewId);
      const titleField = fields.find((field) => field.isPrimary);

      if (!titleField) {
        throw new Error('Cannot find primary field');
      }

      const contentField = fields.find(
        (field) =>
          !field.isPrimary &&
          ((field.name.toLowerCase() === 'content' && field.fieldType === FieldType.RichText) ||
            field.fieldType === FieldType.RichText)
      );

      if (!contentField) {
        throw new Error('Cannot find content field');
      }

      const exampleField = fields.find(
        (field) => field.name.toLowerCase() === 'example' && field.fieldType === FieldType.RichText
      );
      const categoryField = fields.find(
        (field) => field.name.toLowerCase() === 'category' && field.fieldType === FieldType.RichText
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
    [getFields]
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
