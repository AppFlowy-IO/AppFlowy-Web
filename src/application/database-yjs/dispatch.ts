import dayjs from 'dayjs';
import { t } from 'i18next';
import { nanoid } from 'nanoid';
import { useCallback, useContext, useEffect, useMemo, useRef } from 'react';
import * as Y from 'yjs';

import { atomicRead, captureAtomicCreationOwner } from '@/application/atomic-creation';
import { resolveUserAttributionUid, touchRowAttribution } from '@/application/database-yjs/attribution';
import { boardNeedsGroupingField } from '@/application/database-yjs/board-default-group';
import {
  insertBoardInitializationValue,
  setBoardInitializationValue,
} from '@/application/database-yjs/board-initialization';
import { CalendarLayoutUpdate, canEditCalendarEvents, updateCalendarLayoutSetting } from '@/application/database-yjs/calendar-layout';
import { cloneDatabaseCell } from '@/application/database-yjs/cell.clone';
import { getStoredCellFieldType, normalizeLegacyCellFieldType } from '@/application/database-yjs/cell.field-type';
import { parseYDatabaseCellToCell } from '@/application/database-yjs/cell.parse';
import type { ChartExtendedSettingsUpdate } from '@/application/database-yjs/chart-extended-settings';
import { applyChartLayoutUpdate, CHART_LAYOUT_SETTINGS_KEY, type ChartLayoutSetting } from '@/application/database-yjs/chart.type';
import { DEFAULT_FIELD_WRAP } from '@/application/database-yjs/const';
import {
  useDatabase,
  useDatabaseContext,
  useDatabaseFields,
  useDatabaseSelectedView,
  useDatabaseView,
  useDatabaseViewId,
  useReadOnly,
  useRowMap,
  useSharedRoot,
} from '@/application/database-yjs/context';
import { createDefaultDatabaseView } from '@/application/database-yjs/creation/create-default-view';
import {
  initializeDashboardLayoutSetting,
  readStoredDashboardWidgets,
  updateDashboardLayoutSetting,
} from '@/application/database-yjs/dashboard-layout';
import {
  convertViewToDashboard,
  deleteDashboardOwnedViews,
  duplicateDatabaseViewWithOwnedWidgets,
} from '@/application/database-yjs/dashboard-owned-view-ops';
import { markDashboardCreatedThisSession } from '@/application/database-yjs/dashboard-session';
import { DashboardLayoutUpdate } from '@/application/database-yjs/dashboard.type';
import {
  AddDatabaseViewOptions,
  createDatabaseViewInDoc,
  DatabaseViewDocDeps,
  deleteDatabaseViewInDoc,
  getDatabaseFromDoc,
} from '@/application/database-yjs/database-view-doc-ops';
import {
  AITranslateLanguage,
  CalculationType,
  CalendarLayout,
  DateGroupCondition,
  FieldType,
  FieldVisibility,
  isAttributionFieldType,
  RollupDisplayMode,
  SortCondition,
} from '@/application/database-yjs/database.type';
import { writeCellToRow } from '@/application/database-yjs/dispatch/cell';
import { deleteReciprocalRelationField } from '@/application/database-yjs/dispatch/relation';
import { useBulkDeleteRowDispatch, useNewRowDispatch } from '@/application/database-yjs/dispatch/row';
import {
  collectFormulaExternalReferences,
  evaluateFormulaCell,
  FormulaCellResult,
  getFieldName,
  NumberFormat,
  parseChecklistData,
  parseSelectOptionTypeOptions,
  SelectOption,
  SelectOptionColor,
  readFormulaSchema,
  ReadFieldValueContext,
} from '@/application/database-yjs/fields';
import { formatNumberPlain } from '@/application/database-yjs/fields/formula';
import { parseRelationTypeOption } from '@/application/database-yjs/fields/relation/parse';
import { createRelationField } from '@/application/database-yjs/fields/relation/utils';
import { parseRollupTypeOption } from '@/application/database-yjs/fields/rollup/parse';
import { RollupShowAsType } from '@/application/database-yjs/fields/rollup/rollup.type';
import { createRollupField } from '@/application/database-yjs/fields/rollup/utils';
import { readChoices, writeChoices } from '@/application/database-yjs/fields/select-option/choices';
import { clearMultiSelect } from '@/application/database-yjs/fields/select-option/multi-select';
import { findSelectOptionByName, generateOptionId, getColorByOption } from '@/application/database-yjs/fields/select-option/utils';
import { checkExistingCellWrite, shouldSkipBulkRewrite } from '@/application/database-yjs/fields/text/rich-text-guard';
import { notifyRichTextNewer } from '@/application/database-yjs/fields/text/rich-text-notice';
import { createDateTimeField } from '@/application/database-yjs/fields/text/utils';
import { getTypeOptions } from '@/application/database-yjs/fields/type_option';
import { isFormQuestionFieldType } from '@/application/database-yjs/form-field-types';
import { attachNewFormQuestion } from '@/application/database-yjs/form-writer';
import { observeFormulaRelatedDocuments, resolveFormulaRowContext } from '@/application/database-yjs/formula/materialize';
import {
  initializeGalleryLayoutSetting,
} from '@/application/database-yjs/gallery-layout';
import {
  getDateGroupId,
  getGroupCellData,
  getGroupColumns,
  isDatabaseGroupableFieldType,
  parseDateGroupConfiguration,
} from '@/application/database-yjs/group';
import {
  cloneYDatabaseGroupColumn,
  createYDatabaseGroupColumn,
  getDatabaseGroupColumnId,
  markLocalDatabaseGroupInitialization,
  normalizeDatabaseGroupColumn,
} from '@/application/database-yjs/group-column';
import {
  createDatabaseHistoryGroup,
  executeDatabaseOperations as executeOperations,
  getOrCreateDatabaseHistoryManager,
  registerDatabaseHistoryRowDoc,
  runDatabaseRowAction,
} from '@/application/database-yjs/history';
import type { DatabaseHistoryAction, DatabaseHistoryPolicy } from '@/application/database-yjs/history';
import { cloneYValue } from '@/application/database-yjs/layout-codec';
import {
  initializeListLayoutSetting,
} from '@/application/database-yjs/list-layout';
import {
  createNumberGroupingPolicy,
  defaultNumberGroupConfiguration,
  NumberGroupConfiguration,
  NumberGroupMode,
  parseNumberGroupConfiguration,
  validateNumberGroupConfiguration,
} from '@/application/database-yjs/number-grouping';
import {
  migrateRollupFilters, migrateRollupsForRelation,
  rollupResultType,
} from '@/application/database-yjs/rollup/filter';
import {
  databaseOfView,
  fillDefaultOrder,
  isAnchoredView,
  reorderRowInAnchoredView,
} from '@/application/database-yjs/row-placements-doc';
import { waitForDatabaseRowHydration } from '@/application/database-yjs/row.hydration';
import { useCalendarLayoutSetting, useFieldType } from '@/application/database-yjs/selector';
import { templatePreview } from '@/application/database-yjs/template/draft-database';
import {
  initializeTimelineLayoutSetting,
  TimelineLayoutUpdate,
  updateTimelineLayoutSetting,
} from '@/application/database-yjs/timeline-layout';
import { isVerificationField, useDatabaseVerification } from '@/application/page-verification/database';
import {
  notifyGroupingFailed,
  useVerificationGroupActions,
  verificationGroupOrder,
} from '@/application/page-verification/grouping';
import {
  assertFieldMutation,
  bindVerificationField,
  getVerificationPropertyId,
  getVerificationSourceType,
  VerificationFieldGuard,
} from '@/application/page-verification/native';
import { VerificationPropertyState, VerificationStatus } from '@/application/page-verification/types';
import {
  DatabaseViewLayout,
  DateFormat,
  FieldId,
  GalleryLayoutSettings,
  RowId,
  TimeFormat,
  UpdatePagePayload,
  View,
  YDatabase,
  YDatabaseBoardLayoutSetting,
  YDatabaseCalendarLayoutSetting,
  YDatabaseCell,
  YDatabaseCells,
  YDatabaseField,
  YDatabaseFieldOrders,
  YDatabaseFields,
  YDatabaseFieldSetting,
  YDatabaseFieldTypeOption,
  YDatabaseGroup,
  YDatabaseGroupColumns,
  YDatabaseGroups,
  YDatabaseGridLayoutSetting,
  YDatabaseLayoutSettings,
  YDatabaseListLayoutSetting,
  YDatabaseTimelineLayoutSetting,
  YDatabaseRow,
  YDatabaseSort,
  YDatabaseSorts,
  YDatabaseView,
  YDoc,
  YjsDatabaseKey,
  YjsEditorKey,
  YMapFieldTypeOption,
  YSharedRoot,
} from '@/application/types';
import { MetadataKey } from '@/application/user-metadata';
import { isDatabaseContainer, isEmbeddedDatabaseViewWithoutChildren, isEmbeddedView } from '@/application/view-utils';
import { getWorkspacePlanPolicy } from '@/application/workspace-plan-policy';
import { AppOutlineContext } from '@/components/app/contexts/AppOutlineContext';
import { useCurrentUserOptional } from '@/components/main/app.hooks';
import { Log } from '@/utils/log';

export function useResizeColumnWidthDispatch() {
  const database = useDatabase();
  const viewId = useDatabaseViewId();
  const sharedRoot = useSharedRoot();

  return useCallback(
    (fieldId: string, width: number) => {
      executeOperations(
        sharedRoot,
        [
          () => {
            const view = database?.get(YjsDatabaseKey.views)?.get(viewId);
            const fields = database?.get(YjsDatabaseKey.fields);
            const fieldSettings = view?.get(YjsDatabaseKey.field_settings);
            const field = fields?.get(fieldId);
            let fieldSetting = fieldSettings?.get(fieldId);

            if (!field || !fieldSettings) return;

            if (!fieldSetting) {
              fieldSetting = new Y.Map() as YDatabaseFieldSetting;
              fieldSettings.set(fieldId, fieldSetting);
            }

            const currentWidth = fieldSetting.get(YjsDatabaseKey.width);

            if (Number(currentWidth) === width) return;

            fieldSetting.set(YjsDatabaseKey.width, String(width));
          },
        ],
        'resizeColumnWidth'
      );
    },
    [database, sharedRoot, viewId]
  );
}

export function useReorderColumnDispatch() {
  const view = useDatabaseView();
  const sharedRoot = useSharedRoot();

  return useCallback(
    (columnId: string, beforeColumnId?: string) => {
      executeOperations(
        sharedRoot,
        [
          () => {
            const fields = view?.get(YjsDatabaseKey.field_orders);

            if (!fields) {
              throw new Error(`Fields order not found`);
            }

            const columnArray = fields.toJSON() as {
              id: string;
            }[];

            const originalIndex = columnArray.findIndex((column) => column.id === columnId);
            const targetIndex =
              beforeColumnId === undefined ? 0 : columnArray.findIndex((column) => column.id === beforeColumnId) + 1;

            const column = fields.get(originalIndex);

            let adjustedTargetIndex = targetIndex;

            if (targetIndex > originalIndex) {
              adjustedTargetIndex -= 1;
            }

            fields.delete(originalIndex);

            fields.insert(adjustedTargetIndex, [column]);
          },
        ],
        'reorderColumn'
      );
    },
    [sharedRoot, view]
  );
}

function generateGroupByField(field: YDatabaseField, groupId = `g:${nanoid(6)}`) {
  const group = new Y.Map() as YDatabaseGroup;

  const fieldId = field.get(YjsDatabaseKey.id);
  const fieldType = Number(field.get(YjsDatabaseKey.type)) as FieldType;

  const columns = new Y.Array() as YDatabaseGroupColumns;

  group.set(YjsDatabaseKey.field_id, fieldId);
  group.set(YjsDatabaseKey.id, groupId);
  group.set(YjsDatabaseKey.type, fieldType);
  group.set(YjsDatabaseKey.collapsed_group_ids, new Y.Array<string>());

  switch (fieldType) {
    case FieldType.SingleSelect:
    case FieldType.MultiSelect: {
      group.set(YjsDatabaseKey.content, '');
      const typeOption = parseSelectOptionTypeOptions(field);
      const options = (typeOption?.options || []).filter((option) => Boolean(option && option.id));

      columns.push([createYDatabaseGroupColumn({ id: fieldId })]);

      // Add a column for each option
      options.forEach((option) => {
        const optionId = option?.id;

        if (!optionId) {
          return;
        }

        columns.push([createYDatabaseGroupColumn({ id: optionId })]);
      });
      break;
    }

    case FieldType.Checkbox:
      group.set(YjsDatabaseKey.content, '');
      // Add a column for the checkbox field
      columns.push([createYDatabaseGroupColumn({ id: 'Yes' })]);
      columns.push([createYDatabaseGroupColumn({ id: 'No' })]);
      break;
    case FieldType.DateTime:
      group.set(
        YjsDatabaseKey.content,
        JSON.stringify({
          hide_empty: false,
          condition: DateGroupCondition.Relative,
        })
      );

      columns.push([createYDatabaseGroupColumn({ id: fieldId })]);
      break;
    case FieldType.Number: {
      const content = JSON.stringify(defaultNumberGroupConfiguration(NumberGroupMode.Range));

      group.set(YjsDatabaseKey.content, content);
      columns.push((getGroupColumns(field, content) ?? []).map(createYDatabaseGroupColumn));
      break;
    }

    case FieldType.RichText:
    case FieldType.URL:
    case FieldType.Relation:
    case FieldType.Person:
    case FieldType.CreatedBy:
    case FieldType.LastEditedBy:
      group.set(YjsDatabaseKey.content, '');
      columns.push([createYDatabaseGroupColumn({ id: fieldId })]);
      break;
    default:
      break;
  }

  group.set(YjsDatabaseKey.groups, columns);

  return group;
}

export function useGroupByFieldDispatch({ preserveFilters = false }: { preserveFilters?: boolean } = {}) {
  const { settings: verificationSettings, updateSettings: updateVerificationSettings } = useDatabaseVerification();
  const view = useDatabaseView();
  // Grouping writes the shared view; in a View-mode dashboard widget `view`
  // is the viewer's overlay for filters, so the filter cleanup reads the real one.
  const sharedView = useDatabaseSelectedView(useDatabaseViewId());
  const database = useDatabase();
  const sharedRoot = useSharedRoot();

  return useCallback(
    (fieldId: string) => {
      if (!view) {
        throw new Error('View not found');
      }

      if (isVerificationField(database.get(YjsDatabaseKey.fields)?.get(fieldId))) {
        void updateVerificationSettings({ grouping: verificationSettings.grouping ?? {} }).catch(notifyGroupingFailed);
        return;
      }

      // The Board's automatic default (`preserveFilters`) is not a choice against grouping by Verification.
      if (verificationSettings.grouping && !preserveFilters) {
        void updateVerificationSettings({ grouping: null }).catch(notifyGroupingFailed);
      }

      const currentFieldId = view.get(YjsDatabaseKey.groups)?.toArray()[0]?.get(YjsDatabaseKey.field_id);

      if (currentFieldId === fieldId) {
        // If the field is already grouped, do nothing
        return;
      }

      const field = database.get(YjsDatabaseKey.fields)?.get(fieldId);

      if (!field) {
        throw new Error(`Field with id ${fieldId} not found`);
      }

      const fieldType = Number(field.get(YjsDatabaseKey.type)) as FieldType;

      if (!isDatabaseGroupableFieldType(fieldType)) {
        throw new Error(`Field with id ${fieldId} cannot be grouped`);
      }

      executeOperations(
        sharedRoot,
        [
          () => {
            const layout = Number(view.get(YjsDatabaseKey.layout)) as DatabaseViewLayout;
            const supportsOptionalGrouping =
              layout === DatabaseViewLayout.Grid ||
              layout === DatabaseViewLayout.List ||
              layout === DatabaseViewLayout.Timeline ||
              layout === DatabaseViewLayout.Gallery;

            if (!supportsOptionalGrouping && !preserveFilters) {
              // Board keeps its existing behavior: a field cannot simultaneously
              // act as the grouping source and as a filter.
              const filters = (sharedView ?? view).get(YjsDatabaseKey.filters);
              const filterIndex = filters
                ?.toArray()
                .findIndex((filter) => filter.get(YjsDatabaseKey.field_id) === fieldId);

              if (filters && filterIndex > -1) {
                filters.delete(filterIndex);
              }
            }

            let groups = view.get(YjsDatabaseKey.groups);

            if (!groups) {
              groups = new Y.Array() as YDatabaseGroups;
              view.set(YjsDatabaseKey.groups, groups);
            }

            const group = generateGroupByField(field);

            if (supportsOptionalGrouping) markLocalDatabaseGroupInitialization(group);

            // Only one group can exist at a time, so we clear the existing groups
            groups.delete(0, groups.length);
            groups.insert(0, [group]);

            if (supportsOptionalGrouping) {
              const layoutSetting = getOrCreateDatabaseGroupingLayoutSetting(view, layout);

              if (layoutSetting.get(YjsDatabaseKey.hide_empty_groups) === undefined) {
                layoutSetting.set(YjsDatabaseKey.hide_empty_groups, true);
              }
            }
          },
        ],
        'groupByField'
      );
    },
    [
      database,
      sharedRoot,
      sharedView,
      view,
      preserveFilters,
      verificationSettings.grouping,
      updateVerificationSettings,
    ]
  );
}

/** Desktop and the server name the property they create for an ungroupable Board "Status". */
export const BOARD_GROUPING_FIELD_NAME = 'Status';

/**
 * Create a "Status" Single select property and group the current Board by it,
 * as Desktop does for a Board with nothing to group by. `automatic` marks that
 * lazy initialization, which is not a user edit and so is not undoable.
 */
export function useCreateBoardGroupingFieldDispatch() {
  const {
    nativeField: verificationField,
    settings: verificationSettings,
    state: verificationState,
    updateSettings: updateVerificationSettings,
  } = useDatabaseVerification();
  const groupingUnknown = Boolean(verificationField) && !verificationState;
  const view = useDatabaseView();
  const database = useDatabase();
  const sharedRoot = useSharedRoot();

  return useCallback(
    ({ automatic = false }: { automatic?: boolean } = {}) => {
      if (!view) {
        throw new Error('View not found');
      }

      const fields = database.get(YjsDatabaseKey.fields);

      // A Board grouped by Verification has its columns: the choice is stored in Cloud, not in `groups`.
      if (automatic && (groupingUnknown || verificationSettings.grouping || !boardNeedsGroupingField(view, fields))) {
        const groups = view.get(YjsDatabaseKey.groups);

        // An empty Yjs list throws instead of answering `undefined`.
        return groups?.length ? groups.get(0).get(YjsDatabaseKey.field_id) : undefined;
      }

      if (verificationSettings.grouping) {
        void updateVerificationSettings({ grouping: null }).catch(notifyGroupingFailed);
      }

      let fieldId = nanoid(6);

      if (automatic) {
        let index = 0;

        // Database-scoped defaults also converge when different Boards open.
        // Retain tombstones in this check so deleting Status permits a fresh
        // initialization without resurrecting its old cells or Yjs objects.
        while (fields._map.has(`board_status_${index}`)) index++;
        fieldId = `board_status_${index}`;
      }

      executeOperations(
        sharedRoot,
        [
          () => {
            const field = createField(
              FieldType.SingleSelect,
              fieldId,
              BOARD_GROUPING_FIELD_NAME,
              // Automatic defaults cannot depend on either editor's clock.
              automatic ? '0' : undefined
            );

            if (automatic) setBoardInitializationValue(fields, fieldId, field);
            else fields.set(fieldId, field);

            database.get(YjsDatabaseKey.views).forEach((databaseView) => {
              const orders = databaseView.get(YjsDatabaseKey.field_orders);

              if (orders) {
                if (automatic) insertBoardInitializationValue(orders, { id: fieldId });
                else orders.push([{ id: fieldId }]);
              }

              const fieldSettings = databaseView.get(YjsDatabaseKey.field_settings);

              if (!fieldSettings) return;
              const setting = new Y.Map() as YDatabaseFieldSetting;

              setting.set(YjsDatabaseKey.visibility, FieldVisibility.AlwaysShown);
              setting.set(YjsDatabaseKey.wrap, DEFAULT_FIELD_WRAP);
              if (automatic) setBoardInitializationValue(fieldSettings, fieldId, setting);
              else fieldSettings.set(fieldId, setting);
            });

            if (automatic) {
              const groups = new Y.Array() as YDatabaseGroups;

              groups.push([generateGroupByField(fields.get(fieldId), `default-board:${fieldId}`)]);
              setBoardInitializationValue(view, YjsDatabaseKey.groups, groups);
              return;
            }

            let groups = view.get(YjsDatabaseKey.groups);

            if (!groups) {
              groups = new Y.Array() as YDatabaseGroups;
              view.set(YjsDatabaseKey.groups, groups);
            }

            groups.delete(0, groups.length);
            groups.insert(0, [generateGroupByField(field)]);
          },
        ],
        'createBoardGroupingField',
        {
          type: 'database.create-board-grouping-field',
          fieldId,
          fieldType: FieldType.SingleSelect,
          policy: automatic ? 'skip' : 'capture',
        }
      );

      return fieldId;
    },
    [database, sharedRoot, view, groupingUnknown, verificationSettings.grouping, updateVerificationSettings]
  );
}

export function useClearGroupByFieldDispatch() {
  const verification = useDatabaseVerification();
  const view = useDatabaseView();
  const sharedRoot = useSharedRoot();

  return useCallback(() => {
    if (verification.settings.grouping) {
      void verification.updateSettings({ grouping: null }).catch(notifyGroupingFailed);
    }

    executeOperations(
      sharedRoot,
      [
        () => {
          const groups = view?.get(YjsDatabaseKey.groups);

          if (groups?.length) groups.delete(0, groups.length);
        },
      ],
      'clearGroupByField'
    );
  }, [sharedRoot, view, verification]);
}

export function useUpdateGroupContentDispatch() {
  const view = useDatabaseView();
  const sharedRoot = useSharedRoot();

  return useCallback(
    (content: string) => {
      executeOperations(
        sharedRoot,
        [
          () => {
            const group = view?.get(YjsDatabaseKey.groups)?.toArray()?.[0];

            if (!group) throw new Error('Group not found');
            const layout = Number(view?.get(YjsDatabaseKey.layout)) as DatabaseViewLayout;

            if (
              layout === DatabaseViewLayout.Grid ||
              layout === DatabaseViewLayout.List ||
              layout === DatabaseViewLayout.Gallery
            ) {
              markLocalDatabaseGroupInitialization(group);
            }

            group.set(YjsDatabaseKey.content, content);
          },
        ],
        'updateGroupContent'
      );
    },
    [sharedRoot, view]
  );
}

export function useUpdateNumberGroupConfigurationDispatch() {
  const view = useDatabaseView();
  const database = useDatabase();
  const sharedRoot = useSharedRoot();

  return useCallback((configuration: NumberGroupConfiguration) => {
    const validated = validateNumberGroupConfiguration(configuration);

    if (!validated.valid) throw new RangeError(validated.error);
    const next = validated.configuration;

    executeOperations(sharedRoot, [() => {
      const group = view?.get(YjsDatabaseKey.groups)?.toArray()[0];
      const fieldId = group?.get(YjsDatabaseKey.field_id);
      const field = fieldId ? database.get(YjsDatabaseKey.fields)?.get(fieldId) : undefined;

      if (!group || !field || Number(field.get(YjsDatabaseKey.type)) !== FieldType.Number) {
        throw new Error('Number group not found');
      }

      const previous = parseNumberGroupConfiguration(group.get(YjsDatabaseKey.content));
      const content = JSON.stringify(next);

      if (JSON.stringify(previous) === content) return;
      const membershipChanged = previous.mode !== next.mode ||
        (next.mode === NumberGroupMode.Range && (
          previous.range_start !== next.range_start || previous.range_end !== next.range_end ||
          previous.range_interval !== next.range_interval
        ));

      // Retain the group map and surviving column/collapse metadata. Only IDs
      // invalid under the new policy can be discarded without hydrating rows.
      group.set(YjsDatabaseKey.content, content);
      if (membershipChanged) {
        const policy = createNumberGroupingPolicy(content);
        const isValid = (id: string) => id === fieldId || policy.isValidGroupId(id);
        const columns = group.get(YjsDatabaseKey.groups);

        if (columns) {
          for (let index = columns.length - 1; index >= 0; index--) {
            if (!isValid(getDatabaseGroupColumnId(columns.get(index)) ?? '')) columns.delete(index);
          }
        }

        const collapsed = group.get(YjsDatabaseKey.collapsed_group_ids);

        if (collapsed instanceof Y.Array) {
          for (let index = collapsed.length - 1; index >= 0; index--) {
            if (!isValid(collapsed.get(index))) collapsed.delete(index);
          }
        } else if (Array.isArray(collapsed)) {
          group.set(YjsDatabaseKey.collapsed_group_ids, Y.Array.from(collapsed.filter(isValid)));
        }

        const currentIds = new Set(columns?.toArray().map(getDatabaseGroupColumnId));
        const additions = [fieldId, ...policy.configuredGroupIds()]
          .filter((id): id is string => Boolean(id && !currentIds.has(id)))
          .map((id) => createYDatabaseGroupColumn({ id }));

        if (columns && additions.length) columns.push(additions);
        const layout = Number(view?.get(YjsDatabaseKey.layout)) as DatabaseViewLayout;

        if (
          layout === DatabaseViewLayout.Grid ||
          layout === DatabaseViewLayout.List ||
          layout === DatabaseViewLayout.Gallery
        ) {
          markLocalDatabaseGroupInitialization(group);
        }
      }
    }], 'updateNumberGroupConfiguration');
  }, [database, sharedRoot, view]);
}

export function useUpdateDateGroupConditionDispatch() {
  const view = useDatabaseView();
  const database = useDatabase();
  const sharedRoot = useSharedRoot();

  return useCallback(
    (condition: DateGroupCondition) => {
      executeOperations(
        sharedRoot,
        [
          () => {
            const group = view?.get(YjsDatabaseKey.groups)?.toArray()[0];
            const fieldId = group?.get(YjsDatabaseKey.field_id);
            const field = fieldId ? database.get(YjsDatabaseKey.fields)?.get(fieldId) : undefined;

            if (!group || !field) throw new Error('Date group not found');
            if (Number(field.get(YjsDatabaseKey.type)) !== FieldType.DateTime) {
              throw new Error('Grouping field is not a date field');
            }

            const configuration = parseDateGroupConfiguration(group.get(YjsDatabaseKey.content));

            if (configuration.condition === condition) return;

            // Desktop (database_editor_group.rs set_group_by_field) keeps the
            // setting for the same field and only rewrites its content, so the
            // setting id, per-group visibility/colour and collapsed ids survive
            // a condition change. Old day/week/month/year IDs are categorically
            // invalid under the new condition, so prune them the way the Number
            // path does: an ID is still valid only when the date it encodes maps
            // back onto itself under the new condition.
            group.set(YjsDatabaseKey.content, JSON.stringify({ ...configuration, condition }));

            const isValid = (id: string) => {
              if (id === fieldId) return true;

              const value = getGroupCellData(id, field);

              return value !== undefined && getDateGroupId(value, condition) === id;
            };

            const columns = group.get(YjsDatabaseKey.groups);

            if (columns) {
              for (let index = columns.length - 1; index >= 0; index--) {
                if (!isValid(getDatabaseGroupColumnId(columns.get(index)) ?? '')) columns.delete(index);
              }
            }

            const collapsed = group.get(YjsDatabaseKey.collapsed_group_ids);

            if (collapsed instanceof Y.Array) {
              for (let index = collapsed.length - 1; index >= 0; index--) {
                if (!isValid(collapsed.get(index))) collapsed.delete(index);
              }
            } else if (Array.isArray(collapsed)) {
              group.set(YjsDatabaseKey.collapsed_group_ids, Y.Array.from(collapsed.filter(isValid)));
            }

            const layout = Number(view?.get(YjsDatabaseKey.layout)) as DatabaseViewLayout;

            if (
              layout === DatabaseViewLayout.Grid ||
              layout === DatabaseViewLayout.List ||
              layout === DatabaseViewLayout.Gallery
            ) {
              markLocalDatabaseGroupInitialization(group);
            }
          },
        ],
        'updateDateGroupCondition'
      );
    },
    [database, sharedRoot, view]
  );
}

export function useReorderGroupColumnDispatch(groupId: string) {
  const verification = useVerificationGroupActions();
  const view = useDatabaseView();
  const fields = useDatabaseFields();
  const sharedRoot = useSharedRoot();

  return useCallback(
    (columnId: string, beforeColumnId?: string) => {
      if (isVerificationField(groupId ? fields?.get(groupId) : undefined) && verification.active) {
        const order = verificationGroupOrder(verification.settings ?? {}).filter((id) => id !== columnId);
        const index = beforeColumnId ? order.indexOf(beforeColumnId as VerificationStatus) + 1 : 0;

        order.splice(index, 0, columnId as VerificationStatus);
        verification.update({ order });
        return;
      }

      executeOperations(
        sharedRoot,
        [
          () => {
            const group = view
              ?.get(YjsDatabaseKey.groups)
              ?.toArray()
              .find((group) => group.get(YjsDatabaseKey.id) === groupId);
            const groupColumns = group?.get(YjsDatabaseKey.groups);

            if (!groupColumns) {
              throw new Error('Group order not found');
            }

            const columnArray = groupColumns.toJSON() as {
              id: string;
            }[];

            const originalIndex = columnArray.findIndex((column) => column.id === columnId);

            if (originalIndex === -1) {
              throw new Error(`Column with id ${columnId} not found in group ${groupId}`);
            }

            const beforeColumnIndex =
              beforeColumnId === undefined ? -1 : columnArray.findIndex((column) => column.id === beforeColumnId);

            if (beforeColumnId !== undefined && beforeColumnIndex === -1) {
              throw new Error(`Column with id ${beforeColumnId} not found in group ${groupId}`);
            }

            const targetIndex = beforeColumnId === undefined ? 0 : beforeColumnIndex + 1;
            const column = cloneYDatabaseGroupColumn(groupColumns.get(originalIndex));

            if (!column) throw new Error(`Column with id ${columnId} is invalid`);

            let adjustedTargetIndex = targetIndex;

            if (targetIndex > originalIndex) {
              adjustedTargetIndex -= 1;
            }

            groupColumns.delete(originalIndex);

            groupColumns.insert(adjustedTargetIndex, [column]);
          },
        ],
        'reorderGroupColumn'
      );
    },
    [fields, groupId, sharedRoot, view, verification]
  );
}

export function useDeleteGroupColumnDispatch(groupId: string, columnId: string, fieldId: string) {
  const view = useDatabaseView();
  const sharedRoot = useSharedRoot();
  const deleteRows = useBulkDeleteRowDispatch();
  const deleteSelectOption = useDeleteSelectOption(fieldId);
  const fieldType = useFieldType(fieldId);
  const deleteGroupColumn = useCallback(
    (historyGroup: object) => {
      executeOperations(
        sharedRoot,
        [
          () => {
            const groups = view?.get(YjsDatabaseKey.groups);

            if (!groups) {
              throw new Error('Groups not found');
            }

            const group = groups.toArray().find((group) => group.get(YjsDatabaseKey.id) === groupId);

            const columns = group?.get(YjsDatabaseKey.groups) as YDatabaseGroupColumns;

            if (!columns) {
              throw new Error('Group columns not found');
            }

            const columnArray = columns.toJSON() as {
              id: string;
            }[];

            const index = columnArray.findIndex((column) => column.id === columnId);

            if (index === -1) {
              throw new Error(`Column with id ${columnId} not found in group ${groupId}`);
            }

            columns.delete(index);
          },
        ],
        'deleteGroupColumn',
        { type: 'database.delete-group-column', fieldId, historyGroup }
      );
    },
    [columnId, fieldId, groupId, sharedRoot, view]
  );

  const isSelectField = useMemo(() => {
    return [FieldType.SingleSelect, FieldType.MultiSelect].includes(fieldType);
  }, [fieldType]);

  return useCallback(
    (rowIds?: string[]) => {
      // Verification groups come from Cloud: deleting one would only delete the pages in it.
      if (fieldType === FieldType.Verification) return;
      const historyGroup = createDatabaseHistoryGroup();

      if (isSelectField) {
        // Delete the group column
        deleteGroupColumn(historyGroup);

        // Delete the select option if it exists
        deleteSelectOption(columnId, historyGroup);
      }

      // If rowIds are provided, delete the rows
      if (rowIds && rowIds.length > 0) {
        deleteRows(rowIds, historyGroup);
      }
    },
    [fieldType, isSelectField, deleteGroupColumn, deleteSelectOption, columnId, deleteRows]
  );
}

function setGroupColumnsHidden({
  allowDynamicColumn = false,
  columnIds,
  fieldId,
  fields,
  groupId,
  hidden,
  mirrorBoardUngrouped = true,
  view,
}: {
  allowDynamicColumn?: boolean;
  columnIds: readonly string[];
  fieldId: string;
  fields: YDatabaseFields | undefined;
  groupId: string;
  hidden: boolean;
  mirrorBoardUngrouped?: boolean;
  view: YDatabaseView;
}) {
  const groups = view.get(YjsDatabaseKey.groups);

  if (!groups) {
    throw new Error('Groups not found');
  }

  const group = groups.toArray().find((group) => group.get(YjsDatabaseKey.id) === groupId);

  if (!group) {
    throw new Error(`Group with id ${groupId} not found`);
  }

  const columns = group.get(YjsDatabaseKey.groups);

  if (!columns) {
    throw new Error('Group columns not found');
  }

  const requestedColumnIds = new Set(columnIds.filter(Boolean));

  if (requestedColumnIds.size === 0) return;

  const columnsById = new Map<string, { column: unknown; index: number }>();

  columns.toArray().forEach((column, index) => {
    const id = getDatabaseGroupColumnId(column);

    if (id && !columnsById.has(id)) columnsById.set(id, { column, index });
  });

  const missingRequestedColumnIds = [...requestedColumnIds].filter((id) => !columnsById.has(id));

  if (missingRequestedColumnIds.length > 0) {
    const field = fields?.get(fieldId);
    const fallbackColumns = field ? getGroupColumns(field, group.get(YjsDatabaseKey.content)) ?? [] : [];
    const fallbackColumnIds = new Set(fallbackColumns.map((column) => column.id));

    if (!allowDynamicColumn) {
      const invalidColumnId = missingRequestedColumnIds.find((id) => !fallbackColumnIds.has(id));

      if (invalidColumnId) throw new Error(`Column with id ${invalidColumnId} not found in group ${groupId}`);
    }

    const additions: ReturnType<typeof createYDatabaseGroupColumn>[] = [];
    const appendColumn = (id: string) => {
      if (columnsById.has(id)) return;

      const column = createYDatabaseGroupColumn({ id });
      const index = columns.length + additions.length;

      additions.push(column);
      columnsById.set(id, { column, index });
    };

    fallbackColumns.forEach((column) => appendColumn(column.id));
    if (allowDynamicColumn) missingRequestedColumnIds.forEach(appendColumn);
    if (additions.length > 0) columns.insert(columns.length, additions);
  }

  requestedColumnIds.forEach((columnId) => {
    const entry = columnsById.get(columnId);

    if (!entry) throw new Error(`Column with id ${columnId} not found in group ${groupId}`);

    if (entry.column instanceof Y.Map) {
      entry.column.set(YjsDatabaseKey.visible, !hidden);
      return;
    }

    const normalized = normalizeDatabaseGroupColumn(entry.column);

    if (!normalized) throw new Error(`Column with id ${columnId} is invalid`);
    columns.delete(entry.index);
    columns.insert(entry.index, [
      createYDatabaseGroupColumn({
        groupColor: normalized.groupColor,
        id: normalized.id,
        visible: !hidden,
      }),
    ]);
  });

  if (mirrorBoardUngrouped && requestedColumnIds.has(fieldId)) {
    getOrCreateBoardLayoutSetting(view).set(YjsDatabaseKey.hide_ungrouped_column, hidden);
  }
}

function setGroupColumnHidden({
  columnId,
  ...options
}: Omit<Parameters<typeof setGroupColumnsHidden>[0], 'columnIds'> & { columnId: string }) {
  setGroupColumnsHidden({ ...options, columnIds: [columnId] });
}

export function useSyncDatabaseGroupColumnsDispatch(groupId?: string) {
  const view = useDatabaseView();
  const database = useDatabase();
  const sharedRoot = useSharedRoot();

  return useCallback(
    (activeGroupIds: readonly string[]) => {
      if (!view || !groupId) return;

      const group = view
        .get(YjsDatabaseKey.groups)
        ?.toArray()
        .find((candidate) => candidate.get(YjsDatabaseKey.id) === groupId);
      const columns = group?.get(YjsDatabaseKey.groups);

      if (!columns) return;
      const defaultGroupId = group?.get(YjsDatabaseKey.field_id);
      const groupingField = defaultGroupId ? database.get(YjsDatabaseKey.fields)?.get(defaultGroupId) : undefined;
      // A schema conversion updates the field before the saved group type.
      // Match the selector's current field type when validating metadata.
      const isNumberGroup = Number(groupingField?.get(YjsDatabaseKey.type)) === FieldType.Number;
      const numberPolicy = isNumberGroup ? createNumberGroupingPolicy(group?.get(YjsDatabaseKey.content)) : undefined;
      const isValidGroupId = (id: string) => !numberPolicy || id === defaultGroupId || numberPolicy.isValidGroupId(id);
      const uniqueGroupIds = [...new Set(activeGroupIds.filter((id) => Boolean(id) && isValidGroupId(id)))];

      const currentColumns = columns.toArray();
      const currentGroupIds = new Set<string>();
      const currentGroupIdOrder: string[] = [];
      let hasDuplicateOrInvalidColumns = false;

      currentColumns.forEach((column) => {
        const id = getDatabaseGroupColumnId(column);

        if (!id || !isValidGroupId(id) || currentGroupIds.has(id)) {
          hasDuplicateOrInvalidColumns = true;
          return;
        }

        currentGroupIds.add(id);
        currentGroupIdOrder.push(id);
      });
      const missingGroupIds = uniqueGroupIds.filter((id) => !currentGroupIds.has(id));
      const legacyColumns = currentColumns.filter(
        (column) => !(column instanceof Y.Map) || !column.has(YjsDatabaseKey.visible)
      );
      const hasCanonicalNumberOrder =
        !isNumberGroup || uniqueGroupIds.every((id, index) => currentGroupIdOrder[index] === id);
      const alreadyCanonical =
        missingGroupIds.length === 0 &&
        legacyColumns.length === 0 &&
        !hasDuplicateOrInvalidColumns &&
        hasCanonicalNumberOrder;

      if (alreadyCanonical) return;

      executeOperations(
        sharedRoot,
        [
          () => {
            const latestGroup = view
              .get(YjsDatabaseKey.groups)
              ?.toArray()
              .find((candidate) => candidate.get(YjsDatabaseKey.id) === groupId);
            const latestColumns = latestGroup?.get(YjsDatabaseKey.groups);

            if (!latestColumns) return;

            const seenColumnIds = new Set<string>();
            const redundantColumnIndexes: number[] = [];

            latestColumns.toArray().forEach((column, index) => {
              const id = getDatabaseGroupColumnId(column);

              if (!id || !isValidGroupId(id) || seenColumnIds.has(id)) {
                redundantColumnIndexes.push(index);
                return;
              }

              seenColumnIds.add(id);
            });
            redundantColumnIndexes.reverse().forEach((index) => latestColumns.delete(index));

            latestColumns.toArray().forEach((column, index) => {
              const existing = normalizeDatabaseGroupColumn(column);

              if (!existing || (column instanceof Y.Map && column.has(YjsDatabaseKey.visible))) return;

              latestColumns.delete(index);
              latestColumns.insert(index, [
                createYDatabaseGroupColumn({
                  groupColor: existing.groupColor,
                  id: existing.id,
                  visible: existing.visible,
                }),
              ]);
            });
            if (isNumberGroup) {
              // Desktop keeps the default Number group first and inserts dynamic
              // ranges by their numeric start. The selector supplies that desired
              // order; reconcile it without replacing columns already in place so
              // visibility and color metadata retain their Y.Map identity.
              uniqueGroupIds.forEach((id, targetIndex) => {
                const currentIndex = latestColumns
                  .toArray()
                  .findIndex((column) => getDatabaseGroupColumnId(column) === id);

                if (currentIndex === targetIndex) return;

                const column =
                  currentIndex === -1
                    ? createYDatabaseGroupColumn({ id })
                    : cloneYDatabaseGroupColumn(latestColumns.get(currentIndex));

                if (!column) return;
                if (currentIndex !== -1) latestColumns.delete(currentIndex);
                latestColumns.insert(Math.min(targetIndex, latestColumns.length), [column]);
              });
            } else {
              const latestColumnIds = new Set(latestColumns.toArray().map(getDatabaseGroupColumnId));
              const missingColumns = uniqueGroupIds
                .filter((id) => !latestColumnIds.has(id))
                .map((id) => createYDatabaseGroupColumn({ id }));

              if (missingColumns.length > 0) latestColumns.insert(latestColumns.length, missingColumns);
            }
          },
        ],
        'syncDatabaseGroupColumns',
        { type: 'database.sync-group-columns', policy: 'skip' }
      );
    },
    [database, groupId, sharedRoot, view]
  );
}

export function useSyncGridGroupColumnsDispatch(groupId?: string) {
  return useSyncDatabaseGroupColumnsDispatch(groupId);
}

export function useSyncListGroupColumnsDispatch(groupId?: string) {
  return useSyncDatabaseGroupColumnsDispatch(groupId);
}

function readShownEmptyGroupIds(layoutSetting: Y.Map<unknown>) {
  const storedIds = layoutSetting.get(YjsDatabaseKey.shown_empty_group_ids);
  const ids = storedIds instanceof Y.Array ? storedIds.toArray() : Array.isArray(storedIds) ? storedIds : [];

  return new Set(ids.filter((id): id is string => typeof id === 'string'));
}

function setEmptyGroupOverride(layoutSetting: Y.Map<unknown>, columnId: string, shown: boolean) {
  const shownIds = readShownEmptyGroupIds(layoutSetting);

  if (shownIds.has(columnId) === shown) return;

  if (shown) {
    shownIds.add(columnId);
  } else {
    shownIds.delete(columnId);
  }

  layoutSetting.set(YjsDatabaseKey.shown_empty_group_ids, [...shownIds].sort());
}

export function useToggleHiddenGroupColumnDispatch(groupId: string, fieldId: string) {
  const verification = useVerificationGroupActions();
  const view = useDatabaseView();
  const fields = useDatabaseFields();
  const sharedRoot = useSharedRoot();

  return useCallback(
    (columnId: string, hidden: boolean) => {
      if (isVerificationField(fieldId ? fields?.get(fieldId) : undefined)) return verification.setVisible([columnId], !hidden);
      executeOperations(
        sharedRoot,
        [
          () => {
            if (!view) {
              throw new Error('View not found');
            }

            setGroupColumnHidden({ columnId, fieldId, fields, groupId, hidden, view });
            if (hidden) {
              setEmptyGroupOverride(getOrCreateBoardLayoutSetting(view), columnId, false);
            }
          },
        ],
        'hideGroupColumn'
      );
    },
    [fieldId, fields, groupId, sharedRoot, view, verification]
  );
}

export function useSetBoardColumnRenderedDispatch(groupId: string, fieldId: string) {
  const verification = useVerificationGroupActions();
  const view = useDatabaseView();
  const fields = useDatabaseFields();
  const sharedRoot = useSharedRoot();

  return useCallback(
    (columnId: string, shown: boolean, automaticallyHidden: boolean) => {
      if (isVerificationField(fieldId ? fields?.get(fieldId) : undefined)) {
        const hidden = new Set(verification.settings?.hidden ?? []);

        if (shown) hidden.delete(columnId as VerificationStatus);
        else hidden.add(columnId as VerificationStatus);
        verification.update({ hidden: [...hidden], ...(shown && automaticallyHidden ? { hide_empty: false } : {}) });
        return;
      }

      executeOperations(
        sharedRoot,
        [
          () => {
            if (!view) {
              throw new Error('View not found');
            }

            setGroupColumnHidden({ columnId, fieldId, fields, groupId, hidden: !shown, view });
            setEmptyGroupOverride(getOrCreateBoardLayoutSetting(view), columnId, shown && automaticallyHidden);
          },
        ],
        'setBoardColumnRendered'
      );
    },
    [fieldId, fields, groupId, sharedRoot, view, verification]
  );
}

function getOrCreateBoardLayoutSetting(view: YDatabaseView) {
  let layoutSettings = view.get(YjsDatabaseKey.layout_settings);

  if (!layoutSettings) {
    layoutSettings = new Y.Map() as YDatabaseLayoutSettings;
    view.set(YjsDatabaseKey.layout_settings, layoutSettings);
  }

  let layoutSetting = layoutSettings.get('1');

  if (!layoutSetting) {
    layoutSetting = new Y.Map() as YDatabaseBoardLayoutSetting;
    layoutSettings.set('1', layoutSetting);
  }

  return layoutSetting;
}

/** Layouts whose grouping options live under `layout_settings[String(layout)]`. */
export type GroupableDatabaseLayout =
  | DatabaseViewLayout.Grid
  | DatabaseViewLayout.List
  | DatabaseViewLayout.Timeline
  | DatabaseViewLayout.Gallery;

function getOrCreateDatabaseGroupingLayoutSetting(
  view: YDatabaseView,
  layout: GroupableDatabaseLayout
): YDatabaseGridLayoutSetting | YDatabaseListLayoutSetting | YDatabaseTimelineLayoutSetting {
  let layoutSettings = view.get(YjsDatabaseKey.layout_settings);

  if (!layoutSettings) {
    layoutSettings = new Y.Map() as YDatabaseLayoutSettings;
    view.set(YjsDatabaseKey.layout_settings, layoutSettings);
  }

  let layoutSetting =
    layout === DatabaseViewLayout.List
      ? layoutSettings.get('4')
      : layout === DatabaseViewLayout.Timeline
      ? layoutSettings.get('8')
      : layout === DatabaseViewLayout.Gallery
      ? layoutSettings.get('5')
      : layoutSettings.get('0');

  if (!layoutSetting) {
    layoutSetting = new Y.Map() as YDatabaseGridLayoutSetting | YDatabaseListLayoutSetting;
    layoutSettings.set(String(layout), layoutSetting);
  }

  return layoutSetting;
}

export function useToggleDatabaseHideEmptyGroups(layout: GroupableDatabaseLayout) {
  const verification = useVerificationGroupActions();
  const view = useDatabaseView();
  const sharedRoot = useSharedRoot();

  return useCallback(
    (hide: boolean) => {
      if (verification.active) return verification.update({ hide_empty: hide });
      executeOperations(
        sharedRoot,
        [
          () => {
            if (!view) throw new Error('Unable to toggle database empty groups');
            const layoutSetting = getOrCreateDatabaseGroupingLayoutSetting(view, layout);

            layoutSetting.set(YjsDatabaseKey.hide_empty_groups, hide);
            // Like the Board, showing every empty group retires the per-group exceptions.
            if (!hide && layoutSetting.has(YjsDatabaseKey.shown_empty_group_ids)) {
              layoutSetting.set(YjsDatabaseKey.shown_empty_group_ids, []);
            }
          },
        ],
        'toggleDatabaseHideEmptyGroups'
      );
    },
    [layout, sharedRoot, view, verification]
  );
}

/**
 * Adds a select option as a new group of a non-Board layout and keeps it
 * visible while it is still empty, so "Hide empty groups" does not hide the
 * group the user just created. An existing option with the same name is shown
 * instead of duplicated. Returns the group id, or undefined when the field is
 * not a select field.
 */
export function useCreateDatabaseSelectGroupDispatch(layout: GroupableDatabaseLayout) {
  const database = useDatabase();
  const view = useDatabaseView();
  const sharedRoot = useSharedRoot();
  const addSelectOption = useAddSelectOptionDispatch();

  return useCallback(
    (fieldId: string, name: string) => {
      const field = database.get(YjsDatabaseKey.fields)?.get(fieldId);
      const fieldType = Number(field?.get(YjsDatabaseKey.type));

      if (!field || !view || ![FieldType.SingleSelect, FieldType.MultiSelect].includes(fieldType)) return undefined;

      if (!name.trim()) return undefined;

      const options = parseSelectOptionTypeOptions(field)?.options ?? [];
      const existing = findSelectOptionByName(options, name);
      const optionId = existing?.id ?? generateOptionId();
      const historyGroup = createDatabaseHistoryGroup();

      if (!existing) {
        addSelectOption(fieldId, { id: optionId, name, color: getColorByOption(options) }, historyGroup);
      }

      executeOperations(
        sharedRoot,
        [
          () => {
            setEmptyGroupOverride(getOrCreateDatabaseGroupingLayoutSetting(view, layout), optionId, true);
          },
        ],
        'showCreatedDatabaseGroup',
        { type: 'database.show-created-group', fieldId, historyGroup }
      );
      return optionId;
    },
    [addSelectOption, database, layout, sharedRoot, view]
  );
}

export function useToggleGridHideEmptyGroups() {
  return useToggleDatabaseHideEmptyGroups(DatabaseViewLayout.Grid);
}

export function useToggleListHideEmptyGroups() {
  return useToggleDatabaseHideEmptyGroups(DatabaseViewLayout.List);
}

export function useToggleTimelineHideEmptyGroups() {
  return useToggleDatabaseHideEmptyGroups(DatabaseViewLayout.Timeline);
}

export function useSetDatabaseGroupVisibilityDispatch(groupId?: string, fieldId?: string) {
  const verification = useVerificationGroupActions();
  const view = useDatabaseView();
  const fields = useDatabaseFields();
  const sharedRoot = useSharedRoot();

  return useCallback(
    (columnId: string, visible: boolean) => {
      if (isVerificationField(fieldId ? fields?.get(fieldId) : undefined)) return verification.setVisible([columnId], visible);
      executeOperations(
        sharedRoot,
        [
          () => {
            if (!view || !groupId || !fieldId) throw new Error('Database group not found');
            setGroupColumnHidden({
              allowDynamicColumn: true,
              columnId,
              fieldId,
              fields,
              groupId,
              hidden: !visible,
              mirrorBoardUngrouped: false,
              view,
            });
          },
        ],
        'setDatabaseGroupVisibility'
      );
    },
    [fieldId, fields, groupId, sharedRoot, view, verification]
  );
}

export function useSetGridGroupVisibilityDispatch(groupId?: string, fieldId?: string) {
  return useSetDatabaseGroupVisibilityDispatch(groupId, fieldId);
}

export function useSetListGroupVisibilityDispatch(groupId?: string, fieldId?: string) {
  return useSetDatabaseGroupVisibilityDispatch(groupId, fieldId);
}

export function useSetAllDatabaseGroupsVisibilityDispatch(groupId?: string, fieldId?: string) {
  const verification = useVerificationGroupActions();
  const view = useDatabaseView();
  const fields = useDatabaseFields();
  const sharedRoot = useSharedRoot();

  return useCallback(
    (columnIds: string[], visible: boolean) => {
      if (isVerificationField(fieldId ? fields?.get(fieldId) : undefined)) return verification.setVisible(columnIds, visible);
      executeOperations(
        sharedRoot,
        [
          () => {
            if (!view || !groupId || !fieldId) throw new Error('Database group not found');
            setGroupColumnsHidden({
              allowDynamicColumn: true,
              columnIds,
              fieldId,
              fields,
              groupId,
              hidden: !visible,
              mirrorBoardUngrouped: false,
              view,
            });
          },
        ],
        'setAllDatabaseGroupsVisibility'
      );
    },
    [fieldId, fields, groupId, sharedRoot, view, verification]
  );
}

export function useSetAllGridGroupsVisibilityDispatch(groupId?: string, fieldId?: string) {
  return useSetAllDatabaseGroupsVisibilityDispatch(groupId, fieldId);
}

export function useSetAllListGroupsVisibilityDispatch(groupId?: string, fieldId?: string) {
  return useSetAllDatabaseGroupsVisibilityDispatch(groupId, fieldId);
}

export function useToggleDatabaseGroupCollapsedDispatch(groupId?: string) {
  const verification = useVerificationGroupActions();
  const view = useDatabaseView();
  const fields = useDatabaseFields();
  const sharedRoot = useSharedRoot();

  return useCallback(
    (columnId: string, collapsed: boolean) => {
      if (isVerificationField(groupId ? fields?.get(groupId) : undefined)) {
        const ids = new Set(verification.settings?.collapsed ?? []);

        if (collapsed) ids.add(columnId as VerificationStatus);
        else ids.delete(columnId as VerificationStatus);
        verification.update({ collapsed: [...ids] });
        return;
      }

      executeOperations(
        sharedRoot,
        [
          () => {
            const group = view
              ?.get(YjsDatabaseKey.groups)
              ?.toArray()
              .find((candidate) => candidate.get(YjsDatabaseKey.id) === groupId);

            if (!group) throw new Error('Database group not found');

            const stored = group.get(YjsDatabaseKey.collapsed_group_ids) as unknown;
            const ids = new Set<string>(
              (stored instanceof Y.Array ? stored.toArray() : Array.isArray(stored) ? stored : []).filter(
                (id): id is string => typeof id === 'string'
              )
            );

            if (collapsed) ids.add(columnId);
            else ids.delete(columnId);

            const next = new Y.Array<string>();

            if (ids.size > 0) next.push([...ids]);
            group.set(YjsDatabaseKey.collapsed_group_ids, next);
          },
        ],
        'toggleDatabaseGroupCollapsed'
      );
    },
    [fields, groupId, sharedRoot, view, verification]
  );
}

export function useToggleGridGroupCollapsedDispatch(groupId?: string) {
  return useToggleDatabaseGroupCollapsedDispatch(groupId);
}

export function useToggleListGroupCollapsedDispatch(groupId?: string) {
  return useToggleDatabaseGroupCollapsedDispatch(groupId);
}

export function useToggleCollapsedHiddenGroupColumnDispatch() {
  const view = useDatabaseView();
  const sharedRoot = useSharedRoot();

  return useCallback(
    (collapsed: boolean) => {
      executeOperations(
        sharedRoot,
        [
          () => {
            if (!view) {
              throw new Error(`Unable to toggle collapsed hidden group column`);
            }

            getOrCreateBoardLayoutSetting(view).set(YjsDatabaseKey.collapse_hidden_groups, collapsed);
          },
        ],
        'toggleCollapsedHiddenGroupColumn'
      );
    },
    [sharedRoot, view]
  );
}

export function useToggleHideUnGrouped() {
  const view = useDatabaseView();
  const fields = useDatabaseFields();
  const sharedRoot = useSharedRoot();

  return useCallback(
    (hide: boolean) => {
      executeOperations(
        sharedRoot,
        [
          () => {
            if (!view) {
              throw new Error(`Unable to toggle hide ungrouped column`);
            }

            const group = view.get(YjsDatabaseKey.groups)?.toArray()?.[0];
            const fieldId = group?.get(YjsDatabaseKey.field_id);

            // Desktop only reads the ungrouped column's `visible` flag, so the
            // canonical write must go through it; setGroupColumnHidden also
            // mirrors hide_ungrouped_column for older web clients.
            if (group && fieldId) {
              setGroupColumnHidden({
                columnId: fieldId,
                fieldId,
                fields,
                groupId: group.get(YjsDatabaseKey.id),
                hidden: hide,
                view,
              });
              return;
            }

            getOrCreateBoardLayoutSetting(view).set(YjsDatabaseKey.hide_ungrouped_column, hide);
          },
        ],
        'toggleHideUnGrouped'
      );
    },
    [fields, sharedRoot, view]
  );
}

export function useToggleHideEmptyGroups() {
  const verification = useVerificationGroupActions();
  const view = useDatabaseView();
  const sharedRoot = useSharedRoot();

  return useCallback(
    (hide: boolean) => {
      if (verification.active) return verification.update({ hide_empty: hide });
      executeOperations(
        sharedRoot,
        [
          () => {
            if (!view) {
              throw new Error('Unable to toggle hide empty groups');
            }

            const layoutSetting = getOrCreateBoardLayoutSetting(view);

            layoutSetting.set(YjsDatabaseKey.hide_empty_groups, hide);
            if (!hide) {
              layoutSetting.set(YjsDatabaseKey.shown_empty_group_ids, []);
            }
          },
        ],
        'toggleHideEmptyGroups'
      );
    },
    [sharedRoot, view, verification]
  );
}

function reorderRow(rowId: string, beforeRowId: string | undefined, view: YDatabaseView) {
  if (isAnchoredView(view)) {
    // An anchored view has no row list to move in: the drag writes one placement.
    reorderRowInAnchoredView(databaseOfView(view), view, rowId, beforeRowId);
    return;
  }

  // A view that shows the default order has no entry to move: it gets that order as its list.
  fillDefaultOrder(databaseOfView(view), view);

  const rows = view.get(YjsDatabaseKey.row_orders);

  if (!rows) {
    throw new Error('Row orders not found');
  }

  const rowArray = rows.toJSON() as {
    id: string;
  }[];

  const sourceIndex = rowArray.findIndex((row) => row.id === rowId);
  const targetIndex = beforeRowId !== undefined ? rowArray.findIndex((row) => row.id === beforeRowId) + 1 : 0;

  const row = rows.get(sourceIndex);

  rows.delete(sourceIndex);

  let adjustedTargetIndex = targetIndex;

  if (targetIndex > sourceIndex) {
    adjustedTargetIndex -= 1;
  }

  rows.insert(adjustedTargetIndex, [row]);
}

export function useReorderRowDispatch() {
  const view = useDatabaseView();
  const sharedRoot = useSharedRoot();

  return useCallback(
    (rowId: string, beforeRowId?: string) => {
      executeOperations(
        sharedRoot,
        [
          () => {
            if (!view) {
              throw new Error(`Unable to reorder card`);
            }

            reorderRow(rowId, beforeRowId, view);
          },
        ],
        'reorderRow'
      );
    },
    [view, sharedRoot]
  );
}

// Keep the public and modular dispatch entry points on the same mutation path.
export { useBulkDeleteRowDispatch, useDeleteRowDispatch, useMoveCardDispatch } from '@/application/database-yjs/dispatch/row';

// One implementation of the footer calculation hooks: this module shadows
// `dispatch/index.ts` in Vite, so the dashboard-widget guard (WP07 P0-5) must
// live in the one copy both bundler paths reach.
export { useCalculateFieldDispatch, useUpdateCalculate, useClearCalculate } from './dispatch/calculation';

export function useUpdatePropertyNameDispatch(fieldId: string) {
  const database = useDatabase();
  const sharedRoot = useSharedRoot();

  return useCallback(
    (name: string) => {
      executeOperations(
        sharedRoot,
        [
          () => {
            const field = database?.get(YjsDatabaseKey.fields)?.get(fieldId);

            if (!field) {
              throw new Error(`Field not found`);
            }

            field.set(YjsDatabaseKey.last_modified, String(dayjs().unix()));

            field.set(YjsDatabaseKey.name, name);
          },
        ],
        'updatePropertyName'
      );
    },
    [database, fieldId, sharedRoot]
  );
}

// A field converted from Text needs the same saved settings as a new Person field.
function initializePersonOptions(typeOption: YMapFieldTypeOption) {
  typeOption.set(YjsDatabaseKey.is_single_select, false);
  typeOption.set(YjsDatabaseKey.fill_with_creator, false);
  typeOption.set(YjsDatabaseKey.disable_notification, false);
  typeOption.set(YjsDatabaseKey.persons, JSON.stringify([]));
}

function createField(type: FieldType, fieldId: string, fieldName?: string, createdAt?: string) {
  const createSimpleField = (fieldType: FieldType, initTypeOption?: (typeOption: YMapFieldTypeOption) => void) => {
    const field = new Y.Map() as YDatabaseField;
    const typeOptionMap = new Y.Map() as YDatabaseFieldTypeOption;
    const typeOption = new Y.Map() as YMapFieldTypeOption;
    const timestamp = createdAt ?? String(dayjs().unix());

    field.set(YjsDatabaseKey.name, fieldName ?? getFieldName(fieldType));
    field.set(YjsDatabaseKey.id, fieldId);
    field.set(YjsDatabaseKey.type, fieldType);
    field.set(YjsDatabaseKey.created_at, timestamp);
    field.set(YjsDatabaseKey.last_modified, timestamp);
    field.set(YjsDatabaseKey.is_primary, false);
    field.set(YjsDatabaseKey.icon, '');

    initTypeOption?.(typeOption);
    typeOptionMap.set(String(fieldType), typeOption);
    field.set(YjsDatabaseKey.type_option, typeOptionMap);

    return field;
  };

  switch (type) {
    case FieldType.RichText:
      return createSimpleField(FieldType.RichText);
    case FieldType.Number:
      return createSimpleField(FieldType.Number, (typeOption) => {
        typeOption.set(YjsDatabaseKey.format, NumberFormat.Num);
      });
    case FieldType.DateTime: {
      const field = createDateTimeField(fieldId);

      if (fieldName !== undefined) {
        field.set(YjsDatabaseKey.name, fieldName);
      }

      return field;
    }

    case FieldType.SingleSelect:
      return createSimpleField(FieldType.SingleSelect, (typeOption) => {
        typeOption.set(
          YjsDatabaseKey.content,
          JSON.stringify({
            disable_color: false,
            options: [],
          })
        );
      });
    case FieldType.MultiSelect:
      return createSimpleField(FieldType.MultiSelect, (typeOption) => {
        typeOption.set(
          YjsDatabaseKey.content,
          JSON.stringify({
            disable_color: false,
            options: [],
          })
        );
      });
    case FieldType.Checkbox:
      return createSimpleField(FieldType.Checkbox);
    case FieldType.URL:
      return createSimpleField(FieldType.URL, (typeOption) => {
        typeOption.set(YjsDatabaseKey.url, '');
        typeOption.set(YjsDatabaseKey.content, '');
      });
    case FieldType.Checklist:
      return createSimpleField(FieldType.Checklist);
    case FieldType.LastEditedTime:
      return createSimpleField(FieldType.LastEditedTime);
    case FieldType.CreatedTime:
      return createSimpleField(FieldType.CreatedTime);
    case FieldType.CreatedBy:
      return createSimpleField(FieldType.CreatedBy);
    case FieldType.LastEditedBy:
      return createSimpleField(FieldType.LastEditedBy);
    case FieldType.Relation:
      return createRelationField(fieldId);
    case FieldType.Summary:
      return createSimpleField(FieldType.Summary, (typeOption) => {
        typeOption.set(YjsDatabaseKey.auto_fill, false);
      });
    case FieldType.Translate:
      return createSimpleField(FieldType.Translate, (typeOption) => {
        typeOption.set(YjsDatabaseKey.auto_fill, false);
        typeOption.set(YjsDatabaseKey.language, AITranslateLanguage.English);
      });
    case FieldType.Time:
      return createSimpleField(FieldType.Time);
    case FieldType.Media:
      return createSimpleField(FieldType.Media, (typeOption) => {
        typeOption.set(
          YjsDatabaseKey.content,
          JSON.stringify({
            hide_file_names: true,
          })
        );
      });
    case FieldType.Person:
      return createSimpleField(FieldType.Person, initializePersonOptions);
    case FieldType.Rollup:
      return createRollupField(fieldId);
    default:
      throw new Error(`Field type ${type} not supported`);
  }
}

/**
 * Desktop parity for Form's "New question" command. The generic property
 * creator and a subsequent Form-writer call would produce two Yjs/history
 * transactions and expose a transient unattached field. Keep the entire
 * schema + projection mutation indivisible and name the field `Question N`.
 */
export function useNewFormQuestionDispatch() {
  const database = useDatabase();
  const sharedRoot = useSharedRoot();
  const formViewId = useDatabaseViewId();

  return useCallback(
    (fieldType: FieldType) => {
      if (!formViewId || !isFormQuestionFieldType(fieldType)) {
        throw new Error('Unsupported Form question type or missing Form view');
      }

      const fieldId = nanoid(6);
      const fields = database.get(YjsDatabaseKey.fields);
      const views = database.get(YjsDatabaseKey.views);
      const targetView = views?.get(formViewId);

      if (
        !fields ||
        !views ||
        !targetView ||
        Number(targetView.get(YjsDatabaseKey.layout)) !== DatabaseViewLayout.Form
      ) {
        throw new Error('Target view must be a Form');
      }

      // Validate every linked view before the transaction mutates anything.
      // A malformed view must not leave a partially-created schema field.
      const linkedViews: YDatabaseView[] = [];

      views.forEach((view) => {
        if (!view.get(YjsDatabaseKey.field_orders) || !view.get(YjsDatabaseKey.field_settings)) {
          throw new Error('Database view is missing field configuration');
        }

        linkedViews.push(view);
      });

      executeOperations(
        sharedRoot,
        [
          () => {
            const questionNumber = attachNewFormQuestion(targetView, fieldId);
            const field = createField(fieldType, fieldId, `Question ${questionNumber}`);

            fields.set(fieldId, field);
            linkedViews.forEach((view) => {
              const setting = new Y.Map() as YDatabaseFieldSetting;

              setting.set(YjsDatabaseKey.visibility, FieldVisibility.AlwaysShown);
              setting.set(YjsDatabaseKey.wrap, DEFAULT_FIELD_WRAP);
              view.get(YjsDatabaseKey.field_settings).set(fieldId, setting);
              view.get(YjsDatabaseKey.field_orders).push([{ id: fieldId }]);
            });
          },
        ],
        'createFormQuestion',
        {
          type: 'field.create',
          fieldId,
          fieldType,
          policy: 'capture',
        }
      );
      return fieldId;
    },
    [database, formViewId, sharedRoot]
  );
}

export function useNewPropertyDispatch() {
  const database = useDatabase();
  const sharedRoot = useSharedRoot();

  return useCallback(
    (fieldType: FieldType) => {
      const fieldId = nanoid(6);

      executeOperationWithAllViews(
        sharedRoot,
        database,
        (view) => {
          const fields = database?.get(YjsDatabaseKey.fields);
          const fieldOrders = view?.get(YjsDatabaseKey.field_orders);
          const fieldSettings = view?.get(YjsDatabaseKey.field_settings);

          if (!fields || !fieldOrders || !fieldSettings) {
            throw new Error(`Field not found`);
          }

          const field: YDatabaseField = createField(fieldType, fieldId);

          fields.set(fieldId, field);
          const setting = new Y.Map() as YDatabaseFieldSetting;

          setting.set(YjsDatabaseKey.visibility, FieldVisibility.AlwaysShown);
          setting.set(YjsDatabaseKey.wrap, DEFAULT_FIELD_WRAP);
          fieldSettings.set(fieldId, setting);

          fieldOrders.push([
            {
              id: fieldId,
            },
          ]);
        },
        'newPropertyDispatch',
        undefined,
        {
          type: fieldType === FieldType.Relation ? 'relation.create-field' : 'field.create',
          fieldId,
          fieldType,
          policy: fieldType === FieldType.Relation ? 'skip' : 'capture',
        }
      );

      return fieldId;
    },
    [database, sharedRoot]
  );
}

export function useAddPropertyLeftDispatch() {
  const database = useDatabase();
  const sharedRoot = useSharedRoot();

  return useCallback(
    (fieldId: string) => {
      const newId = nanoid(6);

      executeOperationWithAllViews(
        sharedRoot,
        database,
        (view) => {
          const fields = database?.get(YjsDatabaseKey.fields);
          const fieldOrders = view?.get(YjsDatabaseKey.field_orders);
          const fieldSettings = view?.get(YjsDatabaseKey.field_settings);

          if (!fields || !fieldOrders || !fieldSettings) {
            throw new Error(`Field not found`);
          }

          const field: YDatabaseField = createField(FieldType.RichText, newId);

          fields.set(newId, field);
          const setting = new Y.Map() as YDatabaseFieldSetting;

          setting.set(YjsDatabaseKey.visibility, FieldVisibility.AlwaysShown);
          setting.set(YjsDatabaseKey.wrap, DEFAULT_FIELD_WRAP);
          fieldSettings.set(newId, setting);

          const index = fieldOrders.toArray().findIndex((field) => field.id === fieldId);

          if (index !== -1) {
            fieldOrders.insert(index, [
              {
                id: newId,
              },
            ]);
          }
        },
        'addPropertyLeftDispatch'
      );
      return newId;
    },
    [database, sharedRoot]
  );
}

export function useAddPropertyRightDispatch() {
  const database = useDatabase();
  const sharedRoot = useSharedRoot();

  return useCallback(
    (fieldId: string) => {
      const newId = nanoid(6);

      executeOperationWithAllViews(
        sharedRoot,
        database,
        (view) => {
          const fields = database?.get(YjsDatabaseKey.fields);
          const fieldOrders = view?.get(YjsDatabaseKey.field_orders);
          const fieldSettings = view?.get(YjsDatabaseKey.field_settings);

          if (!fields || !fieldOrders || !fieldSettings) {
            throw new Error(`Field not found`);
          }

          const field: YDatabaseField = createField(FieldType.RichText, newId);

          fields.set(newId, field);
          const setting = new Y.Map() as YDatabaseFieldSetting;

          setting.set(YjsDatabaseKey.visibility, FieldVisibility.AlwaysShown);
          setting.set(YjsDatabaseKey.wrap, DEFAULT_FIELD_WRAP);
          fieldSettings.set(newId, setting);

          const index = fieldOrders.toArray().findIndex((field) => field.id === fieldId);

          if (index !== -1) {
            fieldOrders.insert(index + 1, [
              {
                id: newId,
              },
            ]);
          }
        },
        'addPropertyRightDispatch'
      );
      return newId;
    },
    [database, sharedRoot]
  );
}

function executeOperationWithAllViews(
  sharedRoot: YSharedRoot,
  database: YDatabase,
  operation: (view: YDatabaseView, viewId: string) => void,
  operationName: string,
  historyGroup?: object,
  action?: DatabaseHistoryAction
) {
  const views = database.get(YjsDatabaseKey.views);
  const viewIds = Object.keys(views.toJSON());

  executeOperations(
    sharedRoot,
    [
      () => {
        viewIds.forEach((viewId) => {
          const view = database.get(YjsDatabaseKey.views)?.get(viewId);

          if (!view) {
            throw new Error(`View not found`);
          }

          try {
            operation(view, viewId);
          } catch (e) {
            // do nothing
          }
        });
      },
    ],
    operationName,
    action
      ? { ...action, historyGroup: action.historyGroup ?? historyGroup }
      : { type: `database.${operationName}`, historyGroup }
  );
}

export function useDeletePropertyDispatch() {
  const database = useDatabase();
  const sharedRoot = useSharedRoot();
  const { databaseDoc, getViewIdFromDatabaseId, loadView, bindViewSync } = useDatabaseContext();

  return useCallback(
    (fieldId: string) => {
      const field = database.get(YjsDatabaseKey.fields)?.get(fieldId);

      assertFieldMutation(field);
      const fieldType = Number(field?.get(YjsDatabaseKey.type));
      const relationOption = field && fieldType === FieldType.Relation ? parseRelationTypeOption(field) : null;

      executeOperationWithAllViews(
        sharedRoot,
        database,
        (view) => {
          const fields = database.get(YjsDatabaseKey.fields);
          const fieldOrders = view.get(YjsDatabaseKey.field_orders);
          const filters = view.get(YjsDatabaseKey.filters);
          const sorts = view.get(YjsDatabaseKey.sorts);

          if (!fields || !fieldOrders) {
            throw new Error(`Field not found`);
          }

          if (filters) {
            const index = filters.toArray().findIndex((filter) => filter.get(YjsDatabaseKey.field_id) === fieldId);

            if (index !== -1) {
              filters.delete(index);
            }
          }

          if (sorts) {
            const index = sorts.toArray().findIndex((sort) => sort.get(YjsDatabaseKey.field_id) === fieldId);

            if (index !== -1) {
              sorts.delete(index);
            }
          }

          fields.delete(fieldId);

          const index = fieldOrders.toArray().findIndex((field) => field.id === fieldId);

          if (index !== -1) {
            fieldOrders.delete(index);
          }
        },
        'deletePropertyDispatch',
        undefined,
        {
          type: fieldType === FieldType.Relation ? 'relation.delete-field' : 'field.delete',
          fieldId,
          fieldType,
          policy: fieldType === FieldType.Relation ? 'skip' : 'capture',
        }
      );

      void deleteReciprocalRelationField({
        sourceDatabase: database,
        sourceDatabaseDoc: databaseDoc,
        relationOption,
        loadView,
        getViewIdFromDatabaseId,
        bindViewSync,
      });
    },
    [bindViewSync, database, databaseDoc, getViewIdFromDatabaseId, loadView, sharedRoot]
  );
}

export function useCreateCalendarEvent() {
  const newRowDispatch = useNewRowDispatch('calendar-event');
  const context = useDatabaseContext();
  const currentView = useDatabaseView();
  const writable = canEditCalendarEvents(context, Number(currentView?.get(YjsDatabaseKey.layout)));
  const sharedRoot = useSharedRoot();
  const enhanceCalendarLayoutByFieldExists = useEnhanceCalendarLayoutByFieldExists();
  const calendarSetting = useCalendarLayoutSetting();

  return useCallback(
    async ({
      startTimestamp,
      endTimestamp,
      includeTime,
    }: {
      startTimestamp: string;
      endTimestamp?: string;
      includeTime?: boolean;
    }) => {
      if (!currentView) {
        throw new Error('Current view not found');
      }

      // Check access before repairing the layout, which can create a field.
      if (!writable) throw new Error('This database is no longer writable.');

      const historyGroup = createDatabaseHistoryGroup();

      // Create or ensure correct date field before creating the event
      const fieldOrders = currentView.get(YjsDatabaseKey.field_orders);
      const configuredField = getValidCalendarField(
        sharedRoot.get(YjsEditorKey.database),
        fieldOrders,
        calendarSetting.fieldId
      );

      let finalFieldId = calendarSetting?.fieldId;

      if (!configuredField) {
        const dateField: YDatabaseField | undefined = enhanceCalendarLayoutByFieldExists(fieldOrders, historyGroup);
        const createdFieldId = dateField?.get(YjsDatabaseKey.id);

        if (!createdFieldId) {
          throw new Error(`Date field not found`);
        }

        executeOperations(
          sharedRoot,
          [() => initializeCalendarLayoutSetting(currentView, createdFieldId)],
          'updateCalendarLayoutSetting',
          { type: 'database.update-calendar-layout-setting', historyGroup }
        );

        // Use the created field ID for the event
        finalFieldId = createdFieldId;
      }

      if (!finalFieldId) {
        throw new Error(`Field ID not found`);
      }

      const rowId = await newRowDispatch({
        tailing: true,
        cellsData: {
          [finalFieldId]: {
            data: startTimestamp,
            endTimestamp,
            isRange: !!endTimestamp,
            includeTime,
          },
        },
        historyGroup,
      });

      return rowId;
    },
    [newRowDispatch, currentView, enhanceCalendarLayoutByFieldExists, calendarSetting, sharedRoot, writable]
  );
}

// Re-export from the extracted dispatch module.
// Note: re-exporting useNewRowDispatch is necessary because Vite's module
// resolver picks this file (dispatch.ts) over dispatch/index.ts when both
// exist as siblings, while TS picks the folder. Without this re-export the
// two paths resolve to different implementations and silently drift.
export {
  useDuplicateRowDispatch,
  useNewRowDispatch,
  useSoftDeleteRowsDispatch,
  useTrashAwareDeleteRowsDispatch,
  useUpdateRowMetaDispatch,
} from './dispatch/row';

export function useClearSortingDispatch() {
  const sharedRoot = useSharedRoot();
  const view = useDatabaseView();

  return useCallback(() => {
    executeOperations(
      sharedRoot,
      [
        () => {
          const sorting = view?.get(YjsDatabaseKey.sorts);

          if (!sorting) {
            throw new Error(`Sorting not found`);
          }

          sorting.delete(0, sorting.length);
        },
      ],
      'clearSortingDispatch'
    );
  }, [sharedRoot, view]);
}

export function useUpdatePropertyIconDispatch(fieldId: string) {
  const database = useDatabase();
  const sharedRoot = useSharedRoot();

  return useCallback(
    (iconId: string) => {
      executeOperations(
        sharedRoot,
        [
          () => {
            const field = database?.get(YjsDatabaseKey.fields)?.get(fieldId);

            if (!field) {
              throw new Error(`Field not found`);
            }

            field.set(YjsDatabaseKey.last_modified, String(dayjs().unix()));

            field.set(YjsDatabaseKey.icon, iconId);
          },
        ],
        'updatePropertyName'
      );
    },
    [database, sharedRoot, fieldId]
  );
}

export function useHidePropertyDispatch() {
  const sharedRoot = useSharedRoot();
  const view = useDatabaseView();

  return useCallback(
    (fieldId: string) => {
      executeOperations(
        sharedRoot,
        [
          () => {
            const fieldSettings = view?.get(YjsDatabaseKey.field_settings);

            if (!fieldSettings) {
              throw new Error(`Field settings not found`);
            }

            let setting = fieldSettings?.get(fieldId);

            if (!setting) {
              setting = new Y.Map() as YDatabaseFieldSetting;

              fieldSettings.set(fieldId, setting);
            }

            setting.set(YjsDatabaseKey.visibility, FieldVisibility.AlwaysHidden);
          },
        ],
        'hidePropertyDispatch'
      );
    },
    [sharedRoot, view]
  );
}

export function useTogglePropertyWrapDispatch() {
  const sharedRoot = useSharedRoot();
  const view = useDatabaseView();

  return useCallback(
    (fieldId: string, checked?: boolean) => {
      executeOperations(
        sharedRoot,
        [
          () => {
            const fieldSettings = view?.get(YjsDatabaseKey.field_settings);

            if (!fieldSettings) {
              throw new Error(`Field settings not found`);
            }

            let setting = fieldSettings.get(fieldId);

            if (!setting) {
              setting = new Y.Map() as YDatabaseFieldSetting;
              fieldSettings.set(fieldId, setting);
            }

            const wrap = setting.get(YjsDatabaseKey.wrap) ?? DEFAULT_FIELD_WRAP;

            if (checked !== undefined) {
              setting.set(YjsDatabaseKey.wrap, checked);
            } else {
              setting.set(YjsDatabaseKey.wrap, !wrap);
            }
          },
        ],
        'togglePropertyWrapDispatch'
      );
    },
    [sharedRoot, view]
  );
}

export function useShowPropertyDispatch() {
  const sharedRoot = useSharedRoot();
  const view = useDatabaseView();

  return useCallback(
    (fieldId: string) => {
      executeOperations(
        sharedRoot,
        [
          () => {
            const fieldSettings = view?.get(YjsDatabaseKey.field_settings);

            const setting = fieldSettings?.get(fieldId);

            if (!setting) {
              throw new Error(`Field not found`);
            }

            setting.set(YjsDatabaseKey.visibility, FieldVisibility.AlwaysShown);
          },
        ],
        'showPropertyDispatch'
      );
    },
    [sharedRoot, view]
  );
}

export function useClearCellsWithFieldDispatch() {
  const database = useDatabase();
  const sharedRoot = useSharedRoot();
  const rowMap = useRowMap();
  const currentUser = useCurrentUserOptional();
  const actorUid = resolveUserAttributionUid(currentUser);

  return useCallback(
    (fieldId: string) => {
      executeOperations(
        sharedRoot,
        [
          () => {
            if (!rowMap) {
              throw new Error(`Row docs not found`);
            }

            const rows = Object.keys(rowMap);
            const field = database.get(YjsDatabaseKey.fields)?.get(fieldId);
            const fieldType = Number(field?.get(YjsDatabaseKey.type));

            if (fieldType === FieldType.Verification) return;

            // Clearing is refused as a whole, before any cell changes, when a
            // cell holds formatting that needs a newer client (rich text spec R49).
            const refused = rows.some((rowId) => {
              const rowDoc = rowMap?.[rowId];
              const row = rowDoc?.getMap(YjsEditorKey.data_section).get(YjsEditorKey.database_row) as
                | YDatabaseRow
                | undefined;

              return checkExistingCellWrite(row?.get(YjsDatabaseKey.cells)?.get(fieldId), null) === 'refuse';
            });

            if (refused) {
              notifyRichTextNewer();
              return;
            }

            rows.forEach((rowId) => {
              const rowDoc = rowMap?.[rowId];

              if (!rowDoc) {
                return;
              }

              const rowSharedRoot = rowDoc.getMap(YjsEditorKey.data_section) as YSharedRoot;
              const row = rowSharedRoot.get(YjsEditorKey.database_row);
              const cells = row?.get(YjsDatabaseKey.cells);

              if (!cells?.has(fieldId)) return;

              // Delete only the observed tags. Deleting the cell map also
              // discards any concurrent additions made against that map.
              if (fieldType === FieldType.MultiSelect) {
                writeCellToRow({ rowDoc, row, cells, fieldId, field, fieldType, rowId, data: '', actorUid });
                return;
              }

              runDatabaseRowAction(rowDoc, { type: 'row.clear-field-cell', rowId, fieldId, fieldType }, () => {
                // Re-checked in the transaction that writes (R50).
                if (checkExistingCellWrite(cells.get(fieldId), null) !== 'proceed') return;

                clearMultiSelect(row, fieldId, cells.get(fieldId));
                cells.delete(fieldId);

                if (!isAttributionFieldType(fieldType)) {
                  touchRowAttribution(row, actorUid);
                }
              });
            });
          },
        ],
        'clearCellsWithFieldDispatch'
      );
    },
    [actorUid, database, rowMap, sharedRoot]
  );
}

export function useDuplicatePropertyDispatch() {
  const database = useDatabase();
  const sharedRoot = useSharedRoot();
  const rowMap = useRowMap();
  const { databaseDoc } = useDatabaseContext();
  const currentUser = useCurrentUserOptional();
  const actorUid = resolveUserAttributionUid(currentUser);

  return useCallback(
    (fieldId: string) => {
      const historyGroup = createDatabaseHistoryGroup();
      const newId = nanoid(6);

      executeOperations(
        sharedRoot,
        [
          () => {
            const fields = database?.get(YjsDatabaseKey.fields);

            if (!fields) {
              throw new Error(`Fields not found`);
            }

            const field = fields.get(fieldId);

            if (!field) {
              throw new Error(`Field not found`);
            }

            if (isVerificationField(field)) throw new Error('Verification properties cannot be duplicated');

            // Clone Field
            const newField = new Y.Map() as YDatabaseField;

            const fieldType = Number(field.get(YjsDatabaseKey.type));

            newField.set(YjsDatabaseKey.id, newId);
            newField.set(YjsDatabaseKey.name, field.get(YjsDatabaseKey.name) + ' (copy)');
            newField.set(YjsDatabaseKey.type, fieldType);
            newField.set(YjsDatabaseKey.last_modified, String(dayjs().unix()));
            newField.set(YjsDatabaseKey.is_primary, false);
            newField.set(YjsDatabaseKey.icon, field.get(YjsDatabaseKey.icon));
            const fieldTypeOptionMap = field.get(YjsDatabaseKey.type_option);

            if (fieldTypeOptionMap) {
              const newFieldTypeOptionMap = new Y.Map() as YDatabaseFieldTypeOption;

              fieldTypeOptionMap.forEach((fieldTypeOption, typeOptionKey) => {
                const newFieldTypeOption = new Y.Map() as YMapFieldTypeOption;
                const typeOptionFieldType = Number(typeOptionKey) as FieldType;
                const sourceFieldTypeOption = fieldTypeOption as YMapFieldTypeOption;

                sourceFieldTypeOption.forEach((value, key) => {
                  // Reciprocal metadata is owned by the original field. Copying it
                  // would let a deletion of the duplicate orphan or remove the
                  // original's reciprocal in the related database, so the duplicate
                  // starts as a plain one-way relation.
                  if (
                    typeOptionFieldType === FieldType.Relation &&
                    (key === YjsDatabaseKey.is_two_way ||
                      key === YjsDatabaseKey.reciprocal_field_id ||
                      key === YjsDatabaseKey.reciprocal_field_name)
                  ) {
                    return;
                  }

                  // Because rust uses bigint for enum or some other values, so we need to convert it to string
                  // Yjs cannot set bigint value directly
                  if (typeof value === 'bigint') {
                    newFieldTypeOption.set(key, Number(value));
                  } else {
                    newFieldTypeOption.set(key, value);
                  }
                });

                if (typeOptionFieldType === FieldType.Relation) {
                  newFieldTypeOption.set(YjsDatabaseKey.is_two_way, false);
                }

                newFieldTypeOptionMap.set(typeOptionKey, newFieldTypeOption);
              });

              newField.set(YjsDatabaseKey.type_option, newFieldTypeOptionMap);
            }

            fields.set(newId, newField);
          },
        ],
        'duplicatePropertyDispatch',
        { type: 'database.duplicatePropertyDispatch', historyGroup }
      );

      // Insert new field to all views
      executeOperationWithAllViews(
        sharedRoot,
        database,
        (view) => {
          const fields = database?.get(YjsDatabaseKey.fields);
          const fieldOrders = view?.get(YjsDatabaseKey.field_orders);
          const fieldSettings = view?.get(YjsDatabaseKey.field_settings);

          if (!fields || !fieldOrders || !fieldSettings) {
            throw new Error(`Fields not found`);
          }

          const field = fields.get(newId);

          if (!field) {
            throw new Error(`Field not found`);
          }

          const setting = fieldSettings.get(fieldId);

          if (setting) {
            const newSetting = new Y.Map() as YDatabaseFieldSetting;

            setting.forEach((value, key) => {
              let newValue = value;

              // Because rust uses bigint for enum or some other values, so we need to convert it to string
              // Yjs cannot set bigint value directly
              if (typeof value === 'bigint') {
                newValue = Number(value);
              }

              newSetting.set(key, newValue);
            });
            fieldSettings.set(newId, newSetting);
          }

          const index = fieldOrders.toArray().findIndex((field) => field.id === fieldId);

          fieldOrders.insert(index + 1, [
            {
              id: newId,
            },
          ]);
        },
        'insertDuplicateProperty',
        historyGroup
      );

      const sourceFieldType = Number(database.get(YjsDatabaseKey.fields)?.get(fieldId)?.get(YjsDatabaseKey.type));

      // Duplicating an attribution column creates another projection of the
      // same row metadata; it must not create editable per-field cells.
      if (isAttributionFieldType(sourceFieldType)) return newId;

      if (!rowMap) {
        throw new Error(`Row docs not found`);
      }

      const rows = Object.keys(rowMap);

      if (!rows) {
        throw new Error(`Row orders not found`);
      }

      // Clone cell for each row
      rows.forEach((rowId) => {
        const rowDoc = rowMap?.[rowId];

        if (!rowDoc) {
          return;
        }

        registerDatabaseHistoryRowDoc(databaseDoc, rowId, rowDoc);
        runDatabaseRowAction(rowDoc, { type: 'row.duplicate-field-cell', rowId, fieldId, historyGroup }, () => {
          const rowSharedRoot = rowDoc.getMap(YjsEditorKey.data_section) as YSharedRoot;
          const rowData = rowSharedRoot.get(YjsEditorKey.database_row);

          const cells = rowData.get(YjsDatabaseKey.cells);

          const field = database.get(YjsDatabaseKey.fields)?.get(fieldId);
          const fieldType = Number(field.get(YjsDatabaseKey.type));

          const cell = cells.get(fieldId);
          const newCell = cloneDatabaseCell(fieldType, cell);

          cells.set(newId, newCell);

          if (fieldType !== FieldType.CreatedTime && fieldType !== FieldType.LastEditedTime) {
            touchRowAttribution(rowData, actorUid);
          }
        });
      });

      return newId;
    },
    [actorUid, database, databaseDoc, rowMap, sharedRoot]
  );
}

export { useUpdateCellDispatch, useUpdateStartEndTimeCell } from './dispatch/cell';

function createBoardLayoutSetting() {
  const layoutSetting = new Y.Map() as YDatabaseBoardLayoutSetting;

  layoutSetting.set(YjsDatabaseKey.hide_ungrouped_column, false);
  layoutSetting.set(YjsDatabaseKey.hide_empty_groups, false);
  layoutSetting.set(YjsDatabaseKey.collapse_hidden_groups, true);
  return layoutSetting;
}

function initializeBoardLayoutSetting(view: YDatabaseView) {
  let layoutSettings = view.get(YjsDatabaseKey.layout_settings);

  if (!layoutSettings) {
    layoutSettings = new Y.Map() as YDatabaseLayoutSettings;
    view.set(YjsDatabaseKey.layout_settings, layoutSettings);
  }

  if (!layoutSettings.has('1')) {
    layoutSettings.set('1', createBoardLayoutSetting());
  }
}

function generateBoardGroup(database: YDatabase, fieldOrders: YDatabaseFieldOrders) {
  const groups = new Y.Array() as YDatabaseGroups;
  let groupField: YDatabaseField | undefined;

  fieldOrders.toArray().some(({ id }) => {
    const field = database.get(YjsDatabaseKey.fields)?.get(id);

    if (!field) {
      return;
    }

    const type = Number(field.get(YjsDatabaseKey.type));

    if (
      [
        FieldType.SingleSelect,
        FieldType.MultiSelect,
        FieldType.Checkbox,
        // FieldType.DateTime,
        // FieldType.CreatedTime,
        // FieldType.LastEditedTime,
      ].includes(type)
    ) {
      groupField = field;
      return true;
    }

    return false;
  });

  if (groupField) {
    const group = generateGroupByField(groupField);

    groups.push([group]);
  }

  return groups;
}

/** `verification` is what Cloud says about the property, if it has answered. */
function hasBoardCompatibleGroup(
  database: YDatabase,
  groups: YDatabaseGroups | undefined,
  verification: VerificationPropertyState | undefined
) {
  if (!groups?.length) return false;

  const fieldId = groups?.get(0)?.get(YjsDatabaseKey.field_id);
  const field = fieldId ? database.get(YjsDatabaseKey.fields)?.get(fieldId) : undefined;
  const fieldType = Number(field?.get(YjsDatabaseKey.type)) as FieldType;

  if (isVerificationField(field)) {
    const propertyId = getVerificationPropertyId(field);

    // Without a connection to the property, as in a copied database, the column has no groups.
    return propertyId !== '' && (!verification || verification.property?.id === propertyId);
  }

  return [FieldType.SingleSelect, FieldType.MultiSelect, FieldType.Checkbox].includes(fieldType);
}

function createCalendarLayoutSetting(fieldId: FieldId) {
  const layoutSetting = new Y.Map() as YDatabaseCalendarLayoutSetting;

  layoutSetting.set(YjsDatabaseKey.field_id, fieldId);
  layoutSetting.set(YjsDatabaseKey.layout_ty, CalendarLayout.MonthLayout);
  layoutSetting.set(YjsDatabaseKey.show_week_numbers, true);
  layoutSetting.set(YjsDatabaseKey.show_weekends, true);
  return layoutSetting;
}

function initializeCalendarLayoutSetting(view: YDatabaseView, fieldId: FieldId) {
  let layoutSettings = view.get(YjsDatabaseKey.layout_settings);

  if (!layoutSettings) {
    layoutSettings = new Y.Map() as YDatabaseLayoutSettings;
    view.set(YjsDatabaseKey.layout_settings, layoutSettings);
  }

  const calendarSetting = layoutSettings.get('2');

  if (!calendarSetting) {
    layoutSettings.set('2', createCalendarLayoutSetting(fieldId));
  } else if (calendarSetting.get(YjsDatabaseKey.field_id) !== fieldId) {
    // Repair the field without replacing mode, range, or another layout's map.
    updateCalendarLayoutSetting(view, { fieldId });
  }
}

function getValidCalendarField(database: YDatabase, fieldOrders: YDatabaseFieldOrders, fieldId: FieldId | undefined) {
  if (!fieldId || !fieldOrders.toArray().some((fieldOrder) => fieldOrder.id === fieldId)) return undefined;

  const field = database.get(YjsDatabaseKey.fields)?.get(fieldId);

  return [FieldType.DateTime, FieldType.CreatedTime, FieldType.LastEditedTime].includes(
    Number(field?.get(YjsDatabaseKey.type))
  ) ? field : undefined;
}

function useEnhanceCalendarLayoutByFieldExists() {
  const database = useDatabase();
  const fields = database.get(YjsDatabaseKey.fields);

  const sharedRoot = useSharedRoot();

  return useCallback(
    (fieldOrders: YDatabaseFieldOrders, historyGroup?: object) => {
      // find date field in all views
      let dateField: YDatabaseField | undefined;

      fieldOrders.forEach((fieldOrder) => {
        const field = fields?.get(fieldOrder.id);

        if (!dateField && [FieldType.DateTime].includes(Number(field?.get(YjsDatabaseKey.type)))) {
          dateField = field;
        }
      });

      // if no date field, create a new one
      if (!dateField) {
        const fieldId = nanoid(6);

        dateField = createField(FieldType.DateTime, fieldId);

        const typeOptionMap = generateDateTimeFieldTypeOptions();

        dateField.set(YjsDatabaseKey.type_option, typeOptionMap);
        const views = database.get(YjsDatabaseKey.views);

        executeOperations(
          sharedRoot,
          [
            () => {
              fields.set(fieldId, dateField as YDatabaseField);
              Object.keys(views.toJSON()).forEach((viewId) => {
                const view = views.get(viewId);
                const viewFieldOrders = view?.get(YjsDatabaseKey.field_orders);
                const fieldSettings = view?.get(YjsDatabaseKey.field_settings);

                if (!viewFieldOrders || !fieldSettings) {
                  throw new Error(`Field settings not found`);
                }

                viewFieldOrders.push([{ id: fieldId }]);

                const setting = new Y.Map() as YDatabaseFieldSetting;

                setting.set(YjsDatabaseKey.visibility, FieldVisibility.AlwaysShown);
                setting.set(YjsDatabaseKey.wrap, DEFAULT_FIELD_WRAP);
                fieldSettings.set(fieldId, setting);
              });
            },
          ],
          'newDateTimeField',
          { type: 'database.new-date-time-field', fieldId, fieldType: FieldType.DateTime, historyGroup }
        );
      }

      return dateField;
    },
    [database, fields, sharedRoot]
  );
}

// The view operations that need no hook live in `database-view-doc-ops.ts`
// (create, duplicate, delete, the owner marker). The layout table and the
// types of the hooks below stay importable from here.
export { DATABASE_VIEW_LAYOUT_TO_VIEW_LAYOUT } from '@/application/database-yjs/database-view-doc-ops';
export type { AddDatabaseViewOptions, DatabaseViewDocDeps } from '@/application/database-yjs/database-view-doc-ops';

function useDatabaseViewDocDeps(): DatabaseViewDocDeps {
  const {
    workspaceId,
    databasePageId,
    activeViewId,
    createDatabaseView,
    databaseDoc,
    deletePage,
    loadViewMeta,
    updatePage,
    loadView,
    bindViewSync,
    scheduleDeferredCleanup,
    isDocumentBlock,
    readOnly,
    canWrite,
  } = useDatabaseContext();

  return useMemo(
    () => ({
      workspaceId,
      databasePageId,
      activeViewId,
      createDatabaseView,
      databaseDoc,
      deletePage,
      loadViewMeta,
      updatePage,
      loadView,
      bindViewSync,
      scheduleDeferredCleanup,
      isDocumentBlock,
      readOnly,
      canWrite,
    }),
    [
      workspaceId,
      databasePageId,
      activeViewId,
      createDatabaseView,
      databaseDoc,
      deletePage,
      loadViewMeta,
      updatePage,
      loadView,
      bindViewSync,
      scheduleDeferredCleanup,
      isDocumentBlock,
      readOnly,
      canWrite,
    ]
  );
}

export const FORM_VIEW_CREATION_REQUIRES_WRITE_PERMISSION =
  'Edit access is required to create or duplicate a Form view.';

export function useAddDatabaseView() {
  const docDeps = useDatabaseViewDocDeps();
  const { databasePageId, activeViewId, databaseDoc, workspaceId, isDocumentBlock, readOnly, canWrite } = useDatabaseContext();
  const outline = useContext(AppOutlineContext);
  const outlineRef = useRef(outline);
  const canCreate = !readOnly && canWrite !== false;
  const canCreateRef = useRef(canCreate);

  outlineRef.current = outline;
  canCreateRef.current = canCreate;
  const lifetime = useMemo(() => ({ current: true, databaseDoc, workspaceId, databasePageId }), [databaseDoc, workspaceId, databasePageId]);

  useEffect(() => {
    lifetime.current = true;
    const retire = () => { lifetime.current = false; };

    databaseDoc.on('destroy', retire);
    return () => { retire(); databaseDoc.off('destroy', retire); };
  }, [lifetime, databaseDoc]);

  return useCallback(async (layout: DatabaseViewLayout, nameOverride?: string, options?: AddDatabaseViewOptions) => {
    if (!canCreateRef.current) throw new Error(FORM_VIEW_CREATION_REQUIRES_WRITE_PERMISSION);
    if (layout === DatabaseViewLayout.Dashboard || options?.dashboardOwner) {
      const id = await createDatabaseViewInDoc(docDeps, layout, nameOverride, options);

      if (layout === DatabaseViewLayout.Dashboard) markDashboardCreatedThisSession(id);
      return id;
    }

    const database = databaseDoc.getMap(YjsEditorKey.data_section).get(YjsEditorKey.database) as YDatabase | undefined;
    const databaseId = database?.get(YjsDatabaseKey.id);

    if (!databaseId || !databasePageId) throw new Error('Database creation source is unavailable');
    const assertCurrent = () => {
      if (!lifetime.current) throw new Error('Database creation owner changed');
      if (!canCreateRef.current) throw new Error(FORM_VIEW_CREATION_REQUIRES_WRITE_PERMISSION);
    };

    const names = ['Grid', 'Board', 'Calendar', 'Chart', 'List', 'Gallery', 'Feed', 'Form builder', 'Timeline'];
    const name = nameOverride ?? names[layout];
    const preview = templatePreview(databaseDoc);

    // Draft tabs belong to the template archive, even for linked databases.
    // Their primary view has no corresponding Folder node to look up.
    if (preview) {
      return preview.addView({
        workspaceId, databaseDoc, databaseId, parentViewId: preview.parent,
        sourceViewId: options?.sourceViewId, layout, name, embedded: true, assertCurrent,
      });
    }

    const owner = captureAtomicCreationOwner(workspaceId, assertCurrent);

    // Older linked tabs can be nested beneath the primary. New tabs belong beside the block's primary view.
    const primaryView = database?.get(YjsDatabaseKey.views)?.get(databasePageId);
    const useBlockPrimary =
      isDocumentBlock && !options?.insertBeforeViewId && primaryView && !primaryView.get(YjsDatabaseKey.is_inline);
    const requestViewId = useBlockPrimary ? databasePageId : activeViewId || databasePageId;
    const load = (id: string) => atomicRead<View>(owner, `/api/workspace/${workspaceId}/view/${id}`, { depth: 1 });
    const current = await load(requestViewId);
    let container: View;

    if (!useBlockPrimary && isDatabaseContainer(current) && !isEmbeddedDatabaseViewWithoutChildren(current)) container = current;
    else {
      const parent = current.parent_view_id ? await load(current.parent_view_id) : undefined;

      if (isDatabaseContainer(parent)) container = parent as View;
      else if ((isEmbeddedView(current) || isDocumentBlock) && parent) container = parent;
      else container = current.view_id === databasePageId ? current : await load(databasePageId);
    }

    owner.assertCurrent();
    const index = options?.insertBeforeViewId
      ? (container.children ?? []).findIndex((child) => child.view_id === options.insertBeforeViewId) : -1;

    if (options?.insertBeforeViewId && index < 0) throw new Error('The source view is no longer in its Folder parent');

    return createDefaultDatabaseView({
      workspaceId, databaseDoc, databaseId, parentViewId: container.view_id,
      sourceViewId: options?.sourceViewId, layout, name,
      embedded: isDatabaseContainer(container) ? isEmbeddedView(container) : isEmbeddedView(current) || Boolean(isDocumentBlock),
      position: index >= 0 ? { kind: 'index', index } : { kind: 'end' },
      assertCurrent: () => owner.assertCurrent(),
      activate: async (id) => {
        const ensure = outlineRef.current?.ensureViewVisibleInOutline;

        if (!ensure) throw new Error('The sidebar creation owner is unavailable');
        owner.assertCurrent();
        const ancestors = await ensure(id);

        owner.assertCurrent();
        if (ancestors.length === 0) throw new Error('Created view is missing from the sidebar');
      },
    });
  }, [databasePageId, activeViewId, databaseDoc, workspaceId, isDocumentBlock, lifetime, docDeps]);
}

/** Clone current authoritative view settings in the same graph transaction as its Folder child. */
export function useDuplicateDatabaseView() {
  const deps = useDatabaseViewDocDeps();
  const database = useDatabase();
  const addDatabaseView = useAddDatabaseView();

  return useCallback(async (sourceViewId: string, duplicatedName?: string) => {
    const source = database.get(YjsDatabaseKey.views)?.get(sourceViewId);

    if (!source) throw new Error('Database view not found');
    if (Number(source.get(YjsDatabaseKey.layout)) === DatabaseViewLayout.Dashboard) {
      return duplicateDatabaseViewWithOwnedWidgets(deps, sourceViewId, duplicatedName);
    }

    return addDatabaseView(Number(source.get(YjsDatabaseKey.layout)) as DatabaseViewLayout,
      duplicatedName?.trim() || `${source.get(YjsDatabaseKey.name) || 'View'} (Copy)`,
      { insertBeforeViewId: sourceViewId, sourceViewId });
  }, [addDatabaseView, database, deps]);
}

/**
 * The latest layout choice per database view, across every menu that makes
 * one. A pending Dashboard conversion applies only while no later choice was
 * made, and keeps running after the menu that started it closes.
 */
const layoutChoiceRevisions = new WeakMap<YDoc, Map<string, number>>();

function claimLayoutChoice(databaseDoc: YDoc, viewId: string): () => boolean {
  const revisions = layoutChoiceRevisions.get(databaseDoc) ?? new Map<string, number>();
  const revision = (revisions.get(viewId) ?? 0) + 1;

  revisions.set(viewId, revision);
  layoutChoiceRevisions.set(databaseDoc, revisions);
  return () => layoutChoiceRevisions.get(databaseDoc)?.get(viewId) === revision;
}

export function useUpdateDatabaseLayout(viewId: string) {
  const database = useDatabase();
  const sharedRoot = useSharedRoot();
  const viewDocDeps = useDatabaseViewDocDeps();

  const { state: verification } = useDatabaseVerification();
  const enhanceCalendarLayoutByFieldExists = useEnhanceCalendarLayoutByFieldExists();

  return useCallback(
    /**
     * `history: 'skip'` keeps the switch out of the undo history: the add
     * flow's "New view" type pick is part of creating the widget's view
     * (WP06 §1.5). Default `'capture'`.
     */
    (layout: DatabaseViewLayout, options?: { history?: DatabaseHistoryPolicy }) => {
      const isLatestChoice = claimLayoutChoice(viewDocDeps.databaseDoc, viewId);
      const applyLayout = () => executeOperations(
        sharedRoot,
        [
          () => {
            const view = database.get(YjsDatabaseKey.views)?.get(viewId);

            if (!view) {
              throw new Error(`View not found`);
            }

            const currentLayout = Number(view.get(YjsDatabaseKey.layout));

            if (currentLayout === layout) {
              return;
            }

            const fieldOrders = view.get(YjsDatabaseKey.field_orders);

            if (layout === DatabaseViewLayout.Board) {
              const groups = view.get(YjsDatabaseKey.groups);

              if (!hasBoardCompatibleGroup(database, groups, verification)) {
                view.set(YjsDatabaseKey.groups, generateBoardGroup(database, fieldOrders));
              }

              initializeBoardLayoutSetting(view);
            }

            if (layout === DatabaseViewLayout.Calendar) {
              const calendarSetting = view.get(YjsDatabaseKey.layout_settings)?.get('2');
              const configuredFieldId = calendarSetting?.get(YjsDatabaseKey.field_id);
              const configuredField = getValidCalendarField(database, fieldOrders, configuredFieldId);
              const dateField: YDatabaseField | undefined =
                configuredField ?? enhanceCalendarLayoutByFieldExists(fieldOrders);
              const fieldId = dateField?.get(YjsDatabaseKey.id);

              if (!fieldId) {
                throw new Error(`Date field not found`);
              }

              initializeCalendarLayoutSetting(view, fieldId);
            }

            if (layout === DatabaseViewLayout.Timeline) {
              const timelineSetting = view.get(YjsDatabaseKey.layout_settings)?.get('8');
              const configuredFieldId = timelineSetting?.get(YjsDatabaseKey.field_id);
              const configuredField = getValidCalendarField(database, fieldOrders, configuredFieldId);
              const dateField: YDatabaseField | undefined =
                configuredField ?? enhanceCalendarLayoutByFieldExists(fieldOrders);
              const fieldId = dateField?.get(YjsDatabaseKey.id);

              if (!fieldId) {
                throw new Error(`Date field not found`);
              }

              initializeTimelineLayoutSetting(view, fieldId);
            }

            if (layout === DatabaseViewLayout.List) {
              const groups = view.get(YjsDatabaseKey.groups);

              if (groups?.length) groups.delete(0, groups.length);
              initializeListLayoutSetting(view);
            }

            if (layout === DatabaseViewLayout.Gallery) {
              initializeGalleryLayoutSetting(view);
            }

            if (layout === DatabaseViewLayout.Dashboard) {
              initializeDashboardLayoutSetting(view);
            }

            if (
              currentLayout === DatabaseViewLayout.Board &&
              (layout === DatabaseViewLayout.Grid || layout === DatabaseViewLayout.Feed)
            ) {
              const groups = view.get(YjsDatabaseKey.groups);

              if (groups?.length) groups.delete(0, groups.length);
            }

            if (
              currentLayout === DatabaseViewLayout.List &&
              layout !== DatabaseViewLayout.List &&
              layout !== DatabaseViewLayout.Board
            ) {
              const groups = view.get(YjsDatabaseKey.groups);

              if (groups?.length) groups.delete(0, groups.length);
            }

            view.set(YjsDatabaseKey.layout, layout);
          },
        ],
        'updateDatabaseLayout',
        { type: 'database.updateDatabaseLayout', policy: options?.history ?? 'capture' }
      );

      if (Number(database.get(YjsDatabaseKey.views)?.get(viewId)?.get(YjsDatabaseKey.layout)) === layout) return;

      const planPolicy = getWorkspacePlanPolicy();

      // Hosted Forms and Charts need atomic server admission. A local Yjs
      // conversion would bypass the workspace quota, even after an online read.
      if (
        !planPolicy.bypassesPlanLimits &&
        (layout === DatabaseViewLayout.Form || layout === DatabaseViewLayout.Chart)
      ) {
        const message = 'Use Add view to create Form or Chart views.';

        // Before i18next initializes, even a defaultValue can return undefined.
        return Promise.reject(new Error(t('databaseViewCreation.useAddView', { defaultValue: message }) || message));
      }

      if (layout === DatabaseViewLayout.Dashboard) {
        // Converting keeps the view: an owned copy of it becomes the dashboard's
        // first widget (WP05 §1.6). A view converted before keeps its rows.
        return convertViewToDashboard(viewDocDeps, { viewId, applyLayout, isCurrent: isLatestChoice }).then(
          (converted) => {
            // R-MODE: a dashboard made here opens in Edit mode on its first load.
            if (converted) markDashboardCreatedThisSession(viewId);
          }
        );
      }

      applyLayout();
    },
    [database, enhanceCalendarLayoutByFieldExists, sharedRoot, verification, viewDocDeps, viewId]
  );
}

export function useUpdateGalleryLayoutSettings() {
  const view = useDatabaseView();
  const sharedRoot = useSharedRoot();

  return useCallback(
    (changes: Partial<GalleryLayoutSettings> & { coverFieldId?: string | null }) => {
      if (!view) return;

      executeOperations(
        sharedRoot,
        [
          () => {
            const gallery = initializeGalleryLayoutSetting(view);

            if (changes.showCover !== undefined) gallery.set(YjsDatabaseKey.show_cover, changes.showCover);
            if (changes.fitImage !== undefined) gallery.set(YjsDatabaseKey.fit_image, changes.fitImage);
            if (changes.cardSize !== undefined) gallery.set(YjsDatabaseKey.card_size, changes.cardSize);
            if (changes.cardWidth !== undefined) gallery.set(YjsDatabaseKey.card_width, changes.cardWidth);
            if (changes.cardPreview !== undefined) gallery.set(YjsDatabaseKey.card_preview, changes.cardPreview);
            if (changes.coverFieldId !== undefined) {
              if (changes.coverFieldId) gallery.set(YjsDatabaseKey.cover_field_id, changes.coverFieldId);
              else gallery.delete(YjsDatabaseKey.cover_field_id);
            }
          },
        ],
        'updateGalleryLayoutSettings'
      );
    },
    [sharedRoot, view]
  );
}

export function useUpdateDatabaseView() {
  const database = useDatabase();
  const sharedRoot = useSharedRoot();
  const { updatePage } = useDatabaseContext();

  return useCallback(
    async (viewId: string, payload: UpdatePagePayload) => {
      await updatePage?.(viewId, payload);

      executeOperations(
        sharedRoot,
        [
          () => {
            const view = database.get(YjsDatabaseKey.views)?.get(viewId);

            if (!view) {
              throw new Error(`View not found`);
            }

            const name = payload.name ?? view.get(YjsDatabaseKey.name);

            view.set(YjsDatabaseKey.name, name);
          },
        ],
        'renameDatabaseView',
        { type: 'view.rename', policy: 'skip' }
      );
    },
    [database, updatePage, sharedRoot]
  );
}

/** Delete a tab. It is gone when the promise resolves; the views that a dashboard owned here are deleted after that. */
export function useDeleteView() {
  const deps = useDatabaseViewDocDeps();

  return useCallback(
    async (viewId: string) => {
      const widgets = readStoredDashboardWidgets(getDatabaseFromDoc(deps.databaseDoc), viewId);

      await deleteDatabaseViewInDoc(deps, viewId);
      void deleteDashboardOwnedViews(deps, viewId, widgets);
    },
    [deps]
  );
}

function generateDateTimeFieldTypeOptions() {
  const typeOptionMap = new Y.Map() as YDatabaseFieldTypeOption;
  const typeOption = new Y.Map() as YMapFieldTypeOption;

  typeOptionMap.set(String(FieldType.DateTime), typeOption);

  typeOption.set(YjsDatabaseKey.time_format, TimeFormat.TwentyFourHour);
  typeOption.set(YjsDatabaseKey.date_format, DateFormat.Friendly);
  typeOption.set(YjsDatabaseKey.include_time, true);

  return typeOptionMap;
}

const FIELD_SWITCH_ROW_LOAD_CONCURRENCY = 8;
const fieldSwitchRequestVersions = new WeakMap<YDatabase, Map<FieldId, number>>();

function beginFieldSwitchRequest(database: YDatabase, fieldId: FieldId): number {
  let versions = fieldSwitchRequestVersions.get(database);

  if (!versions) {
    versions = new Map();
    fieldSwitchRequestVersions.set(database, versions);
  }

  const version = (versions.get(fieldId) ?? 0) + 1;

  versions.set(fieldId, version);
  return version;
}

function isCurrentFieldSwitchRequest(database: YDatabase, fieldId: FieldId, version: number): boolean {
  return fieldSwitchRequestVersions.get(database)?.get(fieldId) === version;
}

function getFieldSwitchDatabaseRow(rowDoc?: YDoc): YDatabaseRow | undefined {
  return rowDoc?.getMap(YjsEditorKey.data_section).get(YjsEditorKey.database_row) as YDatabaseRow | undefined;
}

function getFieldSwitchCell(rowDoc: YDoc, fieldId: FieldId): YDatabaseCell | undefined {
  return getFieldSwitchDatabaseRow(rowDoc)?.get(YjsDatabaseKey.cells)?.get(fieldId);
}

function getFieldSwitchCellData(rowDoc: YDoc, fieldId: FieldId, field: YDatabaseField): unknown {
  const cell = getFieldSwitchCell(rowDoc, fieldId);

  return cell ? parseYDatabaseCellToCell(cell, field).data : undefined;
}

function collectDatabaseRowIds(database: YDatabase, loadedRows: Record<RowId, YDoc>): RowId[] {
  const rowIds = new Set<RowId>(Object.keys(loadedRows));
  const views = database.get(YjsDatabaseKey.views);

  views?.forEach((view) => {
    const rowOrders = view.get(YjsDatabaseKey.row_orders)?.toArray() as Array<{ id?: RowId }> | undefined;

    rowOrders?.forEach(({ id }) => {
      if (id) rowIds.add(id);
    });
  });

  return Array.from(rowIds);
}

/**
 * Writes a formula's evaluated value into a real cell when the field leaves
 * Formula. Number, date and checkbox results become native cells of the new
 * type when it matches; everything else is stored as text and converted by the
 * normal cell transforms. Empty and failed results clear the cell.
 */
function materializeFormulaResult(
  cells: YDatabaseCells,
  existing: YDatabaseCell | undefined,
  fieldId: FieldId,
  targetType: FieldType,
  result: FormulaCellResult | undefined
) {
  // A Text cell from before the switch to Formula whose formatting needs a
  // newer client keeps its own text (rich text spec R49b).
  if (shouldSkipBulkRewrite(existing)) return;

  if (!result || result.error || result.value.type === 'empty' || (result.text === '' && !result.rawDate)) {
    cells.delete(fieldId);
    return;
  }

  const cell = existing ?? (new Y.Map() as YDatabaseCell);
  const now = String(dayjs().unix());

  if (!existing) {
    cells.set(fieldId, cell);
    cell.set(YjsDatabaseKey.created_at, now);
  }

  Array.from(cell.keys()).forEach((key) => {
    if (key !== YjsDatabaseKey.created_at) cell.delete(key);
  });
  cell.set(YjsDatabaseKey.last_modified, now);

  if (targetType === FieldType.Number && result.rawNumeric !== undefined) {
    cell.set(YjsDatabaseKey.field_type, FieldType.Number);
    cell.set(YjsDatabaseKey.data, formatNumberPlain(result.rawNumeric));
    return;
  }

  if (targetType === FieldType.DateTime && result.rawDate) {
    cell.set(YjsDatabaseKey.field_type, FieldType.DateTime);
    cell.set(YjsDatabaseKey.data, String(result.rawDate.start));
    cell.set(YjsDatabaseKey.include_time, result.rawDate.includeTime);
    if (result.rawDate.end !== undefined) {
      cell.set(YjsDatabaseKey.end_timestamp, String(result.rawDate.end));
      cell.set(YjsDatabaseKey.is_range, true);
    }

    return;
  }

  if (targetType === FieldType.Checkbox && result.rawBoolean !== undefined) {
    cell.set(YjsDatabaseKey.field_type, FieldType.Checkbox);
    cell.set(YjsDatabaseKey.data, result.rawBoolean ? 'Yes' : 'No');
    return;
  }

  cell.set(YjsDatabaseKey.field_type, FieldType.RichText);
  cell.set(YjsDatabaseKey.data, result.text);
}

function fieldSwitchRequiresEveryRow(sourceType: FieldType, targetType: FieldType): boolean {
  if (sourceType === targetType) return false;

  // Leaving Formula materializes every row's evaluated value into its cell.
  if (sourceType === FieldType.Formula) return true;

  if (sourceType === FieldType.CreatedTime || sourceType === FieldType.LastEditedTime) {
    return true;
  }

  if (
    [FieldType.CreatedBy, FieldType.LastEditedBy].includes(sourceType) ||
    [FieldType.CreatedBy, FieldType.LastEditedBy].includes(targetType)
  ) {
    return true;
  }

  return (
    (targetType === FieldType.SingleSelect || targetType === FieldType.MultiSelect) &&
    (sourceType === FieldType.RichText || sourceType === FieldType.Checklist)
  );
}

async function loadFieldSwitchRowDocs({
  rowMap,
  rowIds,
  ensureRow,
  onUnavailable,
}: {
  rowMap: Record<RowId, YDoc>;
  rowIds: RowId[];
  ensureRow?: (rowId: RowId) => Promise<YDoc | undefined> | void;
  /** Leaves such a row out, instead of failing. */
  onUnavailable?: (rowId: RowId) => void;
}): Promise<Record<RowId, YDoc>> {
  const rowDocs = { ...rowMap };
  const missingRowIds = rowIds.filter((rowId) => !getFieldSwitchDatabaseRow(rowDocs[rowId]));

  if (missingRowIds.length === 0) return rowDocs;
  if (!ensureRow) throw new Error('Cannot switch field type before every database row is available');

  const load = async (rowId: RowId) => {
    const openedRowDoc = await ensureRow(rowId);

    if (!openedRowDoc) {
      throw new Error(`Database row ${rowId} could not be opened for the field-type switch`);
    }

    const rowDoc = await waitForDatabaseRowHydration(openedRowDoc);

    if (!rowDoc) {
      throw new Error(`Database row ${rowId} did not hydrate before the field-type switch`);
    }

    rowDocs[rowId] = rowDoc;
  };

  for (let index = 0; index < missingRowIds.length; index += FIELD_SWITCH_ROW_LOAD_CONCURRENCY) {
    const batch = missingRowIds.slice(index, index + FIELD_SWITCH_ROW_LOAD_CONCURRENCY);

    await Promise.all(
      batch.map((rowId) =>
        load(rowId).catch((error: unknown) => {
          if (!onUnavailable) throw error;
          onUnavailable(rowId);
        })
      )
    );
  }

  return rowDocs;
}

/** Only auto-rename for untouched default fields (desktop parity). */
function nameFieldAfterType(field: YDatabaseField, oldFieldType: FieldType, fieldType: FieldType) {
  const lastModified = field.get(YjsDatabaseKey.last_modified);
  const createdAt = field.get(YjsDatabaseKey.created_at);
  const currentName = field.get(YjsDatabaseKey.name);
  const isNewField =
    createdAt !== undefined && lastModified !== undefined && String(createdAt) === String(lastModified);

  if (isNewField && (!currentName || currentName === getFieldName(oldFieldType))) {
    field.set(YjsDatabaseKey.name, getFieldName(fieldType));
  }

  field.set(YjsDatabaseKey.last_modified, String(dayjs().unix()));
}

export function useSwitchPropertyType() {
  const database = useDatabase();
  const sharedRoot = useSharedRoot();
  const rowMap = useRowMap();
  const currentUser = useCurrentUserOptional();
  const dateFormat = currentUser?.metadata?.[MetadataKey.DateFormat] as DateFormat | undefined;
  const timeFormat = currentUser?.metadata?.[MetadataKey.TimeFormat] as TimeFormat | undefined;
  const { databaseDoc, loadView, getViewIdFromDatabaseId, bindViewSync, ensureRow, createRow, workspaceId } =
    useDatabaseContext();

  return useCallback(
    (fieldId: string, fieldType: FieldType, guard: VerificationFieldGuard = {}) => {
      if (!rowMap) {
        throw new Error(`Row docs not found`);
      }

      const field = database.get(YjsDatabaseKey.fields)?.get(fieldId);

      if (!field) {
        throw new Error(`Field not found`);
      }

      assertFieldMutation(field, guard);
      const actualSourceType = Number(field.get(YjsDatabaseKey.type)) as FieldType;
      const sourceType = actualSourceType === FieldType.Verification ? getVerificationSourceType(field) : actualSourceType;
      const verificationSwitch = actualSourceType === FieldType.Verification || fieldType === FieldType.Verification;
      const skipsRelationHistory = sourceType === FieldType.Relation || fieldType === FieldType.Relation;
      const historyPolicy = verificationSwitch && !guard.undoable ? 'skip' : 'capture';
      const requestVersion = beginFieldSwitchRequest(database, fieldId);

      if (verificationSwitch && (fieldType === FieldType.Verification || sourceType === fieldType)) {
        const change = (currentGuard: VerificationFieldGuard) => executeOperations(sharedRoot, [() => {
          const current = database.get(YjsDatabaseKey.fields)?.get(fieldId);

          assertFieldMutation(current, currentGuard);
          if (fieldType === FieldType.Verification) {
            bindVerificationField(database, current, guard.verificationPropertyId ?? '');
            nameFieldAfterType(current, actualSourceType, fieldType);
          } else {
            current.set(YjsDatabaseKey.type, fieldType);
          }
        }], 'switchVerificationPropertyType', { type: 'field.switch-verification', policy: historyPolicy });

        if (guard.beforeChange) return guard.beforeChange().then(() => change({ ...guard, assertEditable: undefined }));
        change(guard);
        return Promise.resolve();
      }

      if (actualSourceType === fieldType) return Promise.resolve();

      const rowIds = collectDatabaseRowIds(database, rowMap);
      let changeGuard = guard;

      const performSwitch = (resolvedRowMap: Record<RowId, YDoc>, formulaContexts?: Map<RowId, ReadFieldValueContext>) => {
        const rows = Object.keys(resolvedRowMap);

        // Capture the relation option before the switch so we can clean up the
        // reciprocal field in the related database when leaving Relation. After
        // the switch, the type_option for Relation may be cleared/replaced and
        // the reciprocal pointer is no longer reachable from this field.
        const fieldBefore = database.get(YjsDatabaseKey.fields)?.get(fieldId);
        const oldFieldTypeBefore = sourceType;
        let conversionField = fieldBefore;

        if (fieldBefore && actualSourceType === FieldType.Verification) {
          const sourceDoc = new Y.Doc();

          conversionField = fieldBefore.clone() as YDatabaseField;
          sourceDoc.getMap('source').set('field', conversionField);
          conversionField.set(YjsDatabaseKey.type, sourceType);
        }

        const relationOptionToCleanUp =
          conversionField && oldFieldTypeBefore === FieldType.Relation && fieldType !== FieldType.Relation
            ? parseRelationTypeOption(conversionField)
            : null;
        // Like Notion, converting a formula keeps what it displayed. Evaluate
        // every row while the field is still a formula.
        const formulaResults = new Map<RowId, FormulaCellResult>();

        if (fieldBefore && oldFieldTypeBefore === FieldType.Formula) {
          const schema = readFormulaSchema(database.get(YjsDatabaseKey.fields));

          rows.forEach((rowId) => {
            const row = getFieldSwitchDatabaseRow(resolvedRowMap[rowId]);

            if (!row) return;
            formulaResults.set(
              rowId,
              evaluateFormulaCell({
                ...formulaContexts?.get(rowId),
                schema,
                field: conversionField,
                fieldId,
                row,
                rowId,
                format: { dateFormat, timeFormat },
              })
            );
          });
        }

        executeOperations(
          sharedRoot,
          [
            () => {
              const field = database.get(YjsDatabaseKey.fields)?.get(fieldId);

              if (!field) {
                throw new Error(`Field not found`);
              }

              assertFieldMutation(field, changeGuard);
              const oldFieldType = sourceType;

              let typeOptionMap = field?.get(YjsDatabaseKey.type_option);

              // Check if the field type is supported for type options
              if (
                [
                  FieldType.RichText,
                  FieldType.Number,
                  FieldType.SingleSelect,
                  FieldType.MultiSelect,
                  FieldType.Checklist,
                  FieldType.Checkbox,
                  FieldType.URL,
                  FieldType.DateTime,
                  FieldType.CreatedTime,
                  FieldType.LastEditedTime,
                  FieldType.CreatedBy,
                  FieldType.LastEditedBy,
                  FieldType.Media,
                  FieldType.Person,
                  FieldType.Translate,
                  FieldType.Rollup,
                  FieldType.Formula,
                ].includes(fieldType)
              ) {
                // Ensure the type option map is created
                if (!typeOptionMap) {
                  typeOptionMap = new Y.Map() as YDatabaseFieldTypeOption;

                  field.set(YjsDatabaseKey.type_option, typeOptionMap);
                }

                const typeOption = typeOptionMap.get(String(fieldType));

                // Check if the type option is created, if not, create it with default values
                // Otherwise, just ignore it
                if (typeOption === undefined || Array.from(typeOption.keys()).length === 0) {
                  const newTypeOption = new Y.Map() as YMapFieldTypeOption;

                  // Set default values for the type option
                  if ([FieldType.CreatedTime, FieldType.LastEditedTime, FieldType.DateTime].includes(fieldType)) {
                    // to DateTime
                    if (oldFieldType !== FieldType.DateTime) {
                      newTypeOption.set(YjsDatabaseKey.include_time, true);
                    }
                  } else if (fieldType === FieldType.Number) {
                    // to Number
                    newTypeOption.set(YjsDatabaseKey.format, NumberFormat.Num);
                  } else if ([FieldType.SingleSelect, FieldType.MultiSelect].includes(fieldType)) {
                    newTypeOption.set(YjsDatabaseKey.content, JSON.stringify({ disable_color: false, options: [] }));
                  } else if (fieldType === FieldType.URL) {
                    newTypeOption.set(YjsDatabaseKey.content, '');
                  } else if (fieldType === FieldType.Translate) {
                    newTypeOption.set(YjsDatabaseKey.language, AITranslateLanguage.English);
                  } else if (fieldType === FieldType.Person) {
                    initializePersonOptions(newTypeOption);
                  } else if (fieldType === FieldType.Media) {
                    const content = JSON.stringify({
                      hide_file_names: true,
                    });

                    newTypeOption.set(YjsDatabaseKey.content, content);
                  } else if (fieldType === FieldType.Rollup) {
                    newTypeOption.set(YjsDatabaseKey.relation_field_id, '');
                    newTypeOption.set(YjsDatabaseKey.target_field_id, '');
                    newTypeOption.set(YjsDatabaseKey.calculation_type, CalculationType.Count);
                    newTypeOption.set(YjsDatabaseKey.show_as, RollupDisplayMode.Calculated);
                    newTypeOption.set(YjsDatabaseKey.condition_value, '');
                  } else if (fieldType === FieldType.Formula) {
                    newTypeOption.set(YjsDatabaseKey.expression, '');
                    newTypeOption.set(YjsDatabaseKey.format, NumberFormat.Num);
                  }

                  typeOptionMap.set(String(fieldType), newTypeOption);
                }

                // Desktop transforms the target type option on every switch,
                // including when an older target entry already exists.
                if ([FieldType.SingleSelect, FieldType.MultiSelect].includes(fieldType)) {
                  const targetTypeOption = typeOptionMap.get(String(fieldType));
                  const target = parseSelectOptionTypeOptions(field, fieldType);
                  let options = [...(target.options ?? [])];

                  switch (oldFieldType) {
                    case FieldType.SingleSelect:
                    case FieldType.MultiSelect:
                      options = [...(parseSelectOptionTypeOptions(field, oldFieldType).options ?? [])];
                      break;

                    case FieldType.Checkbox:
                      if (!options.some((option) => option.name === 'Yes')) {
                        options.push({
                          id: nanoid(6),
                          name: 'Yes',
                          color: SelectOptionColor.OptionColor7,
                        });
                      }

                      if (!options.some((option) => option.name === 'No')) {
                        options.push({
                          id: nanoid(6),
                          name: 'No',
                          color: SelectOptionColor.OptionColor5,
                        });
                      }

                      break;

                    case FieldType.RichText:
                    case FieldType.Formula:
                      {
                        const names = new Set(options.map((option) => option.name.trim()));

                        Object.keys(resolvedRowMap).forEach((rowId) => {
                          const rowDoc = resolvedRowMap[rowId];

                          if (!rowDoc) return;
                          const result = formulaResults.get(rowId);
                          const cell = getFieldSwitchCell(rowDoc, fieldId);
                          const [data, isAmount] =
                            oldFieldType === FieldType.Formula
                              ? [result?.text, result?.rawNumeric !== undefined]
                              : [
                                  getFieldSwitchCellData(rowDoc, fieldId, conversionField ?? field),
                                  cell && getStoredCellFieldType(cell) === FieldType.Number,
                                ];

                          if (typeof data !== 'string') return;
                          // The comma of $1,234.50 does not separate two options.
                          const items = isAmount || names.has(data.trim()) ? [data] : data.split(',');

                          items.forEach((item) => {
                            const name = item.trim();

                            if (!name || names.has(name)) return;
                            names.add(name);
                            options.push({
                              id: nanoid(6),
                              name,
                              color: Object.values(SelectOptionColor)[options.length % 10],
                            });
                          });
                        });
                      }

                      break;

                    case FieldType.Checklist: {
                      const generated = new Map<string, SelectOption>();

                      Object.keys(resolvedRowMap).forEach((rowId) => {
                        const rowDoc = resolvedRowMap[rowId];

                        if (!rowDoc) return;
                        const data = getFieldSwitchCellData(rowDoc, fieldId, conversionField ?? field);
                        const checklist = typeof data === 'string' ? parseChecklistData(data) : null;

                        checklist?.options?.forEach((option) => {
                          if (option.name && !generated.has(option.name)) {
                            generated.set(option.name, option);
                          }
                        });
                      });

                      const names = new Set(options.map((option) => option.name));

                      generated.forEach((option, name) => {
                        if (names.has(name)) return;
                        names.add(name);
                        options.push(option);
                      });
                      break;
                    }
                  }

                  targetTypeOption?.set(
                    YjsDatabaseKey.content,
                    JSON.stringify({
                      ...target,
                      disable_color: 'disable_color' in target ? target.disable_color : false,
                      options,
                    })
                  );
                }
              }

              // When leaving Relation, drop reciprocal metadata from the preserved
              // Relation type_option entry. The reciprocal field in the related
              // database is being deleted in the post-switch cleanup; without
              // clearing this, a later switch back to Relation would skip
              // reciprocal recreation (because reciprocal_field_id is already set)
              // and silently break two-way sync.
              if (oldFieldType === FieldType.Relation && fieldType !== FieldType.Relation) {
                const relationTypeOption = typeOptionMap?.get(String(FieldType.Relation));

                if (relationTypeOption) {
                  relationTypeOption.delete(YjsDatabaseKey.reciprocal_field_id);
                  relationTypeOption.delete(YjsDatabaseKey.reciprocal_field_name);
                  relationTypeOption.set(YjsDatabaseKey.is_two_way, false);
                }
              }

              field.set(YjsDatabaseKey.type, fieldType);

              nameFieldAfterType(field, oldFieldType, fieldType);

              rows.forEach((row) => {
                const rowDoc = resolvedRowMap[row];
                // `row` is shadowed by the database row inside the action below.
                const switchRowId = row;

                if (!rowDoc) {
                  return;
                }

                getOrCreateDatabaseHistoryManager(databaseDoc).registerRowDoc(row, rowDoc);
                runDatabaseRowAction(
                  rowDoc,
                  {
                    type: skipsRelationHistory ? 'relation.switch-field-type-cell' : 'row.switch-field-type-cell',
                    rowId: row,
                    fieldId,
                    fieldType: skipsRelationHistory ? FieldType.Relation : undefined,
                    policy: skipsRelationHistory || verificationSwitch ? 'skip' : 'capture',
                  },
                  () => {
                    const rowSharedRoot = rowDoc.getMap(YjsEditorKey.data_section) as YSharedRoot;
                    const row = rowSharedRoot.get(YjsEditorKey.database_row);

                    if (!row) return;

                    const cells = row.get(YjsDatabaseKey.cells);
                    const cell = cells.get(fieldId);

                    // A cell whose formatting needs a newer client is never
                    // deleted or overwritten by a switch; it keeps its own
                    // text (rich text spec R49b). The legacy normalizer below
                    // skips it on its own when it would change its type.
                    if (shouldSkipBulkRewrite(cell)) return;

                    // Attribution values live only on the row map. Never retain an
                    // editable cell when entering the type or materialize the actor
                    // into a normal cell when leaving it.
                    if (
                      [FieldType.CreatedBy, FieldType.LastEditedBy].includes(oldFieldType) ||
                      [FieldType.CreatedBy, FieldType.LastEditedBy].includes(fieldType)
                    ) {
                      cells.delete(fieldId);
                      return;
                    }

                    // Created/LastEditedTime fields have no cell data of their own —
                    // the timestamp lives on the row meta. Materialize it into the
                    // cell so the value survives the switch (desktop parity:
                    // switch_to_field_type writes row.created_at / row.modified_at
                    // into the cell before transforming).
                    if (oldFieldType === FieldType.CreatedTime || oldFieldType === FieldType.LastEditedTime) {
                      const timestamp =
                        oldFieldType === FieldType.CreatedTime
                          ? row.get(YjsDatabaseKey.created_at)
                          : row.get(YjsDatabaseKey.last_modified);
                      const materialized = cell ?? (new Y.Map() as YDatabaseCell);

                      if (!cell) {
                        cells.set(fieldId, materialized);
                      }

                      // Desktop keeps the cell type aligned with the raw payload's
                      // encoding. The field carries the new presentation type.
                      materialized.set(YjsDatabaseKey.field_type, oldFieldType);
                      materialized.delete(YjsDatabaseKey.source_field_type);
                      materialized.set(
                        YjsDatabaseKey.data,
                        timestamp !== undefined && timestamp !== null ? String(timestamp) : ''
                      );
                      materialized.set(YjsDatabaseKey.last_modified, String(dayjs().unix()));

                      return;
                    }

                    if (oldFieldType === FieldType.Formula) {
                      materializeFormulaResult(
                        cells,
                        cell,
                        fieldId,
                        fieldType,
                        formulaResults.get(switchRowId)
                      );
                      return;
                    }

                    // New switches follow Desktop's model and leave ordinary cells
                    // untouched. Older Web cells stored the true data format in
                    // source_field_type; normalize only that legacy metadata so
                    // Desktop can decode it through cell.field_type as well.
                    if (cell) {
                      normalizeLegacyCellFieldType(cell);
                    }
                  }
                );
              });
            },
          ],
          'switchPropertyType',
          skipsRelationHistory
            ? { type: 'relation.switch-field-type', fieldId, fieldType: FieldType.Relation, policy: 'skip' }
            : { type: 'database.switch-field-type', fieldId, policy: historyPolicy }
        );

        if (relationOptionToCleanUp) {
          void deleteReciprocalRelationField({
            sourceDatabase: database,
            sourceDatabaseDoc: databaseDoc,
            relationOption: relationOptionToCleanUp,
            loadView,
            getViewIdFromDatabaseId,
            bindViewSync,
          });
        }
      };

      const requiresEveryRow = fieldSwitchRequiresEveryRow(sourceType, fieldType);
      const everyRowIsLoaded = rowIds.every((rowId) => Boolean(getFieldSwitchDatabaseRow(rowMap[rowId])));
      const formulaReferences =
        sourceType === FieldType.Formula
          ? collectFormulaExternalReferences(field, readFormulaSchema(database.get(YjsDatabaseKey.fields)))
          : undefined;
      const requiresExternalValues = Boolean(
        formulaReferences &&
          (formulaReferences.people || formulaReferences.relations.length || formulaReferences.rollups.length)
      );

      const requiresLoading = requiresEveryRow || requiresExternalValues;

      if ((!requiresEveryRow || everyRowIsLoaded) && !requiresExternalValues && !guard.beforeChange) {
        performSwitch(rowMap);
        return Promise.resolve();
      }

      // These conversions derive schema/cell data from every row. Change the
      // field only after off-screen row collabs hydrate, so a partial rowMap
      // cannot make Desktop and Web persist different results.
      const loadRowsAndSwitch = async () => {
        let resolvedRowMap = rowMap;
        let rowSetIsStable = false;
        let beforeChange = guard.beforeChange;
        // After the last step nothing that arrives late can stop the change any more.
        let isLastStepDone = false;
        const unavailableRowIds = new Set<RowId>();
        const formulaContexts = new Map<RowId, ReadFieldValueContext>();

        while (!rowSetIsStable) {
          const latestRowIds = collectDatabaseRowIds(database, resolvedRowMap);

          if (requiresLoading) {
            resolvedRowMap = await loadFieldSwitchRowDocs({
              rowMap: resolvedRowMap,
              rowIds: latestRowIds.filter((rowId) => !unavailableRowIds.has(rowId)),
              ensureRow,
              onUnavailable: isLastStepDone ? (rowId) => unavailableRowIds.add(rowId) : undefined,
            });
          }

          let inputsChanged = false;
          const changed = () => {
            inputsChanged = true;
          };

          const fields = database.get(YjsDatabaseKey.fields);
          const formulaField = fields?.get(fieldId);
          const loadedRows = Object.entries(resolvedRowMap).flatMap(([rowId, doc]) => {
            const row = getFieldSwitchDatabaseRow(doc);

            return row ? [{ rowId, row }] : [];
          });

          if (sourceType === FieldType.Formula && formulaField) {
            const references = collectFormulaExternalReferences(formulaField, readFormulaSchema(fields));
            const relatedDocuments = observeFormulaRelatedDocuments(
              { loadView, createRow, getViewIdFromDatabaseId },
              changed
            );

            fields?.observeDeep(changed);
            loadedRows.forEach(({ row }) => row.observeDeep(changed));
            try {
              // Bound row fan-out while awaiting all external inputs before any writes.
              for (let index = 0; index < loadedRows.length; index += FIELD_SWITCH_ROW_LOAD_CONCURRENCY) {
                await Promise.all(
                  loadedRows.slice(index, index + FIELD_SWITCH_ROW_LOAD_CONCURRENCY).map(async ({ rowId, row }) => {
                    const context = await resolveFormulaRowContext({
                      references,
                      row,
                      rowId,
                      database,
                      baseDoc: databaseDoc,
                      workspaceId,
                      loaders: relatedDocuments.loaders,
                    }).catch((error: unknown) => {
                      if (!isLastStepDone) throw error;
                    });

                    if (context) formulaContexts.set(rowId, context);
                  })
                );
              }
            } finally {
              relatedDocuments.dispose();
              fields?.unobserveDeep(changed);
              loadedRows.forEach(({ row }) => row.unobserveDeep(changed));
            }
          }

          if (!isCurrentFieldSwitchRequest(database, fieldId, requestVersion)) {
            throw new Error('Field-type switch was superseded by a newer request');
          }

          if (Number(fields?.get(fieldId)?.get(YjsDatabaseKey.type)) !== actualSourceType) {
            throw new Error('Field type changed while preparing the conversion');
          }

          // No await occurs between this stability check and performSwitch, so
          // another Yjs event cannot insert an unprocessed row before commit.
          const stableRowIds = collectDatabaseRowIds(database, resolvedRowMap);

          rowSetIsStable =
            !requiresLoading ||
            (!inputsChanged &&
              stableRowIds.every(
                (rowId) =>
                  unavailableRowIds.has(rowId) || Boolean(getFieldSwitchDatabaseRow(resolvedRowMap[rowId]))
              ));

          // Everything that can fail has been done, so now comes the step that cannot be taken back.
          // It awaits: rows and inputs that change meanwhile get another round.
          if (rowSetIsStable && beforeChange) {
            const step = beforeChange;

            beforeChange = undefined;
            await step();
            changeGuard = { ...guard, assertEditable: undefined };
            isLastStepDone = true;
            rowSetIsStable = false;
          }
        }

        performSwitch(resolvedRowMap, formulaContexts);
      };

      return loadRowsAndSwitch().catch((error: unknown) => {
        Log.warn('[useSwitchPropertyType] Field type was not changed', {
          fieldId,
          fieldType,
          error,
        });
        throw error;
      });
    },
    [
      bindViewSync,
      createRow,
      database,
      databaseDoc,
      dateFormat,
      ensureRow,
      getViewIdFromDatabaseId,
      loadView,
      sharedRoot,
      rowMap,
      timeFormat,
      workspaceId,
    ]
  );
}

export function useUpdateNumberTypeOption() {
  const database = useDatabase();
  const sharedRoot = useSharedRoot();

  return useCallback(
    (fieldId: string, format: NumberFormat) => {
      executeOperations(
        sharedRoot,
        [
          () => {
            const field = database.get(YjsDatabaseKey.fields)?.get(fieldId);

            if (!field) {
              throw new Error(`Field not found`);
            }

            let typeOptionMap = field?.get(YjsDatabaseKey.type_option);

            if (!typeOptionMap) {
              typeOptionMap = new Y.Map() as YDatabaseFieldTypeOption;

              field.set(YjsDatabaseKey.type_option, typeOptionMap);
            }

            const typeOption = typeOptionMap.get(String(FieldType.Number));

            if (!typeOption) {
              const newTypeOption = new Y.Map() as YMapFieldTypeOption;

              newTypeOption.set(YjsDatabaseKey.format, format);

              typeOptionMap.set(String(FieldType.Number), newTypeOption);
            } else {
              typeOption.set(YjsDatabaseKey.format, format);
            }

            field.set(YjsDatabaseKey.last_modified, String(dayjs().unix()));
          },
        ],
        'updateNumberTypeOption'
      );
    },
    [database, sharedRoot]
  );
}

export function useUpdateTranslateLanguage(fieldId: string) {
  const database = useDatabase();
  const sharedRoot = useSharedRoot();

  return useCallback(
    (language: AITranslateLanguage) => {
      executeOperations(
        sharedRoot,
        [
          () => {
            const field = database.get(YjsDatabaseKey.fields)?.get(fieldId);

            if (!field) {
              throw new Error(`Field not found`);
            }

            let typeOptionMap = field?.get(YjsDatabaseKey.type_option);

            if (!typeOptionMap) {
              typeOptionMap = new Y.Map() as YDatabaseFieldTypeOption;

              field.set(YjsDatabaseKey.type_option, typeOptionMap);
            }

            const typeOption = typeOptionMap.get(String(FieldType.Translate));

            if (!typeOption) {
              const newTypeOption = new Y.Map() as YMapFieldTypeOption;

              newTypeOption.set(YjsDatabaseKey.language, language);

              typeOptionMap.set(String(FieldType.Translate), newTypeOption);
            } else {
              typeOption.set(YjsDatabaseKey.language, language);
            }

            field.set(YjsDatabaseKey.last_modified, String(dayjs().unix()));
          },
        ],
        'updateTranslateLanguage'
      );
    },
    [database, fieldId, sharedRoot]
  );
}

export function useAddSelectOptionDispatch() {
  const database = useDatabase();
  const sharedRoot = useSharedRoot();

  return useCallback(
    (fieldId: string, option: SelectOption, explicitHistoryGroup?: object) => {
      const field = database.get(YjsDatabaseKey.fields)?.get(fieldId);

      if (!field) {
        throw new Error(`Field not found`);
      }

      // Validate before either history operation so a rejected choice cannot add a board column.
      if (!option.name.trim()) return;

      const current = parseSelectOptionTypeOptions(field).options;
      const existing = findSelectOptionByName(current, option.name);

      if (existing) return existing.id;
      if (current.some((item) => item?.id === option.id)) return;

      const historyGroup = explicitHistoryGroup ?? createDatabaseHistoryGroup();

      executeOperations(
        sharedRoot,
        [
          () => {
            const fieldType = Number(field.get(YjsDatabaseKey.type));

            let typeOptionMap = field?.get(YjsDatabaseKey.type_option);

            if (!typeOptionMap) {
              typeOptionMap = new Y.Map() as YDatabaseFieldTypeOption;

              field.set(YjsDatabaseKey.type_option, typeOptionMap);
            }

            let typeOption = typeOptionMap.get(String(fieldType));

            if (!typeOption) {
              typeOption = new Y.Map() as YMapFieldTypeOption;

              typeOptionMap.set(String(fieldType), typeOption);
            }

            // The fields API can create an empty map before the first choice is added.
            const content = typeOption.get(YjsDatabaseKey.content);
            const options =
              content === undefined ? { disable_color: false, options: [] } : readChoices(typeOption, content);
            const newOptions = [...options.options, option];

            writeChoices(typeOption, { ...options, options: newOptions });
          },
        ],
        'addSelectOption',
        { type: 'database.add-select-option', fieldId, historyGroup }
      );

      executeOperationWithAllViews(
        sharedRoot,
        database,
        (view) => {
          const groups = view?.get(YjsDatabaseKey.groups);

          const group = groups?.toArray().find((item) => {
            return item.get(YjsDatabaseKey.field_id) === fieldId;
          });

          if (group) {
            const columns = group.get(YjsDatabaseKey.groups);
            const optionId = option.id;

            const column = columns.toArray().find((candidate) => getDatabaseGroupColumnId(candidate) === optionId);

            if (!column) {
              columns.push([createYDatabaseGroupColumn({ id: optionId })]);
            }
          }
        },
        'insertSelectOptionToGroup',
        historyGroup
      );

      return option.id;
    },
    [database, sharedRoot]
  );
}

export function useAddSelectOption(fieldId: string) {
  const addSelectOption = useAddSelectOptionDispatch();

  return useCallback(
    (option: SelectOption, explicitHistoryGroup?: object) => {
      return addSelectOption(fieldId, option, explicitHistoryGroup);
    },
    [addSelectOption, fieldId]
  );
}

export function useReorderSelectFieldOptions(fieldId: string) {
  const database = useDatabase();
  const sharedRoot = useSharedRoot();
  const field = database.get(YjsDatabaseKey.fields)?.get(fieldId);

  if (!field) {
    throw new Error(`Field not found`);
  }

  return useCallback(
    (optionId: string, beforeId?: string) => {
      executeOperations(
        sharedRoot,
        [
          () => {
            const fieldType = Number(field.get(YjsDatabaseKey.type));

            let typeOptionMap = field?.get(YjsDatabaseKey.type_option);

            if (!typeOptionMap) {
              typeOptionMap = new Y.Map() as YDatabaseFieldTypeOption;

              field.set(YjsDatabaseKey.type_option, typeOptionMap);
            }

            let typeOption = typeOptionMap.get(String(fieldType));

            if (!typeOption) {
              typeOption = new Y.Map() as YMapFieldTypeOption;

              typeOption.set(
                YjsDatabaseKey.content,
                JSON.stringify({
                  disable_color: false,
                  options: [],
                })
              );

              typeOptionMap.set(String(fieldType), typeOption);
            }

            let content = typeOption.get(YjsDatabaseKey.content);

            if (!content) {
              content = JSON.stringify({
                disable_color: false,
                options: [],
              });
            }

            const data = readChoices(typeOption, content);

            const options = data.options;

            const index = options.findIndex((opt) => opt.id === optionId);
            const option = options[index];

            if (index === -1) {
              return;
            }

            const newOptions = [...options];
            const beforeIndex = newOptions.findIndex((opt) => opt.id === beforeId);

            if (beforeIndex === index) {
              return;
            }

            newOptions.splice(index, 1);

            if (beforeId === undefined || beforeIndex === -1) {
              newOptions.unshift(option);
            } else {
              const targetIndex = beforeIndex > index ? beforeIndex - 1 : beforeIndex;

              newOptions.splice(targetIndex + 1, 0, option);
            }

            writeChoices(typeOption, { ...data, options: newOptions });
          },
        ],
        'updateSelectOptions'
      );
    },
    [field, sharedRoot]
  );
}

export function useDeleteSelectOption(fieldId: string) {
  const database = useDatabase();
  const sharedRoot = useSharedRoot();

  return useCallback(
    (optionId: string, explicitHistoryGroup?: object) => {
      const field = database.get(YjsDatabaseKey.fields)?.get(fieldId);

      if (!field) {
        throw new Error(`Field not found`);
      }

      const historyGroup = explicitHistoryGroup ?? createDatabaseHistoryGroup();

      executeOperations(
        sharedRoot,
        [
          () => {
            const fieldType = Number(field.get(YjsDatabaseKey.type));

            if (![FieldType.SingleSelect, FieldType.MultiSelect].includes(fieldType)) {
              return;
            }

            let typeOptionMap = field?.get(YjsDatabaseKey.type_option);

            if (!typeOptionMap) {
              typeOptionMap = new Y.Map() as YDatabaseFieldTypeOption;

              field.set(YjsDatabaseKey.type_option, typeOptionMap);
            }

            let typeOption = typeOptionMap.get(String(fieldType));

            if (!typeOption) {
              typeOption = new Y.Map() as YMapFieldTypeOption;

              typeOption.set(
                YjsDatabaseKey.content,
                JSON.stringify({
                  disable_color: false,
                  options: [],
                })
              );

              typeOptionMap.set(String(fieldType), typeOption);
            }

            const content = typeOption.get(YjsDatabaseKey.content);

            if (!content) {
              throw new Error(`Content not found`);
            }

            const options = readChoices(typeOption, content);
            const newOptions = options.options.filter((opt) => opt.id !== optionId);

            writeChoices(typeOption, { ...options, options: newOptions });
          },
        ],
        'deleteSelectOption',
        { type: 'database.delete-select-option', fieldId, historyGroup }
      );

      executeOperationWithAllViews(
        sharedRoot,
        database,
        (view) => {
          const groups = view?.get(YjsDatabaseKey.groups);

          const group = groups?.toArray().find((item) => {
            return item.get(YjsDatabaseKey.field_id) === fieldId;
          });

          if (group) {
            const columns = group.get(YjsDatabaseKey.groups);
            const columnIndex = columns
              .toArray()
              .findIndex((candidate) => getDatabaseGroupColumnId(candidate) === optionId);

            if (columnIndex !== -1) {
              columns.delete(columnIndex);
            }
          }

          const filters = view?.get(YjsDatabaseKey.filters);
          const filter = filters?.toArray().find((filter) => filter.get(YjsDatabaseKey.field_id) === fieldId);

          if (filter) {
            const content = filter?.get(YjsDatabaseKey.content);
            const filterOptionIds = content?.split(',')?.filter((item) => item.trim() !== '') ?? [];

            if (filterOptionIds.includes(optionId)) {
              const newContent = filterOptionIds.filter((id) => id !== optionId).join(',');

              filter.set(YjsDatabaseKey.content, newContent);
            }
          }
        },
        'deleteSelectOptionFromGroup',
        historyGroup
      );
    },
    [database, fieldId, sharedRoot]
  );
}

export function useUpdateSelectOption(fieldId: string) {
  const database = useDatabase();
  const sharedRoot = useSharedRoot();

  return useCallback(
    (optionId: string, patch: Pick<SelectOption, 'name'> | Pick<SelectOption, 'color'>) => {
      const field = database.get(YjsDatabaseKey.fields)?.get(fieldId);
      const typeOption = getTypeOptions(field);
      const content = typeOption?.get(YjsDatabaseKey.content);

      if (!typeOption || !content) return;

      // Merge with the latest shared data. A peer may have changed the other attribute while the menu was open.
      const options = readChoices(typeOption, content);
      const current = options.options.find((item) => item?.id === optionId);

      if (!current) return;
      if ('name' in patch) {
        if (patch.name === current.name || !patch.name.trim()) return;
        if (findSelectOptionByName(options.options, patch.name, optionId)) return 'duplicate';
      } else if (patch.color === current.color) {
        return;
      }

      const next = options.options.map((item) => (item === current ? { ...item, ...patch } : item));

      executeOperations(
        sharedRoot,
        [() => writeChoices(typeOption, { ...options, options: next })],
        'updateSelectOption'
      );
    },
    [database, fieldId, sharedRoot]
  );
}

export function useUpdateDateTimeFieldFormat(fieldId: string) {
  const database = useDatabase();
  const sharedRoot = useSharedRoot();

  return useCallback(
    ({
      dateFormat,
      timeFormat,
      includeTime,
    }: {
      dateFormat?: DateFormat;
      timeFormat?: TimeFormat;
      includeTime?: boolean;
    }) => {
      executeOperations(
        sharedRoot,
        [
          () => {
            const field = database.get(YjsDatabaseKey.fields)?.get(fieldId);

            if (!field) {
              throw new Error(`Field not found`);
            }

            let typeOptionMap = field?.get(YjsDatabaseKey.type_option);

            if (!typeOptionMap) {
              typeOptionMap = new Y.Map() as YDatabaseFieldTypeOption;

              field.set(YjsDatabaseKey.type_option, typeOptionMap);
            }

            const fieldType = Number(field.get(YjsDatabaseKey.type));

            let typeOption = typeOptionMap.get(String(fieldType));

            if (!typeOption) {
              typeOption = new Y.Map() as YMapFieldTypeOption;
              typeOptionMap.set(String(FieldType.DateTime), typeOption);
            }

            if (dateFormat !== undefined) {
              typeOption.set(YjsDatabaseKey.date_format, dateFormat);
            }

            if (timeFormat !== undefined) {
              typeOption.set(YjsDatabaseKey.time_format, timeFormat);
            }

            if (includeTime !== undefined) {
              typeOption.set(YjsDatabaseKey.include_time, includeTime);
            }
          },
        ],
        'updateDateTimeFieldFormat'
      );
    },
    [database, fieldId, sharedRoot]
  );
}

export function useUpdateRelationDatabaseId(fieldId: string) {
  const database = useDatabase();
  const sharedRoot = useSharedRoot();
  const clearCells = useClearCellsWithFieldDispatch();

  return useCallback(
    (databaseId: string) => {
      // Check if the relation database id is dirty
      let isDirty = false;

      executeOperations(
        sharedRoot,
        [
          () => {
            const field = database.get(YjsDatabaseKey.fields)?.get(fieldId);

            if (!field) {
              throw new Error(`Field not found`);
            }

            let typeOptionMap = field?.get(YjsDatabaseKey.type_option);

            if (!typeOptionMap) {
              typeOptionMap = new Y.Map() as YDatabaseFieldTypeOption;

              field.set(YjsDatabaseKey.type_option, typeOptionMap);
            }

            const fieldType = Number(field.get(YjsDatabaseKey.type));

            let typeOption = typeOptionMap.get(String(fieldType));

            if (!typeOption) {
              typeOption = new Y.Map() as YMapFieldTypeOption;
              typeOptionMap.set(String(fieldType), typeOption);
            }

            // Check if the relation database id is dirty
            if (typeOption.get(YjsDatabaseKey.database_id) !== databaseId) {
              isDirty = true;
            }

            typeOption.set(YjsDatabaseKey.database_id, databaseId);
            if (isDirty) migrateRollupsForRelation(database, fieldId);

            field.set(YjsDatabaseKey.last_modified, String(dayjs().unix()));
          },
        ],
        'updateRelationDatabaseId',
        { type: 'relation.update-database-id', fieldId, fieldType: FieldType.Relation, policy: 'skip' }
      );

      // Clear cells when the relation database id is changed
      if (isDirty) {
        clearCells(fieldId);
      }
    },
    [database, fieldId, sharedRoot, clearCells]
  );
}

export function useUpdateRollupTypeOption(fieldId: string) {
  const database = useDatabase();
  const sharedRoot = useSharedRoot();

  return useCallback(
    (updates: {
      target_field_type?: FieldType;
      relation_field_id?: string;
      target_field_id?: string;
      calculation_type?: CalculationType;
      show_as?: RollupDisplayMode;
      condition_value?: string;
      visualization_type?: RollupShowAsType;
      visualization_color?: string;
      visualization_divisor?: number;
      visualization_show_number?: boolean;
    }) => {
      executeOperations(
        sharedRoot,
        [
          () => {
            const field = database.get(YjsDatabaseKey.fields)?.get(fieldId);

            if (!field) {
              throw new Error(`Field not found`);
            }

            const previousOption = parseRollupTypeOption(field);

            let typeOptionMap = field?.get(YjsDatabaseKey.type_option);

            if (!typeOptionMap) {
              typeOptionMap = new Y.Map() as YDatabaseFieldTypeOption;
              field.set(YjsDatabaseKey.type_option, typeOptionMap);
            }

            let typeOption = typeOptionMap.get(String(FieldType.Rollup));

            if (!typeOption) {
              typeOption = new Y.Map() as YMapFieldTypeOption;
              typeOptionMap.set(String(FieldType.Rollup), typeOption);
            }

            if (updates.relation_field_id !== undefined) {
              typeOption.set(YjsDatabaseKey.relation_field_id, updates.relation_field_id);
            }

            if (updates.target_field_id !== undefined) {
              typeOption.set(YjsDatabaseKey.target_field_id, updates.target_field_id);
            }

            if (updates.calculation_type !== undefined) {
              typeOption.set(YjsDatabaseKey.calculation_type, updates.calculation_type);
            }

            if (updates.show_as !== undefined) {
              typeOption.set(YjsDatabaseKey.show_as, updates.show_as);
            }

            if (updates.condition_value !== undefined) {
              typeOption.set(YjsDatabaseKey.condition_value, updates.condition_value);
            }

            if (updates.visualization_type !== undefined) {
              typeOption.set(YjsDatabaseKey.rollup_show_as_type, updates.visualization_type);
            }

            if (updates.visualization_color !== undefined) {
              typeOption.set(YjsDatabaseKey.rollup_show_as_color, updates.visualization_color);
            }

            if (updates.visualization_divisor !== undefined) {
              typeOption.set(YjsDatabaseKey.rollup_show_as_divisor, updates.visualization_divisor);
            }

            if (updates.visualization_show_number !== undefined) {
              typeOption.set(YjsDatabaseKey.rollup_show_as_show_number, updates.visualization_show_number);
            }

            const nextOption = parseRollupTypeOption(field);

            if (
              nextOption.show_as !== RollupDisplayMode.Calculated ||
              rollupResultType(nextOption) !== FieldType.Number
            ) {
              typeOption.set(YjsDatabaseKey.rollup_show_as_type, RollupShowAsType.Number);
            }

            migrateRollupFilters(database, fieldId, updates.target_field_type, previousOption);

            field.set(YjsDatabaseKey.last_modified, String(dayjs().unix()));
          },
        ],
        'updateRollupTypeOption'
      );
    },
    [database, fieldId, sharedRoot]
  );
}

export function useUpdateFormulaTypeOption(fieldId: string) {
  const database = useDatabase();
  const sharedRoot = useSharedRoot();

  return useCallback(
    (updates: {
      /** Storage-form expression (property references as prop("<field_id>")). */
      formula?: string;
      format?: NumberFormat;
      visualization_type?: RollupShowAsType;
      visualization_color?: string;
      visualization_divisor?: number;
      visualization_show_number?: boolean;
    }) => {
      executeOperations(
        sharedRoot,
        [
          () => {
            const field = database.get(YjsDatabaseKey.fields)?.get(fieldId);

            if (!field) {
              throw new Error(`Field not found`);
            }

            let typeOptionMap = field.get(YjsDatabaseKey.type_option);

            if (!typeOptionMap) {
              typeOptionMap = new Y.Map() as YDatabaseFieldTypeOption;
              field.set(YjsDatabaseKey.type_option, typeOptionMap);
            }

            let typeOption = typeOptionMap.get(String(FieldType.Formula));

            if (!typeOption) {
              typeOption = new Y.Map() as YMapFieldTypeOption;
              typeOptionMap.set(String(FieldType.Formula), typeOption);
            }

            if (updates.formula !== undefined) {
              typeOption.set(YjsDatabaseKey.expression, updates.formula);
            }

            if (updates.format !== undefined) {
              typeOption.set(YjsDatabaseKey.format, updates.format);
            }

            if (updates.visualization_type !== undefined) {
              typeOption.set(YjsDatabaseKey.rollup_show_as_type, updates.visualization_type);
            }

            if (updates.visualization_color !== undefined) {
              typeOption.set(YjsDatabaseKey.rollup_show_as_color, updates.visualization_color);
            }

            if (updates.visualization_divisor !== undefined) {
              typeOption.set(YjsDatabaseKey.rollup_show_as_divisor, updates.visualization_divisor);
            }

            if (updates.visualization_show_number !== undefined) {
              typeOption.set(YjsDatabaseKey.rollup_show_as_show_number, updates.visualization_show_number);
            }

            field.set(YjsDatabaseKey.last_modified, String(dayjs().unix()));
          },
        ],
        'updateFormulaTypeOption'
      );
    },
    [database, fieldId, sharedRoot]
  );
}

export function useAddSort() {
  const view = useDatabaseView();
  const sharedRoot = useSharedRoot();

  return useCallback(
    (fieldId: string) => {
      if (!view) return;
      executeOperations(
        sharedRoot,
        [
          () => {
            let sorts = view.get(YjsDatabaseKey.sorts);

            if (!sorts) {
              sorts = new Y.Array() as YDatabaseSorts;
              view.set(YjsDatabaseKey.sorts, sorts);
            }

            const isExist = sorts.toArray().some((sort) => {
              const sortFieldId = sort.get(YjsDatabaseKey.field_id);

              if (sortFieldId === fieldId) {
                return true;
              }

              return false;
            });

            if (isExist) {
              return;
            }

            const sort = new Y.Map() as YDatabaseSort;
            const id = `${nanoid(6)}`;

            sort.set(YjsDatabaseKey.id, id);
            sort.set(YjsDatabaseKey.field_id, fieldId);
            sort.set(YjsDatabaseKey.condition, SortCondition.Ascending);

            sorts.push([sort]);
          },
        ],
        'addSort'
      );
    },
    [view, sharedRoot]
  );
}

export function useRemoveSort() {
  const view = useDatabaseView();
  const sharedRoot = useSharedRoot();

  return useCallback(
    (sortId: string) => {
      if (!view) return;
      executeOperations(
        sharedRoot,
        [
          () => {
            const sorts = view.get(YjsDatabaseKey.sorts);

            if (!sorts) {
              return;
            }

            const index = sorts.toArray().findIndex((sort) => sort.get(YjsDatabaseKey.id) === sortId);

            if (index === -1) {
              return;
            }

            sorts.delete(index);
          },
        ],
        'removeSort'
      );
    },
    [view, sharedRoot]
  );
}

export function useUpdateSort() {
  const view = useDatabaseView();
  const sharedRoot = useSharedRoot();

  return useCallback(
    ({ sortId, fieldId, condition }: { sortId: string; fieldId?: string; condition?: SortCondition }) => {
      if (!view) return;
      executeOperations(
        sharedRoot,
        [
          () => {
            const sorts = view.get(YjsDatabaseKey.sorts);

            if (!sorts) {
              return;
            }

            const sort = sorts.toArray().find((sort) => sort.get(YjsDatabaseKey.id) === sortId);

            if (!sort) {
              return;
            }

            if (fieldId) {
              sort.set(YjsDatabaseKey.field_id, fieldId);
            }

            if (condition !== undefined) {
              sort.set(YjsDatabaseKey.condition, condition);
            }
          },
        ],
        'updateSort'
      );
    },
    [view, sharedRoot]
  );
}

export function useReorderSorts() {
  const view = useDatabaseView();
  const sharedRoot = useSharedRoot();

  return useCallback(
    (sortId: string, beforeId?: string) => {
      if (!view) return;
      executeOperations(
        sharedRoot,
        [
          () => {
            const sorts = view.get(YjsDatabaseKey.sorts);

            if (!sorts) {
              return;
            }

            const sortArray = sorts.toJSON() as {
              id: string;
            }[];

            const sourceIndex = sortArray.findIndex((sort) => sort.id === sortId);
            const targetIndex = beforeId !== undefined ? sortArray.findIndex((sort) => sort.id === beforeId) + 1 : 0;

            const sort = sorts.get(sourceIndex);

            // A copy Yjs can insert (native clients store enums as bigints).
            const newSort = cloneYValue(sort) as YDatabaseSort;

            sorts.delete(sourceIndex);

            let adjustedTargetIndex = targetIndex;

            if (targetIndex > sourceIndex) {
              adjustedTargetIndex -= 1;
            }

            sorts.insert(adjustedTargetIndex, [newSort]);
          },
        ],
        'reorderSort'
      );
    },
    [view, sharedRoot]
  );
}

// One implementation for both import paths: the filter editors route these
// through a detached filter store when one is provided.
export { useAddFilter, useRemoveFilter } from './dispatch/sort-filter';

export type { UpdateFilterParams } from './dispatch/filter-update';

export { useUpdateAdvancedFilter as useUpdateFilter } from './dispatch/sort-filter';

export function useUpdateFileMediaTypeOption(fieldId: string) {
  const database = useDatabase();
  const sharedRoot = useSharedRoot();

  return useCallback(
    ({ hideFileNames }: { hideFileNames: boolean }) => {
      executeOperations(
        sharedRoot,
        [
          () => {
            const field = database.get(YjsDatabaseKey.fields)?.get(fieldId);

            if (!field) {
              throw new Error(`Field not found`);
            }

            let typeOptionMap = field?.get(YjsDatabaseKey.type_option);

            if (!typeOptionMap) {
              typeOptionMap = new Y.Map() as YDatabaseFieldTypeOption;

              field.set(YjsDatabaseKey.type_option, typeOptionMap);
            }

            const typeOption = typeOptionMap.get(String(FieldType.Media));

            if (!typeOption) {
              const newTypeOption = new Y.Map() as YMapFieldTypeOption;

              newTypeOption.set(
                YjsDatabaseKey.content,
                JSON.stringify({
                  hide_file_names: hideFileNames,
                })
              );
              typeOptionMap.set(String(FieldType.Media), newTypeOption);
            } else {
              Log.debug('Updating file media type option', typeOption.toJSON());
              typeOption.set(
                YjsDatabaseKey.content,
                JSON.stringify({
                  hide_file_names: hideFileNames,
                })
              );
            }
          },
        ],
        'updateFileMediaType'
      );
    },
    [database, fieldId, sharedRoot]
  );
}

export function useUpdateCalendarSetting() {
  const viewId = useDatabaseViewId();
  const readOnly = useReadOnly();
  const sharedRoot = useSharedRoot();

  return useCallback(
    (settings: CalendarLayoutUpdate) => {
      const database = sharedRoot.get(YjsEditorKey.database);
      const view = database?.get(YjsDatabaseKey.views)?.get(viewId);

      if (readOnly || !view) return;
      executeOperations(sharedRoot, [() => updateCalendarLayoutSetting(view, settings)], 'updateCalendarSetting');
    },
    [sharedRoot, viewId, readOnly]
  );
}

export function useUpdateTimelineSetting() {
  const viewId = useDatabaseViewId();
  const readOnly = useReadOnly();
  const sharedRoot = useSharedRoot();

  return useCallback(
    (settings: TimelineLayoutUpdate) => {
      const database = sharedRoot.get(YjsEditorKey.database);
      const view = database?.get(YjsDatabaseKey.views)?.get(viewId);

      if (readOnly || !view) return;
      executeOperations(sharedRoot, [() => updateTimelineLayoutSetting(view, settings)], 'updateTimelineSetting');
    },
    [sharedRoot, viewId, readOnly]
  );
}

/**
 * Patch the dashboard view's layout setting (rows, global filters, widget
 * titles). Rows are normalized before they are written.
 */
export function useUpdateDashboardSetting() {
  const viewId = useDatabaseViewId();
  const readOnly = useReadOnly();
  const sharedRoot = useSharedRoot();

  return useCallback(
    (update: DashboardLayoutUpdate) => {
      const database = sharedRoot.get(YjsEditorKey.database);
      const view = database?.get(YjsDatabaseKey.views)?.get(viewId);

      if (readOnly || !view) return;
      executeOperations(sharedRoot, [() => updateDashboardLayoutSetting(view, update)], 'updateDashboardSetting');
    },
    [sharedRoot, viewId, readOnly]
  );
}

// Re-export advanced filter hooks from modular dispatch
export {
  useEnterAdvancedMode,
  useUpdateRootFilterType,
  useAddAdvancedFilter,
  useRemoveAdvancedFilter,
  useUpdateAdvancedFilter,
  useExitAdvancedMode,
  useClearAllFilters,
  useRebuildFilterTree,
  useAddAdvancedFilterAndRebuild,
  useRemoveAdvancedFilterAndRebuild,
  useUpdateAdvancedFilterAndRebuild,
} from './dispatch/sort-filter';

export type { ChartLayoutSetting } from '@/application/database-yjs/chart.type';

/**
 * Write chart settings: the base fields in `settings` and the
 * `chart-extended-settings.ts` fields in `extended` (`null` resets one), in one
 * undoable operation. Only the fields passed in are written, and unchanged
 * values are skipped (see `applyChartLayoutUpdate`).
 */
export function useUpdateChartSetting() {
  const view = useDatabaseView();
  const sharedRoot = useSharedRoot();

  return useCallback(
    (settings: Partial<ChartLayoutSetting>, extended?: ChartExtendedSettingsUpdate) => {
      executeOperations(
        sharedRoot,
        [
          () => {
            if (!view) {
              throw new Error(`Unable to update chart settings`);
            }

            let layoutSettings = view.get(YjsDatabaseKey.layout_settings);

            if (!layoutSettings) {
              layoutSettings = new Y.Map() as YDatabaseLayoutSettings;
              view.set(YjsDatabaseKey.layout_settings, layoutSettings);
            }

            const storedSetting: unknown = layoutSettings.get(CHART_LAYOUT_SETTINGS_KEY);
            // Like desktop's `get_or_init`, an entry that is not a map is replaced.
            const layoutSetting = storedSetting instanceof Y.Map ? storedSetting : new Y.Map<unknown>();

            if (layoutSetting !== storedSetting) {
              layoutSettings.set(CHART_LAYOUT_SETTINGS_KEY, layoutSetting);
            }

            applyChartLayoutUpdate(layoutSetting, settings, extended);
          },
        ],
        'updateChartSetting'
      );
    },
    [sharedRoot, view]
  );
}
