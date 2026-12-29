import { useLayoutEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { ReactComponent as LeftIcon } from '@/assets/icons/alt_arrow_left.svg';
import { ReactComponent as RightIcon } from '@/assets/icons/alt_arrow_right.svg';
import { ReactComponent as CloseIcon } from '@/assets/icons/close.svg';
import { ReactComponent as PropertiesIcon } from '@/assets/icons/database/checklist.svg';
import { ReactComponent as FilterIcon } from '@/assets/icons/filter.svg';
import { ReactComponent as GroupIcon } from '@/assets/icons/group.svg';
import { ReactComponent as HideIcon } from '@/assets/icons/hide.svg';
import { ReactComponent as LockIcon } from '@/assets/icons/lock.svg';
import { ReactComponent as SettingsIcon } from '@/assets/icons/settings.svg';
import { ReactComponent as ShowIcon } from '@/assets/icons/show.svg';
import { GridGroupVisibilityList } from '@/components/database/components/settings/GridGroupVisibilityList';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuItem,
  DropdownMenuItemTick,
} from '@/components/ui/dropdown-menu';
import { Switch } from '@/components/ui/switch';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { cn } from '@/lib/utils';

import { MeetingLocationChoices } from './MeetingLocationFilter';
import { focus } from './MeetingSection';
import { type MeetingGridState, toggled } from './useMeetingGrid';

import type { ReactNode } from 'react';

type Panel = 'settings' | 'properties' | 'filter' | 'group' | 'field' | 'date' | 'sort';
const parents = {
  properties: 'settings',
  filter: 'settings',
  group: 'settings',
  field: 'group',
  date: 'group',
  sort: 'group',
} as const;

type Props = { grid: MeetingGridState; onSettings?: () => void; onFilter: (location?: string) => void };

function choice(label: string, checked: boolean, select: () => void) {
  return (
    <DropdownMenuItem
      key={label}
      role='menuitemradio'
      aria-checked={checked}
      className={cn(checked && 'bg-fill-theme-select')}
      onSelect={(event) => {
        event.preventDefault();
        select();
      }}
    >
      <span className='truncate' title={label}>
        {label}
      </span>
      {checked && <DropdownMenuItemTick />}
    </DropdownMenuItem>
  );
}

export function MeetingGridSettings({ grid, onSettings, onFilter }: Props) {
  const { t } = useTranslation();
  const { view, update, groupChoices, availableColumns, visibleColumns, locations } = grid;
  const [open, setOpen] = useState(false);
  const [panel, setPanel] = useState<Panel>('settings');
  const body = useRef<HTMLDivElement>(null);
  const previous = useRef<Panel>(panel);
  const parent = panel === 'settings' ? undefined : parents[panel];
  const allHidden = groupChoices.every((group) => !group.visible);
  const titles = {
    settings: t('chart.settings.viewSettings'),
    properties: t('grid.settings.propertyVisibility'),
    filter: t('grid.settings.filter'),
    group: t('grid.settings.group'),
    field: t('board.groupBy'),
    date: t('meetings.dateBy'),
    sort: t('grid.settings.sort'),
  };
  const names = {
    none: t('grid.calculationTypeLabel.none'),
    title: t('title'),
    attendees: t('meetings.attendees'),
    createdTime: t('meetings.createdTime'),
    location: t('meetings.filedIn'),
  };
  const dateName = (interval: typeof view.dateBy) => t(`chart.dateGrouping.${interval}`);

  // Replacing a menu page removes its focused item. On return, restore the exact opener.
  useLayoutEffect(() => {
    const from = previous.current;

    previous.current = panel;
    if (!open || from === panel || !body.current) return;
    const item =
      body.current.querySelector<HTMLElement>(`[data-panel="${from}"]`) ??
      body.current.querySelector<HTMLElement>('[aria-checked=true]:not([data-disabled])') ??
      body.current.querySelector<HTMLElement>('[role^=menuitem]:not([data-disabled])');

    item?.focus();
  }, [open, panel]);

  function link(target: Panel, value?: ReactNode, icon?: ReactNode) {
    return (
      <DropdownMenuItem
        data-panel={target}
        aria-label={titles[target]}
        onKeyDown={(event) => {
          if (event.key === 'ArrowRight') {
            event.preventDefault();
            setPanel(target);
          }
        }}
        onSelect={(event) => {
          event.preventDefault();
          setPanel(target);
        }}
      >
        {icon}
        <span className='shrink-0'>{titles[target]}</span>
        <span className='ml-auto truncate text-text-secondary'>{value}</span>
        <RightIcon aria-hidden='true' className='text-icon-secondary' />
      </DropdownMenuItem>
    );
  }

  function content() {
    switch (panel) {
      case 'settings':
        return (
          <>
            {link('properties', visibleColumns.length, <PropertiesIcon aria-hidden='true' />)}
            {link('filter', view.location === undefined ? null : 1, <FilterIcon aria-hidden='true' />)}
            {link('group', names[view.groupBy], <GroupIcon aria-hidden='true' />)}
            {onSettings && (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuItem onSelect={onSettings}>
                  <SettingsIcon aria-hidden='true' />
                  {t('meetings.settings')}
                </DropdownMenuItem>
              </>
            )}
          </>
        );
      case 'properties':
        return availableColumns.map((column) => {
          const visible = visibleColumns.includes(column);
          const Visibility = column === 'title' ? LockIcon : visible ? ShowIcon : HideIcon;

          return (
            <DropdownMenuItem
              key={column}
              role='menuitemcheckbox'
              aria-checked={visible}
              disabled={column === 'title'}
              onSelect={(event) => {
                event.preventDefault();
                update({ hiddenColumns: toggled(view.hiddenColumns, column) });
              }}
            >
              {names[column]}
              <Visibility className='ml-auto text-icon-secondary' aria-hidden='true' />
            </DropdownMenuItem>
          );
        });
      case 'filter':
        return <MeetingLocationChoices locations={locations} value={view.location} onChange={onFilter} />;
      case 'group':
        return (
          <>
            {link('field', names[view.groupBy])}
            {view.groupBy === 'createdTime' && link('date', dateName(view.dateBy))}
            {link('sort', t(`meetings.${view.order}`))}
            {view.groupBy !== 'none' && (
              <>
                <DropdownMenuItem
                  role='menuitemcheckbox'
                  aria-checked={view.hideEmpty}
                  onSelect={(event) => {
                    event.preventDefault();
                    update({ hideEmpty: !view.hideEmpty });
                  }}
                >
                  {t('board.hideEmptyGroups')}
                  <Switch
                    aria-hidden='true'
                    tabIndex={-1}
                    className='pointer-events-none ml-auto'
                    checked={view.hideEmpty}
                  />
                </DropdownMenuItem>
                {!!groupChoices.length && (
                  <>
                    <DropdownMenuSeparator />
                    <div className='flex items-center justify-between'>
                      <DropdownMenuLabel>{t('board.groups')}</DropdownMenuLabel>
                      <DropdownMenuItem
                        className='font-medium'
                        onSelect={(event) => {
                          event.preventDefault();
                          update({ showGroups: allHidden });
                        }}
                      >
                        {t(allHidden ? 'chart.groups.showAll' : 'chart.groups.hideAll')}
                      </DropdownMenuItem>
                    </div>
                    <GridGroupVisibilityList
                      key={view.groupBy + view.dateBy}
                      groups={groupChoices}
                      testIdPrefix='meetings'
                      setVisibility={(id) => update({ exceptions: toggled(view.exceptions, id) })}
                    />
                  </>
                )}
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  onSelect={(event) => {
                    event.preventDefault();
                    update({ groupBy: 'none' });
                    setPanel('settings');
                  }}
                >
                  {t('board.removeGrouping')}
                </DropdownMenuItem>
              </>
            )}
          </>
        );
      case 'field':
        return (['none', 'title', 'attendees', 'createdTime'] as const).map((groupBy) =>
          choice(names[groupBy], view.groupBy === groupBy, () => {
            update({ groupBy });
            setPanel('group');
          })
        );
      case 'date':
        return (['relative', 'day', 'week', 'month', 'year'] as const).map((dateBy) =>
          choice(dateName(dateBy), view.dateBy === dateBy, () => {
            update({ dateBy });
            setPanel('group');
          })
        );
      case 'sort':
        return (['oldest', 'newest'] as const).map((order) =>
          choice(t(`meetings.${order}`), view.order === order, () => {
            update({ order });
            setPanel('group');
          })
        );
    }
  }

  return (
    <DropdownMenu
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) setPanel('settings');
      }}
    >
      <Tooltip delayDuration={500}>
        <TooltipTrigger asChild>
          <DropdownMenuTrigger asChild>
            <Button type='button' variant='ghost' size='icon' aria-label={titles.settings} className={focus}>
              <SettingsIcon aria-hidden='true' className='h-5 w-5' />
            </Button>
          </DropdownMenuTrigger>
        </TooltipTrigger>
        <TooltipContent sideOffset={4}>{titles.settings}</TooltipContent>
      </Tooltip>
      <DropdownMenuContent
        align='end'
        collisionPadding={8}
        aria-label={titles[panel]}
        className='appflowy-scroller max-h-[var(--radix-dropdown-menu-content-available-height)] w-72 max-w-[calc(100vw-16px)]'
        onEscapeKeyDown={(event) => {
          if (parent === 'group') {
            event.preventDefault();
            setPanel(parent);
          }
        }}
        onKeyDown={(event) => {
          if (parent && event.key === 'ArrowLeft') {
            event.preventDefault();
            setPanel(parent);
          }
        }}
      >
        <div className='flex items-center gap-1 px-1 py-1'>
          {parent && (
            <DropdownMenuItem
              aria-label={t('button.back')}
              className='px-1'
              onSelect={(event) => {
                event.preventDefault();
                setPanel(parent);
              }}
            >
              <LeftIcon aria-hidden='true' />
            </DropdownMenuItem>
          )}
          <span className='flex-1 truncate px-1 text-sm font-semibold'>{titles[panel]}</span>
          <DropdownMenuItem aria-label={t('button.close')} className='px-1'>
            <CloseIcon aria-hidden='true' />
          </DropdownMenuItem>
        </div>
        <div ref={body}>{content()}</div>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
