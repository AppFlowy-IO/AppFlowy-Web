import { type ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import type { AggregateSnapshot, AggregateUpdate } from '@/application/integrations/meeting-aggregate';
import { DatabaseViewLayout } from '@/application/types';
import { ReactComponent as DownIcon } from '@/assets/icons/alt_arrow_down.svg';
import { ReactComponent as DescendingIcon } from '@/assets/icons/arrow_down.svg';
import { ReactComponent as AscendingIcon } from '@/assets/icons/arrow_up.svg';
import { ReactComponent as PropertiesIcon } from '@/assets/icons/database/checklist.svg';
import { ReactComponent as DatabaseIcon } from '@/assets/icons/database.svg';
import { ReactComponent as GroupIcon } from '@/assets/icons/group.svg';
import { ReactComponent as HideIcon } from '@/assets/icons/hide.svg';
import { ReactComponent as PlusIcon } from '@/assets/icons/plus.svg';
import { ReactComponent as SettingsIcon } from '@/assets/icons/settings.svg';
import { ReactComponent as ShowIcon } from '@/assets/icons/show.svg';
import { DatabaseSourceIcon } from '@/components/_shared/view-icon/PageIcon';
import { DatabaseConditionButton } from '@/components/database/components/conditions/DatabaseConditionButton';
import { DatabaseConditionsBar } from '@/components/database/components/conditions/DatabaseConditionsBar';
import { DatabasePropertyPicker } from '@/components/database/components/conditions/DatabasePropertyPicker';
import { FilterChipButton } from '@/components/database/components/filters/FilterChipButton';
import { GridSettingsMenu } from '@/components/database/components/settings/GridSettingsMenu';
import { rowFocus, TemplateLabel } from '@/components/database/components/template/TemplateChoices';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuItemTick,
  DropdownMenuPortal,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { SearchInput } from '@/components/ui/search-input';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { useAppLocale } from '@/i18n/useAppLocale';

import { fields, filterValues, isField, normalizeMeetingSearch, sortSetting, visibleFields, type Field } from './meeting-query';
import { MeetingFieldIcon, useFieldLabel } from './MeetingField';
import { focus } from './MeetingSection';

import type { MeetingRecord, MeetingSource } from './meeting-source-rows';

export interface ViewProps {
  snapshot: AggregateSnapshot;
  update: (change: AggregateUpdate) => void;
}

interface Props extends ViewProps {
  sources: MeetingSource[];
  rows: MeetingRecord[];
  onCreateDatabase?: () => void;
  onPrivate?: () => void;
  onSettings?: () => void;
}

function filterLabel(field: Field, value: string, sources: MeetingSource[], unavailable: string, empty: string) {
  if (!value) return empty;
  return field === 'filedIn' ? sources.find((s) => s.databaseId === value)?.name || unavailable : value;
}

function FilterValues({
  field,
  rows,
  sources,
  snapshot,
  update,
  close,
}: Pick<Props, 'snapshot' | 'update' | 'rows' | 'sources'> & { field: Field; close: () => void }) {
  const { t } = useTranslation();
  const label = useFieldLabel();
  const [query, setQuery] = useState('');
  const [limit, setLimit] = useState(100);
  const locale = useAppLocale();
  const current = snapshot.filters[field];
  const values = useMemo(() => {
    const options = new Set<string>();

    for (const row of rows) {
      for (const value of filterValues(row, field)) options.add(value);
    }

    if (current !== undefined) options.add(current);
    return Array.from(options, (value) => ({
      value,
      name: filterLabel(field, value, sources, t('meetings.unavailableSource'), t('meetings.emptyValue')),
    })).sort((a, b) => a.name.localeCompare(b.name, locale));
  }, [field, rows, sources, current, t, locale]);
  const needle = normalizeMeetingSearch(query.trim());
  const matches = needle ? values.filter(({ name }) => normalizeMeetingSearch(name).includes(needle)) : values;
  const select = (value: string | null) => {
    update({ filters: { [field]: value } });
    close();
  };

  return (
    <PopoverContent
      align='start'
      onCloseAutoFocus={(e) => e.preventDefault()}
      className='w-80 p-2'
      data-testid={`meetings-filter-${field}`}
    >
      <SearchInput
        aria-label={label(field)}
        placeholder={label(field)}
        value={query}
        onChange={(e) => {
          setQuery(e.target.value);
          setLimit(100);
        }}
      />
      <div className='appflowy-scroller mt-2 max-h-[280px] overflow-y-auto'>
        {current !== undefined && (
          <Button className={`${rowFocus} w-full justify-start`} variant='ghost' onClick={() => select(null)}>
            {t('grid.settings.deleteFilter')}
          </Button>
        )}
        {matches.slice(0, limit).map(({ value, name }) => (
          <Button
            key={value}
            variant='ghost'
            className={`${rowFocus} w-full justify-start aria-pressed:bg-fill-content-visible aria-pressed:hover:bg-fill-content-visible-hover`}
            aria-pressed={value === current}
            onClick={() => select(value)}
          >
            <TemplateLabel>{name}</TemplateLabel>
            {value === current && <DropdownMenuItemTick />}
          </Button>
        ))}
        {!matches.length && <p className='p-2 text-sm text-text-secondary'>{t('meetings.noResults')}</p>}
        {matches.length > limit && (
          <Button variant='ghost' onClick={() => setLimit(limit + 100)}>
            {t('dashboard.picker.showMore', { count: matches.length - limit })}
          </Button>
        )}
      </div>
    </PopoverContent>
  );
}

function PropertyPicker({
  children,
  onSelect,
  sort = false,
  open,
  onOpenChange,
}: {
  children: ReactNode;
  onSelect: (field: Field) => void;
  sort?: boolean;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { t } = useTranslation();
  const label = useFieldLabel();

  return (
    <DatabasePropertyPicker
      asChild
      open={open}
      onOpenChange={onOpenChange}
      searchPlaceholder={t(sort ? 'grid.settings.sortBy' : 'grid.settings.filterBy')}
      properties={fields.map((id) => ({ id, name: label(id) }))}
      onSelect={(id) => {
        if (isField(id)) onSelect(id);
      }}
      renderProperty={(id) =>
        isField(id) && (
          <span className='flex max-w-60 flex-1 items-center gap-2 truncate'>
            <MeetingFieldIcon field={id} className='h-5 w-5' />
            {label(id)}
          </span>
        )
      }
    >
      {children}
    </DatabasePropertyPicker>
  );
}

// The aggregate has one synced sort. Changing its field never edits the
// underlying Grid's sorts or creates a second aggregate sort.
function SortChip({ snapshot, update }: ViewProps) {
  const { t } = useTranslation();
  const label = useFieldLabel();
  const { field, descending } = sortSetting(snapshot.settings);
  const [open, setOpen] = useState(false);
  const Icon = descending ? DescendingIcon : AscendingIcon;

  return (
    <Popover modal>
      <PopoverTrigger asChild>
        <FilterChipButton
          active
          data-testid='database-sort-condition'
          renderIcon={(className) => <Icon className={className} />}
        >
          {label(field)}
        </FilterChipButton>
      </PopoverTrigger>
      <PopoverContent onOpenAutoFocus={(e) => e.preventDefault()} className='p-2'>
        <div className='flex items-center gap-1.5' data-testid='sort-condition'>
          <PropertyPicker
            sort
            open={open}
            onOpenChange={setOpen}
            onSelect={(key) =>
              update(({ settings }) => ({ settings: { sort: { ...sortSetting(settings), field: key } } }))
            }
          >
            <Button variant='outline' size='sm' className='w-[140px] flex-1 justify-start overflow-hidden rounded-full'>
              <MeetingFieldIcon field={field} />
              <span className='truncate'>{label(field)}</span>
            </Button>
          </PropertyPicker>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                variant='outline'
                size='sm'
                className='relative w-[140px] justify-start overflow-hidden rounded-full'
              >
                <span className='truncate'>{t(descending ? 'grid.sort.descending' : 'grid.sort.ascending')}</span>
                <DownIcon className='ml-auto h-5 w-5 text-text-secondary' aria-hidden='true' />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent className='w-fit min-w-fit p-2'>
              {(['ascending', 'descending'] as const).map((order) => {
                const next = order === 'descending';

                return (
                  <DropdownMenuItem
                    key={order}
                    aria-current={next === descending ? 'true' : undefined}
                    className={`${rowFocus} aria-[current=true]:bg-fill-content-visible aria-[current=true]:hover:bg-fill-content-visible-hover`}
                    onSelect={() =>
                      update(({ settings }) => ({ settings: { sort: { ...sortSetting(settings), descending: next } } }))
                    }
                  >
                    {t(`grid.sort.${order}`)}
                    {next === descending && <DropdownMenuItemTick />}
                  </DropdownMenuItem>
                );
              })}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </PopoverContent>
    </Popover>
  );
}

export function useMeetingConditions(props: Props, onPickingFilter: (active: boolean) => void) {
  const { t } = useTranslation();
  const label = useFieldLabel();
  const [expanded, setExpanded] = useState(false);
  const [filter, setFilter] = useState<Field>();
  const [picker, setPicker] = useState<'toolbar' | 'bar'>();
  const keys = Object.keys(props.snapshot.filters).filter(isField);
  const active = keys.length > 0;
  const previous = useRef(active);

  useEffect(() => onPickingFilter(!!filter), [filter, onPickingFilter]);

  useEffect(() => {
    if (!previous.current && active) setExpanded(true);
    previous.current = active;
  }, [active]);

  const toggle = () => setExpanded((value) => !value);
  const showFilter = (field: Field) => {
    setExpanded(true);
    setFilter(field);
  };

  // A new condition has a local chip until the user picks a value.
  if (filter && !keys.includes(filter)) keys.push(filter);
  const chips = (
    <>
      <div className='flex items-center gap-1.5'>
        {keys.map((field) => {
          const value = props.snapshot.filters[field];
          const text =
            value === undefined
              ? ''
              : filterLabel(field, value, props.sources, t('meetings.unavailableSource'), t('meetings.emptyValue'));

          return (
            <Popover
              key={field}
              modal='backdrop'
              open={field === filter}
              onOpenChange={(next) => setFilter(next ? field : undefined)}
            >
              <PopoverTrigger asChild>
                <FilterChipButton
                  active={value !== undefined}
                  data-testid='database-filter-condition'
                  renderIcon={(className) => <MeetingFieldIcon field={field} className={className} />}
                >
                  {label(field)}
                  {text && ' · ' + text}
                </FilterChipButton>
              </PopoverTrigger>
              {field === filter && <FilterValues {...props} field={field} close={() => setFilter(undefined)} />}
            </Popover>
          );
        })}
      </div>
      <PropertyPicker
        open={picker === 'bar'}
        onOpenChange={(open) => setPicker(open ? 'bar' : undefined)}
        onSelect={showFilter}
      >
        <Button
          variant='ghost'
          className='mx-1 h-7 whitespace-nowrap rounded-full font-medium text-text-secondary'
          size='sm'
          data-testid='database-add-filter-button'
        >
          <PlusIcon className='h-5 w-5 text-text-secondary' />
          {t('grid.settings.addFilter')}
        </Button>
      </PropertyPicker>
    </>
  );

  return {
    filter: (
      <PropertyPicker
        key='filter'
        open={picker === 'toolbar'}
        onOpenChange={(open) => setPicker(open ? 'toolbar' : undefined)}
        onSelect={showFilter}
      >
        <div>
          <DatabaseConditionButton
            kind='filter'
            active={active}
            expanded={expanded}
            toggleExpanded={toggle}
            openPicker={() => setPicker('toolbar')}
          />
        </div>
      </PropertyPicker>
    ),
    sort: <DatabaseConditionButton key='sort' kind='sort' active expanded={expanded} toggleExpanded={toggle} />,
    bar: expanded && (
      <DatabaseConditionsBar
        expanded
        layout={DatabaseViewLayout.Grid}
        paddingStart={16}
        paddingEnd={16}
        sorts={<SortChip {...props} />}
        filters={chips}
        separate={keys.length > 0}
      />
    ),
  };
}

export function MeetingViewOptions({
  snapshot, update, sources, onSettings, onCreateDatabase, onPrivate, onSelectSources,
}: Props & { onSelectSources: ViewProps['update'] }) {
  const { t } = useTranslation();
  const label = useFieldLabel();
  const { selected } = snapshot.settings;
  const selection = useMemo(() => selected && new Set(selected), [selected]);
  const groups = ['none', 'relative', 'month', 'filedIn'] as const;
  const group = groups.find((key) => key === snapshot.settings.group) ?? 'relative';
  // Leave columns supplied by other clients intact when toggling a web field.
  const columns = snapshot.settings.columns ?? visibleFields();

  return (
    <GridSettingsMenu
      trigger={
        <Tooltip delayDuration={500}>
          <TooltipTrigger asChild>
            <Button
              variant='ghost'
              size='icon'
              className={focus}
              data-testid='database-actions-settings'
              aria-label={t('settings.title')}
            >
              <SettingsIcon aria-hidden='true' className='h-5 w-5' />
            </Button>
          </TooltipTrigger>
          <TooltipContent>{t('settings.title')}</TooltipContent>
        </Tooltip>
      }
    >
      <DropdownMenuSub>
        <DropdownMenuSubTrigger data-testid='database-properties-settings-trigger'>
          <PropertiesIcon />
          <span>{t('grid.settings.properties')}</span>
          <span className='ml-auto text-xs text-text-tertiary'>{fields.length}</span>
        </DropdownMenuSubTrigger>
        <DropdownMenuPortal>
          <DropdownMenuSubContent className='appflowy-scroller max-h-[450px] max-w-[240px] overflow-y-auto'>
            {fields.map((key) => {
              const visible = key === 'title' || columns.includes(key);
              const toggle = () =>
                update(({ settings }) => {
                  const current = settings.columns ?? visibleFields();
                  const next = current.includes(key) ? current.filter((c) => c !== key) : [...current, key];

                  return { settings: { columns: next } };
                });

              return (
                <DropdownMenuItem
                  key={key}
                  disabled={key === 'title'}
                  role='menuitemcheckbox'
                  aria-checked={visible}
                  className={rowFocus}
                  data-testid={`database-property-${key}`}
                  onSelect={(event) => {
                    event.preventDefault();
                    toggle();
                  }}
                >
                  <MeetingFieldIcon field={key} />
                  <span className='min-w-0 flex-1'>
                    <TemplateLabel>{label(key)}</TemplateLabel>
                  </span>
                  <Button
                    variant='ghost'
                    size='icon-sm'
                    disabled={key === 'title'}
                    aria-label={`${visible ? t('grid.field.hide') : t('grid.field.show')} ${label(key)}`}
                    data-testid={`database-property-visibility-${key}`}
                    onClick={(event) => {
                      event.stopPropagation();
                      toggle();
                    }}
                  >
                    {visible ? <ShowIcon /> : <HideIcon />}
                  </Button>
                </DropdownMenuItem>
              );
            })}
          </DropdownMenuSubContent>
        </DropdownMenuPortal>
      </DropdownMenuSub>
      <DropdownMenuSub>
        <DropdownMenuSubTrigger data-testid='grid-group-settings-trigger'>
          <GroupIcon />
          <span className='min-w-0 flex-1 truncate'>{t('grid.settings.group')}</span>
          {group !== 'none' && (
            <span className='max-w-[80px] truncate text-xs text-text-secondary'>{t(`meetings.${group}`)}</span>
          )}
        </DropdownMenuSubTrigger>
        <DropdownMenuPortal>
          <DropdownMenuSubContent className='appflowy-scroller max-h-[280px] w-[240px] overflow-y-auto'>
            {groups.map((key) => (
              <DropdownMenuItem
                key={key}
                aria-current={group === key ? 'true' : undefined}
                className={rowFocus}
                data-testid={`grid-group-by-field-${key}`}
                onSelect={() => update({ settings: { group: key } })}
              >
                {t(`meetings.${key}`)}
                {group === key && <DropdownMenuItemTick />}
              </DropdownMenuItem>
            ))}
          </DropdownMenuSubContent>
        </DropdownMenuPortal>
      </DropdownMenuSub>
      <DropdownMenuSub>
        <DropdownMenuSubTrigger>
          <DatabaseIcon />
          {t('meetings.sources')}
        </DropdownMenuSubTrigger>
        <DropdownMenuPortal>
          <DropdownMenuSubContent className='appflowy-scroller max-h-[280px] w-[240px] overflow-y-auto'>
            <DropdownMenuItem
              role='menuitemcheckbox'
              aria-checked={!selected}
              className={rowFocus}
              onSelect={(event) => {
                event.preventDefault();
                onSelectSources(({ settings }) => ({ settings: { selected: settings.selected ? null : [] } }));
              }}
            >
              {t('meetings.allSources')}
              {!selected && <DropdownMenuItemTick />}
            </DropdownMenuItem>
            {sources.map(({ databaseId, name, display }) => {
              const included = !selection || selection.has(databaseId);

              return (
                <DropdownMenuItem
                  key={databaseId}
                  role='menuitemcheckbox'
                  aria-checked={included}
                  className={rowFocus}
                  onSelect={(event) => {
                    event.preventDefault();
                    onSelectSources((current) => {
                      const ids = new Set(current.settings.selected ?? Object.keys(current.sources));

                      if (ids.has(databaseId)) ids.delete(databaseId);
                      else if (current.sources[databaseId]) ids.add(databaseId);
                      return { settings: { selected: [...ids].sort() } };
                    });
                  }}
                >
                  <DatabaseSourceIcon view={display} />
                  <TemplateLabel>{name || t('meetings.unavailableSource')}</TemplateLabel>
                  {included && <DropdownMenuItemTick />}
                </DropdownMenuItem>
              );
            })}
          </DropdownMenuSubContent>
        </DropdownMenuPortal>
      </DropdownMenuSub>
      {(onPrivate || onCreateDatabase || onSettings) && <DropdownMenuSeparator />}
      {onPrivate && (
        <DropdownMenuItem onSelect={onPrivate}>
          <DatabaseIcon />
          {t('meetings.openPrivate')}
        </DropdownMenuItem>
      )}
      {onCreateDatabase && (
        <DropdownMenuItem onSelect={onCreateDatabase}>
          <PlusIcon />
          {t('settings.meetingNotes.newDatabase')}
        </DropdownMenuItem>
      )}
      {onSettings && (
        <DropdownMenuItem onSelect={onSettings}>
          <SettingsIcon />
          {t('meetings.settings')}
        </DropdownMenuItem>
      )}
    </GridSettingsMenu>
  );
}
