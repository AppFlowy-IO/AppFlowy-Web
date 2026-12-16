import isEqual from 'lodash-es/isEqual';
import { type RefObject, useLayoutEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';

import { useDatabase, useDatabaseContext } from '@/application/database-yjs/context';
import { detachedDocument } from '@/application/database-yjs/creation/row-template-graph-data';
import { RowMetaKey } from '@/application/database-yjs/database.type';
import { useUpdateAnyCellDispatch } from '@/application/database-yjs/dispatch/cell';
import { useUpdateRelationCellDispatch } from '@/application/database-yjs/dispatch/relation';
import { useUpdateRowMetaDispatch } from '@/application/database-yjs/dispatch/row';
import { getRelationRowIdsFromCell } from '@/application/database-yjs/relation/cell';
import {
  type DatabaseRowTemplate,
  type DatabaseRowTemplateStore,
  sanitizeTemplateCells,
  templateCellToRawData,
  mergeTemplateViewDecorations,
  templateDecorationsNeedResolution,
} from '@/application/database-yjs/template';
import { captureTemplateDestination, ChangedPageError } from '@/application/database-yjs/template/apply';
import { copyTemplateViews } from '@/application/database-yjs/template/apply-views';
import { readTemplateDocumentEmptiness } from '@/application/database-yjs/template/document';
import { resolveTemplate } from '@/application/database-yjs/template/variables';
import { getCachedProviderDoc } from '@/application/db';
import { getCachedRowSubDoc } from '@/application/services/js-services/cache';
import type { YjsEditor } from '@/application/slate-yjs';
import { YDatabaseRow, YjsDatabaseKey } from '@/application/types';
import { useCurrentUserOptional } from '@/components/main/app.hooks';
import { Log } from '@/utils/log';

import type { Doc } from 'yjs';

export interface TemplatePage {
  doc: Doc;
  editorRef: RefObject<YjsEditor>;
  row: YDatabaseRow;
  rowId: string;
  documentId: string;
  workspaceId: string;
}

interface ApplyOptions {
  properties?: boolean;
  appearance?: boolean;
  replace?: boolean;
}

type ApplyResult = { kind: 'applied' | 'options' } | { kind: 'failed'; message: string };

export interface TemplateDestination {
  empty: boolean;
  apply: (template: DatabaseRowTemplate, options?: ApplyOptions) => Promise<ApplyResult>;
}

// Both entry points must capture the editor at the time of the user's choice.
// Its ref can still be empty when the row first mounts.
export function useTemplateDestination(
  { doc, row, rowId, documentId, workspaceId, editorRef }: TemplatePage,
  store: DatabaseRowTemplateStore
) {
  const { t } = useTranslation();
  const context = useDatabaseContext();
  const database = useDatabase();
  const actor = useCurrentUserOptional();
  const updateCell = useUpdateAnyCellDispatch();
  const updateRelation = useUpdateRelationCellDispatch();
  const updateMeta = useUpdateRowMetaDispatch(rowId);
  const generation = useRef<symbol>();
  const writable = !context.readOnly && context.canWrite !== false;

  useLayoutEffect(() => {
    generation.current = Symbol();

    return () => {
      generation.current = undefined;
    };
  }, [row, doc, database, workspaceId, actor?.uuid, rowId, documentId, writable]);

  return () => {
    const initialEditor = editorRef.current;

    if (
      !generation.current ||
      !writable ||
      !initialEditor ||
      initialEditor.readOnly ||
      initialEditor.sharedRoot.doc !== doc
    )
      return;
    initialEditor.flushLocalChanges();
    const target = captureTemplateDestination(doc);
    const token = generation.current;
    const { databaseRestoreId, version } = context.databaseDoc;
    const assertWritable = () => {
      if (
        token !== generation.current ||
        initialEditor !== editorRef.current ||
        initialEditor.readOnly ||
        initialEditor.sharedRoot.doc !== doc ||
        context.databaseDoc.databaseRestoreId !== databaseRestoreId ||
        context.databaseDoc.version !== version
      )
        throw new ChangedPageError();
    };

    const apply = async (
      selected: DatabaseRowTemplate,
      { properties = false, appearance = false, replace = false }: ApplyOptions = {}
    ): Promise<ApplyResult> => {
      const assertCurrent = () => {
        assertWritable();
        editorRef.current?.flushLocalChanges();
        target.assertCurrent();
        if (
          !isEqual(
            store.read().templates.find((item) => item.templateId === selected.templateId),
            selected
          )
        )
          throw new ChangedPageError();
      };

      let started = false;
      const created = new Set<string>();

      try {
        assertCurrent();
        let live;
        const sourceId = selected.docViewId;

        if (!selected.documentData?.length && !selected.isDocumentEmpty) {
          const cached = getCachedRowSubDoc(sourceId) ?? getCachedProviderDoc(sourceId);

          live =
            cached && readTemplateDocumentEmptiness(cached) === false
              ? cached
              : await context.loadRowDocument?.(sourceId);
          if (!live || readTemplateDocumentEmptiness(live) !== false) throw new Error('Missing template body');
        }

        const resolved = resolveTemplate(selected, { documentId, rowId, database }, actor, live ?? undefined);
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
        } else if (template.isDocumentEmpty && !properties && !appearance && !replace && target.empty) {
          // Resolve once before checking for content. Older Desktop archives
          // can contain a paragraph despite a stale empty flag.
          return { kind: 'options' };
        } else if (!template.isDocumentEmpty || (!appearance && !properties) || replace) {
          throw new Error('Missing template content');
        }

        if (properties) {
          const fields = database.get(YjsDatabaseKey.fields);
          const group = {};

          for (const [fieldId, value] of Object.entries(sanitizeTemplateCells(database, template.defaultCells))) {
            assertWritable();
            const type = Number(fields.get(fieldId)?.get(YjsDatabaseKey.type));

            if (value.type === 'relation') {
              const previous = getRelationRowIdsFromCell(row.get(YjsDatabaseKey.cells)?.get(fieldId));

              const status = await updateRelation(rowId, fieldId, {
                insertedRowIds: value.value.filter((id) => !previous.includes(id)),
                removedRowIds: previous.filter((id) => !value.value.includes(id)),
              });

              if (status !== 'written' && status !== 'noop') throw new Error('Relation write failed');
              if (status === 'written') started = true;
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
              if (status === 'written') started = true;
            }
          }
        }

        if (appearance) {
          assertWritable();
          started = true;
          if (template.icon !== undefined) updateMeta(RowMetaKey.IconId, template.icon);
          if (template.cover !== undefined) updateMeta(RowMetaKey.CoverId, template.cover);
        }

        return { kind: 'applied' };
      } catch (reason) {
        Log.warn('[ApplyTemplate] Failed to apply template', {
          name: reason instanceof Error ? reason.name : 'unknown',
        });
        if (!started) await Promise.allSettled([...created].map((id) => context.deletePage?.(id)));
        const message = started
          ? t('grid.rowTemplate.partial', {
              defaultValue: 'Some changes were saved. Review the page before trying again.',
            })
          : reason instanceof ChangedPageError
          ? t('grid.rowTemplate.stale', {
              defaultValue: 'The page or template changed. Close this dialog and try again.',
            })
          : t('grid.rowTemplate.applyFailed', {
              defaultValue: 'Could not copy the complete template. Your page is unchanged.',
            });

        return { kind: 'failed', message };
      }
    };

    return { empty: target.empty, apply };
  };
}
