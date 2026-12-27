import { TFunction } from 'i18next';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { parseRelationTypeOption, useFieldSelector } from '@/application/database-yjs';
import { RelationLimit } from '@/application/database-yjs/fields/relation/relation.type';
import { YjsDatabaseKey } from '@/application/types';
import { ReactComponent as CountIcon } from '@/assets/icons/count.svg';
import { ReactComponent as DatabaseIcon } from '@/assets/icons/database.svg';
import { ReactComponent as TwoWayRelationIcon } from '@/assets/icons/two_way_relation.svg';
import PageIcon from '@/components/_shared/view-icon/PageIcon';
import { useRelationData } from '@/components/database/components/property/relation/useRelationData';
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
import {
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuItemTick,
  DropdownMenuLabel,
  DropdownMenuPortal,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
} from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { Progress } from '@/components/ui/progress';
import { SearchInput } from '@/components/ui/search-input';
import { Switch } from '@/components/ui/switch';

import { RelationDatabaseLabel, useCurrentRelationCandidate } from './RelationDatabaseLabel';

const RECIPROCAL_NAME_DEBOUNCE_MS = 300;

function relationLimitLabel(t: TFunction, limit: RelationLimit) {
  return limit === RelationLimit.OneOnly ? t('grid.relation.limitOnePage') : t('grid.relation.limitNoLimit');
}

/**
 * Trailing value on a row, matching desktop's `AFTextMenuItem` trailing slot:
 * `caption.standard` (12px/400) in `textColorScheme.secondary`.
 */
function RowValue({ children }: { children: React.ReactNode }) {
  return <span className='flex min-w-0 items-center gap-1 text-xs text-text-secondary'>{children}</span>;
}

function RelationPropertyMenuContent({ fieldId }: { fieldId: string }) {
  const { t } = useTranslation();
  const { field } = useFieldSelector(fieldId);
  const {
    loading,
    selectedView,
    setSelectedView,
    onUpdateDatabaseId,
    onUpdateTypeOption,
    databaseCandidates,
    relationOption,
    relatedDatabaseId,
  } = useRelationData(fieldId);
  const currentCandidate = useCurrentRelationCandidate(databaseCandidates);
  const [databaseQuery, setDatabaseQuery] = useState('');
  const filteredCandidates = useMemo(() => {
    const query = databaseQuery.trim().toLowerCase();

    if (!query) return databaseCandidates;

    return databaseCandidates.filter((candidate) => candidate.displayView.name?.toLowerCase().includes(query));
  }, [databaseCandidates, databaseQuery]);
  const sourceLimit = relationOption?.source_limit ?? RelationLimit.NoLimit;
  const isTwoWay = Boolean(relationOption?.is_two_way);
  const [updating, setUpdating] = useState(false);
  const [confirmDisable, setConfirmDisable] = useState<string>();
  const twoWayMenu = useRef<HTMLDivElement>(null);
  const twoWayDisabled = !relatedDatabaseId;
  const fieldName = field?.get(YjsDatabaseKey.name) ?? '';

  // Desktop seeds the reciprocal name from the type option, falling back to the
  // relation field's own name (`_TwoWayRelationPopoverContentState.initState`).
  const persistedReciprocalName = relationOption?.reciprocal_field_name || fieldName;
  // The input needs local state while typing, but the persisted value can also
  // change underneath us (our own debounced write, or a remote edit). Adjust
  // during render rather than syncing in an effect, which would cost an extra
  // commit per change and silently drop `fieldName` from the dependencies.
  const [reciprocalDraft, setReciprocalDraft] = useState<string | null>(null);
  const [seededFrom, setSeededFrom] = useState(persistedReciprocalName);
  const pendingRename = useRef<{ timer: ReturnType<typeof setTimeout>; save: () => void }>();

  if (persistedReciprocalName !== seededFrom) {
    setSeededFrom(persistedReciprocalName);
    setReciprocalDraft(null);
  }

  const reciprocalName = reciprocalDraft ?? persistedReciprocalName;

  const flushRename = useCallback(() => {
    const pending = pendingRename.current;

    if (!pending) return;
    clearTimeout(pending.timer);
    pendingRename.current = undefined;
    pending.save();
  }, []);

  // Radix can unmount the input on an outside click before the browser fires blur.
  useEffect(() => flushRename, [flushRename]);

  const handleReciprocalNameChange = (value: string) => {
    setReciprocalDraft(value);
    clearTimeout(pendingRename.current?.timer);
    pendingRename.current = undefined;
    const name = value.trim();

    if (!name || name === persistedReciprocalName || !field) return;
    pendingRename.current = {
      timer: setTimeout(flushRename, RECIPROCAL_NAME_DEBOUNCE_MS),
      save: () => {
        const current = parseRelationTypeOption(field);

        if (
          !current.is_two_way ||
          current.database_id !== relatedDatabaseId ||
          current.reciprocal_field_id !== relationOption?.reciprocal_field_id ||
          current.reciprocal_field_name !== relationOption?.reciprocal_field_name
        ) {
          return;
        }

        void onUpdateTypeOption({ reciprocal_field_name: name });
      },
    };
  };

  const updateTwoWay = async (enabled: boolean) => {
    if (twoWayDisabled || updating) return;
    setUpdating(true);
    try {
      await onUpdateTypeOption(
        enabled
          ? { is_two_way: true, reciprocal_field_name: relationOption?.reciprocal_field_name || fieldName }
          : { is_two_way: false }
      );
    } finally {
      setUpdating(false);
    }
  };

  return (
    <>
      <DropdownMenuSeparator />
      <DropdownMenuGroup>
        {/* Desktop's section header is `caption.standard` — 12px/400. */}
        <DropdownMenuLabel className='font-normal'>{t('grid.relation.relatedDatabasePlaceLabel')}</DropdownMenuLabel>

        <DropdownMenuSub>
          <DropdownMenuSubTrigger>
            <DatabaseIcon className='h-5 w-5 shrink-0 text-icon-primary' />
            <span className='flex-1'>{t('grid.relation.dataSource')}</span>
            <RowValue>
              {loading ? (
                <Progress variant={'primary'} />
              ) : (
                <>
                  {selectedView ? (
                    <PageIcon
                      className='flex !h-5 !w-5 shrink-0 items-center justify-center text-xl'
                      iconSize={20}
                      view={selectedView}
                    />
                  ) : null}
                  <span className='truncate'>
                    {selectedView?.name || t('grid.relation.relatedDatabasePlaceholder')}
                  </span>
                </>
              )}
            </RowValue>
          </DropdownMenuSubTrigger>
          <DropdownMenuPortal>
            {/* `_DatabaseList`: 320 wide, search field, then the scrolling list. */}
            <DropdownMenuSubContent className={'w-[320px] p-0'}>
              <div className={'p-2'}>
                <SearchInput
                  value={databaseQuery}
                  onChange={(event) => setDatabaseQuery(event.target.value)}
                  onKeyDown={(event) => event.stopPropagation()}
                  placeholder={t('grid.relation.search')}
                />
              </div>
              <div className={'appflowy-scroller max-h-[520px] overflow-y-auto px-2 pb-2'}>
                {filteredCandidates.length === 0 ? (
                  <div className={'flex h-8 items-center justify-center text-sm text-text-secondary'}>
                    {t('inlineActions.noResults')}
                  </div>
                ) : (
                  filteredCandidates.map((candidate) => (
                    <DropdownMenuItem
                      key={candidate.databaseId}
                      className={'items-start'}
                      onSelect={() => {
                        setSelectedView(candidate.displayView);
                        void onUpdateDatabaseId(candidate.databaseId);
                      }}
                    >
                      <PageIcon
                        className='mt-0.5 flex !h-5 !w-5 shrink-0 items-center justify-center text-xl'
                        iconSize={20}
                        view={candidate.displayView}
                      />
                      <RelationDatabaseLabel candidate={candidate} current={currentCandidate} />
                      {candidate.databaseId === relatedDatabaseId && <DropdownMenuItemTick />}
                    </DropdownMenuItem>
                  ))
                )}
              </div>
            </DropdownMenuSubContent>
          </DropdownMenuPortal>
        </DropdownMenuSub>

        <DropdownMenuSub>
          <DropdownMenuSubTrigger>
            <CountIcon className='h-5 w-5 shrink-0 text-icon-primary' />
            <span className='flex-1'>{t('grid.relation.limit')}</span>
            <RowValue>
              <span className='truncate'>{relationLimitLabel(t, sourceLimit)}</span>
            </RowValue>
          </DropdownMenuSubTrigger>
          <DropdownMenuPortal>
            <DropdownMenuSubContent className={'w-[240px]'}>
              {[RelationLimit.NoLimit, RelationLimit.OneOnly].map((limit) => (
                <DropdownMenuItem
                  key={limit}
                  onSelect={() => {
                    void onUpdateTypeOption({ source_limit: limit });
                  }}
                >
                  <span className='flex-1'>{relationLimitLabel(t, limit)}</span>
                  {sourceLimit === limit && <DropdownMenuItemTick />}
                </DropdownMenuItem>
              ))}
            </DropdownMenuSubContent>
          </DropdownMenuPortal>
        </DropdownMenuSub>

        <DropdownMenuSub>
          <DropdownMenuSubTrigger
            disabled={twoWayDisabled}
            onPointerLeave={(event) => {
              // A direct jump into the submenu must not move focus back to the outer menu.
              if (event.relatedTarget instanceof Node && twoWayMenu.current?.contains(event.relatedTarget)) {
                event.preventDefault();
              }
            }}
          >
            <TwoWayRelationIcon className='h-5 w-5 shrink-0 text-icon-primary' />
            <span className='flex-1'>{t('grid.relation.twoWayRelation')}</span>
            <RowValue>
              <span className='truncate'>{isTwoWay ? t('grid.relation.on') : t('grid.relation.off')}</span>
            </RowValue>
          </DropdownMenuSubTrigger>
          <DropdownMenuPortal>
            {/* `_TwoWayRelationPopoverContent`: 320 wide, unpadded shell. */}
            <DropdownMenuSubContent ref={twoWayMenu} className={'w-[320px] p-0'}>
              <div className={'px-2 pt-2'}>
                <label className='flex min-h-[32px] cursor-pointer items-center gap-[10px] rounded-300 px-2 py-1 text-sm'>
                  <span className='flex-1'>{t('grid.relation.enable')}</span>
                  <Switch
                    checked={isTwoWay}
                    data-testid='relation-two-way-enable'
                    disabled={twoWayDisabled || updating}
                    onCheckedChange={(enabled) => {
                      if (enabled) void updateTwoWay(true);
                      else setConfirmDisable(relationOption?.reciprocal_field_id ?? '');
                    }}
                  />
                </label>
              </div>
              <DropdownMenuSeparator />
              <div className={'px-4 pb-4 pt-1'}>
                <div className={'mb-1 text-xs font-medium text-text-secondary'}>
                  {t('grid.relation.propertyNameInRelatedDatabase')}
                </div>
                <Input
                  data-testid='relation-reciprocal-name'
                  value={reciprocalName}
                  disabled={!isTwoWay || updating}
                  onChange={(event) => handleReciprocalNameChange(event.target.value)}
                  onBlur={flushRename}
                  onKeyDown={(event) => {
                    event.stopPropagation();
                    if (event.key === 'Enter' && !event.nativeEvent.isComposing) flushRename();
                  }}
                />
              </div>
            </DropdownMenuSubContent>
          </DropdownMenuPortal>
        </DropdownMenuSub>
      </DropdownMenuGroup>
      <AlertDialog
        open={isTwoWay && confirmDisable === (relationOption?.reciprocal_field_id ?? '')}
        onOpenChange={(open) => {
          if (!open) setConfirmDisable(undefined);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('grid.relation.disableTwoWayRelationTitle')}</AlertDialogTitle>
            <AlertDialogDescription>{t('grid.relation.disableTwoWayRelationDescription')}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t('button.cancel')}</AlertDialogCancel>
            <AlertDialogAction onClick={() => void updateTwoWay(false)}>{t('button.confirm')}</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

export default RelationPropertyMenuContent;
