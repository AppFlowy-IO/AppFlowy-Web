import { type PointerEvent, useCallback, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { v4 as uuidv4 } from 'uuid';

import { captureAtomicCreationOwner } from '@/application/atomic-creation';
import { useDatabase, useDatabaseContext, useDatabaseView } from '@/application/database-yjs';
import { useNewRowDispatch } from '@/application/database-yjs/dispatch';
import { useLastingViewId } from '@/application/database-yjs/lasting-view';
import { getPrimaryFieldId } from '@/application/database-yjs/selector';
import {
  DatabaseRowTemplate,
  mergeTemplateViewDecorations,
  templateDecorationsNeedResolution,
} from '@/application/database-yjs/template';
import { templatePreview } from '@/application/database-yjs/template/draft-database';
import { duplicateTemplateArchive } from '@/application/database-yjs/template/duplicate';
import { useDatabaseRowTemplates } from '@/application/database-yjs/template/hooks';
import { freezeTemplate, TemplateScope } from '@/application/database-yjs/template/schedule';
import { getCachedProviderDoc } from '@/application/db';
import { rowDocumentIdFromRowId } from '@/application/row-document/lifecycle';
import { getCachedRowSubDoc } from '@/application/services/js-services/cache';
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
import { ReactComponent as TimeIcon } from '@/assets/icons/time.svg';
import { notify } from '@/components/_shared/notify';
import DragItem from '@/components/database/components/drag-and-drop/DragItem';
import { DragContext, useDragContextValue } from '@/components/database/components/drag-and-drop/useDragContext';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Button, buttonVariants } from '@/components/ui/button';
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
import { Progress } from '@/components/ui/progress';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { getErrorMessage } from '@/utils/errors';
import { Log } from '@/utils/log';

import { useDatabaseTemplateEditor } from './DatabaseTemplateEditor';
import { rowFocus, templateDialogAction, TemplateLabel } from './TemplateChoices';
import { TemplateRepeatDialog } from './TemplateRepeatDialog';

// Opening a submenu over a stationary pointer fires pointerleave on the
// covered item. Radix would focus the parent menu and close the submenu.
function keepSubmenuFocus(event: PointerEvent<HTMLElement>) {
  const target = event.relatedTarget;

  if (target instanceof Element && target.closest('[data-slot="dropdown-menu-sub-content"]')) {
    event.preventDefault();
  }
}

function DefaultCaption({ children }: { children: string }) {
  return (
    <span className='max-w-full text-xs font-normal text-text-action'>
      <TemplateLabel>{children}</TemplateLabel>
    </span>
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
  const database = useDatabase();
  const currentView = useDatabaseView();
  const { activeViewId, loadRowDocument, loadViewMeta, workspaceId, databaseDoc } = useDatabaseContext();
  const viewName = databaseName?.trim() || String(currentView?.get(YjsDatabaseKey.name) || 'this view');
  const { assertWritable, readOnly, createTemplate, insertTemplate, openTemplate, editor } =
    useDatabaseTemplateEditor(viewName);
  const linkedPreview = templatePreview(databaseDoc)?.linked;
  const createNewRow = useNewRowDispatch();
  const [repeatId, setRepeatId] = useState<string | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const cancelDelete = useRef<HTMLButtonElement>(null);
  const [pendingDelete, setPendingDelete] = useState<DatabaseRowTemplate | null>(null);
  const { templates, databaseDefaultId, viewDefaultId, store } = useDatabaseRowTemplates(
    menuOpen || editor !== null || pendingDelete !== null || repeatId !== null,
    activeViewId
  );
  const [templateListElement, setTemplateListElement] = useState<HTMLDivElement | null>(null);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const lastingViewId = useLastingViewId();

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
      notify.error(getErrorMessage(error));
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
      // A repeat rule stays when the widget that shows the template menu is removed.
      viewId: lastingViewId(activeViewId),
      assertCurrent: assertWritable,
      load: loadTemplateDocument,
    }),
    [workspaceId, database, databaseDoc, activeViewId, assertWritable, lastingViewId, loadTemplateDocument]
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
      openTemplate(source, template);
    },
    [workspaceId, assertWritable, prepareArchive, openTemplate]
  );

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

      if (!(await insertTemplate(store, duplicate))) return;
      const following = templates[templates.findIndex((item) => item.templateId === source.templateId) + 1];

      if (following) store.move(templateId, following.templateId);
    },
    [database, insertTemplate, prepareArchive, store, t, templates]
  );

  const repeatTemplate = templates.find((item) => item.templateId === repeatId);

  if (readOnly) return null;

  const newRowLabel = t('grid.createView', { defaultValue: 'New' });
  const templatesLabel = t('grid.rowTemplate.openTemplates', { defaultValue: 'Open database templates' });
  const emptyDefaultLabel =
    viewDefaultId === ''
      ? t('grid.rowTemplate.inheritDefault', { defaultValue: 'Use database default' })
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
            <Tooltip delayDuration={500}>
              <TooltipTrigger asChild>
                <Button
                  aria-label={newRowLabel}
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
                    <Progress aria-hidden className='[&_svg]:h-4 [&_svg]:w-4' />
                  ) : (
                    <PlusIcon aria-hidden='true' data-parity-id='dash-widget-tool-new__icon' />
                  )}
                </Button>
              </TooltipTrigger>
              <TooltipContent>{newRowLabel}</TooltipContent>
            </Tooltip>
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
            {busy ? <Progress aria-hidden className='[&_svg]:h-4 [&_svg]:w-4' /> : null}
            {newRowLabel}
          </Button>
        )}
        <DropdownMenu open={menuOpen} onOpenChange={setMenuOpen}>
          {!linkedPreview && (
            <Tooltip delayDuration={500}>
              <TooltipTrigger asChild>
                <DropdownMenuTrigger asChild>
                  <Button
                    aria-label={templatesLabel}
                    className={
                      iconVariant
                        ? 'h-6 w-5 shrink-0 rounded-none bg-transparent p-0 text-text-on-fill hover:bg-fill-theme-thick-hover focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-text-on-fill aria-expanded:bg-fill-theme-thick-hover [&_svg]:h-4 [&_svg]:w-4'
                        : `relative ${
                            small ? 'h-6 w-6' : 'h-7 w-7'
                          } before:bg-text-on-fill/30 rounded-l-none p-0 before:absolute before:left-0 before:top-1/2 before:h-4 before:w-px before:-translate-y-1/2 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-text-on-fill aria-expanded:bg-fill-theme-thick-hover`
                    }
                    disabled={busy}
                    data-testid='database-template-menu-trigger'
                  >
                    {iconVariant ? (
                      <ChevronDownIcon aria-hidden='true' data-parity-id='dash-widget-tool-new__chevron' />
                    ) : (
                      <ChevronDownIcon aria-hidden='true' className='h-4 w-4' />
                    )}
                  </Button>
                </DropdownMenuTrigger>
              </TooltipTrigger>
              <TooltipContent>{templatesLabel}</TooltipContent>
            </Tooltip>
          )}
          <DropdownMenuContent
            align='end'
            className='flex max-h-[min(400px,var(--radix-dropdown-menu-content-available-height))] w-[300px] min-w-0 max-w-[calc(100vw-16px)] flex-col overflow-y-auto bg-surface-layer-04'
            data-testid='database-template-menu'
          >
            <DropdownMenuLabel className='shrink-0 truncate font-normal'>
              <TemplateLabel>
                {t('grid.rowTemplate.templatesFor', {
                  databaseName: viewName,
                  defaultValue: `Templates for ${viewName}`,
                })}
              </TemplateLabel>
            </DropdownMenuLabel>
            <DropdownMenuSeparator className='mx-0 my-0 shrink-0' />
            {templates.length === 0 ? (
              <div className='shrink-0 p-4 text-center text-sm text-text-tertiary'>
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
                      {/* The transparent submenu offset must let clicks through to this row. */}
                      <div
                        className='flex min-w-0 flex-1 items-stretch [&>[data-radix-popper-content-wrapper]]:pointer-events-none'
                        data-testid={`database-template-row-${template.templateId}`}
                      >
                        <DropdownMenuItem
                          className='min-w-0 flex-1 rounded-200 px-1 py-1 text-sm focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-border-theme-thick'
                          onPointerLeave={keepSubmenuFocus}
                          onSelect={() =>
                            void runBusyAction('Failed to create row from template', () =>
                              createNewRow({ templateId: template.templateId, tailing: true, openAfterCreate: true })
                            )
                          }
                          data-testid={`database-template-${template.templateId}`}
                        >
                          <DocumentIcon className='text-icon-secondary' data-testid='database-template-document-icon' />
                          <span className='flex min-w-0 flex-1 flex-col items-start gap-0.5'>
                            <span className='max-w-full'>
                              <TemplateLabel>{template.name}</TemplateLabel>
                            </span>
                            {databaseDefaultId === template.templateId && (
                              <DefaultCaption>
                                {t('grid.rowTemplate.databaseDefaultBadge', { defaultValue: 'Database default' })}
                              </DefaultCaption>
                            )}
                            {viewDefaultId === template.templateId && (
                              <DefaultCaption>
                                {t('grid.rowTemplate.viewDefault', { defaultValue: 'View default' })}
                              </DefaultCaption>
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
                            <Tooltip delayDuration={500}>
                              <TooltipTrigger asChild>
                                <span className='flex h-5 w-5 items-center justify-center text-icon-secondary'>
                                  <MoreIcon />
                                </span>
                              </TooltipTrigger>
                              <TooltipContent side='top' sideOffset={4} className='max-w-xs break-words'>
                                {t('grid.rowTemplate.actionsFor', {
                                  name: template.name,
                                  defaultValue: `Actions for ${template.name}`,
                                })}
                              </TooltipContent>
                            </Tooltip>
                          </DropdownMenuSubTrigger>
                          {/* When the menu flips left, keep the name and any default captions visible above it. */}
                          <DropdownMenuSubContent className='pointer-events-auto max-h-[var(--radix-dropdown-menu-content-available-height)] max-w-[260px] overflow-y-auto border border-border-primary bg-surface-layer-04 data-[side=left]:mt-[var(--radix-dropdown-menu-trigger-height)] data-[side=left]:max-h-[calc(var(--radix-dropdown-menu-content-available-height)-var(--radix-dropdown-menu-trigger-height))]'>
                            <DropdownMenuItem
                              className={rowFocus}
                              data-testid={`database-template-repeat-${template.templateId}`}
                              onSelect={() => setRepeatId(template.templateId)}
                            >
                              <TimeIcon aria-hidden className='text-icon-primary' />
                              {t('grid.rowTemplate.repeating', { defaultValue: 'Repeat' })}
                              <ChevronDownIcon aria-hidden className='ml-auto text-icon-secondary' />
                            </DropdownMenuItem>
                            {activeViewId && (
                              <DropdownMenuItem
                                className={rowFocus}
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
                                <TemplateLabel>
                                  {viewDefaultId === template.templateId
                                    ? t('grid.rowTemplate.inheritDefault', {
                                        defaultValue: 'Use database default',
                                      })
                                    : t('grid.rowTemplate.forThisView', {
                                        defaultValue: 'Set as default for this view',
                                      })}
                                </TemplateLabel>
                              </DropdownMenuItem>
                            )}
                            <DropdownMenuItem
                              className={rowFocus}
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
                              <TemplateLabel>
                                {databaseDefaultId === template.templateId
                                  ? t('grid.rowTemplate.clearDatabaseDefault', {
                                      defaultValue: 'Clear database default',
                                    })
                                  : t('grid.rowTemplate.databaseDefault', { defaultValue: 'Set as database default' })}
                              </TemplateLabel>
                            </DropdownMenuItem>
                            <DropdownMenuItem
                              className={rowFocus}
                              onSelect={() =>
                                void runBusyAction('Failed to open database template', () => editTemplate(template))
                              }
                              data-testid={`database-template-edit-${template.templateId}`}
                            >
                              <EditIcon data-testid='database-template-edit-icon' />{' '}
                              {t('button.edit', { defaultValue: 'Edit' })}
                            </DropdownMenuItem>
                            <DropdownMenuItem
                              className={rowFocus}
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
                              className={rowFocus}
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
                className={`${rowFocus} min-w-0 flex-1 gap-2 text-sm`}
                onSelect={() =>
                  void runBusyAction('Failed to create empty database row', () =>
                    createNewRow({ skipDefaultTemplate: true, tailing: true, openAfterCreate: true })
                  )
                }
                onPointerLeave={keepSubmenuFocus}
                data-testid='database-template-empty-row'
              >
                <DocumentIcon className='text-icon-secondary' />
                <span className='flex min-w-0 flex-1 flex-col items-start gap-0.5'>
                  {t('grid.rowTemplate.emptyRow', { defaultValue: 'Empty row' })}
                  {viewDefaultId === '' && (
                    <DefaultCaption>
                      {t('grid.rowTemplate.viewDefault', { defaultValue: 'View default' })}
                    </DefaultCaption>
                  )}
                </span>
              </DropdownMenuItem>
              {(templates.length > 0 || viewDefaultId === '') && activeViewId && (
                <Tooltip delayDuration={500}>
                  <TooltipTrigger asChild>
                    <DropdownMenuItem
                      className={`${rowFocus} w-8 shrink-0 justify-center px-0 text-icon-secondary`}
                      aria-label={emptyDefaultLabel}
                      onPointerLeave={keepSubmenuFocus}
                      data-testid='database-template-empty-default'
                      onSelect={() => store.setViewDefault(activeViewId, viewDefaultId === '' ? undefined : '')}
                    >
                      {viewDefaultId === '' ? <CheckCircleFilledIcon /> : <CheckCircleOutlinedIcon />}
                    </DropdownMenuItem>
                  </TooltipTrigger>
                  <TooltipContent>{emptyDefaultLabel}</TooltipContent>
                </Tooltip>
              )}
            </div>
            <DropdownMenuSeparator className='mx-0 my-0 shrink-0' />
            <DropdownMenuItem
              className={`${rowFocus} shrink-0 text-sm text-text-action`}
              onSelect={() => void runBusyAction('Failed to create database template', () => createTemplate(store))}
              onPointerLeave={keepSubmenuFocus}
              data-testid='database-template-create'
            >
              <PlusIcon aria-hidden className='text-icon-info-thick' data-testid='database-template-create-icon' />{' '}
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
      {editor}
      <AlertDialog
        open={pendingDelete !== null}
        onOpenChange={(open) => {
          if (!open) setPendingDelete(null);
        }}
      >
        <AlertDialogContent
          showCloseButton
          onOpenAutoFocus={(event) => {
            // Radix sees two cancel actions. Give Enter to the labeled one.
            event.preventDefault();
            cancelDelete.current?.focus();
          }}
          closeLabel={t('button.close', { defaultValue: 'Close' })}
          data-testid='database-template-delete-dialog'
          className='flex max-h-[calc(100dvh-1rem)] flex-col sm:max-w-[400px]'
        >
          <AlertDialogHeader className='min-h-0 text-left'>
            <AlertDialogTitle className='shrink-0 pr-8 text-base font-bold'>
              {t('grid.rowTemplate.deleteTemplate', { defaultValue: 'Delete template?' })}
            </AlertDialogTitle>
            <AlertDialogDescription className='overflow-y-auto break-words'>
              {pendingDelete &&
                t('grid.rowTemplate.deleteTemplateConfirmation', {
                  templateName: pendingDelete.name,
                  defaultValue: `Are you sure you want to delete "${pendingDelete.name}"?`,
                })}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter className='shrink-0 flex-row flex-wrap justify-end gap-3'>
            <AlertDialogCancel asChild>
              <Button ref={cancelDelete} variant='outline' className={templateDialogAction}>
                {t('button.cancel', { defaultValue: 'Cancel' })}
              </Button>
            </AlertDialogCancel>
            <AlertDialogAction
              className={buttonVariants({
                variant: 'destructive',
                className: templateDialogAction,
              })}
              data-testid='database-template-delete-confirm'
              onClick={() => {
                if (pendingDelete) store.delete(pendingDelete.templateId);
              }}
            >
              {t('button.delete', { defaultValue: 'Delete' })}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

export default DatabaseTemplateButton;
