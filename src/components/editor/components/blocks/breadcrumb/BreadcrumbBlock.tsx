import { Dispatch, Fragment, ReactNode, SetStateAction, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { UIVariant, View } from '@/application/types';
import { ReactComponent as MoreIcon } from '@/assets/icons/more.svg';
import { ReactComponent as Divider } from '@/assets/icons/title_bar_divider.svg';
import { BreadcrumbSource, DatabaseRowBreadcrumbSource } from '@/components/_shared/breadcrumb/BreadcrumbSource';
import { useBreadcrumbTitle } from '@/components/_shared/breadcrumb/useBreadcrumbTitle';
import { notify } from '@/components/_shared/notify';
import PageIcon from '@/components/_shared/view-icon/PageIcon';
import SpaceIcon from '@/components/_shared/view-icon/SpaceIcon';
import { EditorElementProps } from '@/components/editor/editor.type';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';

import { useDocumentPath } from './useDocumentPath';

// Cloud's default for a space whose folder metadata omits the icon.
const DEFAULT_SPACE_ICON = 'interface_essential/home-3';

// A row's primary-cell subscription must survive the switch between an
// inline button and a closed overflow menu, even while its title changes.
function RowTitle({
  view,
  identity,
  setTitles,
}: {
  view: View;
  identity: string;
  setTitles: Dispatch<SetStateAction<Map<string, string>>>;
}) {
  const title = useBreadcrumbTitle(view, UIVariant.App);

  useLayoutEffect(() => {
    if (!title) return;
    setTitles((previous) => new Map(previous).set(identity, title));
    return () => setTitles((previous) => {
      const next = new Map(previous);

      next.delete(identity);
      return next;
    });
  }, [identity, title, setTitles]);

  return null;
}

function Crumb({
  view,
  title,
  current,
  onActivate,
  menu,
  label,
}: {
  view: View;
  title: string;
  current?: boolean;
  onActivate?: () => void;
  menu?: boolean;
  label?: boolean;
}) {
  const space = view.is_space || view.extra?.is_space;
  const spaceIcon = view.extra?.space_icon?.trim() || DEFAULT_SPACE_ICON;
  const content = (
    <>
      {space ? (
        <SpaceIcon
          value={spaceIcon}
          fallbackValue={DEFAULT_SPACE_ICON}
          bgColor={view.extra?.space_icon_color}
          className='!h-3.5 !min-h-0 !w-3.5 !min-w-0 shrink-0 !p-0'
        />
      ) : view.icon?.value ? (
        <PageIcon view={view} iconSize={14} className='h-3.5 w-3.5 shrink-0' />
      ) : null}
      <span className='truncate'>{title}</span>
    </>
  );

  if (menu)
    return (
      <DropdownMenuItem disabled={!onActivate} onSelect={onActivate}>
        {content}
      </DropdownMenuItem>
    );

  return (
    <Tooltip delayDuration={500}>
      <TooltipTrigger asChild>
        {label ? (
          <span className='min-w-0 max-w-60 truncate px-1.5 py-0.5 font-medium text-text-primary'>{title}</span>
        ) : (
          <Button
            variant='ghost'
            size='sm'
            disabled={!onActivate}
            aria-current={current ? 'page' : undefined}
            className='min-w-0 max-w-60 shrink gap-1.5 px-1.5 py-0.5 text-text-secondary first:pl-1 focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-border-theme-thick disabled:text-text-secondary aria-[current=page]:hover:bg-transparent'
            onClick={onActivate}
          >
            {content}
          </Button>
        )}
      </TooltipTrigger>
      <TooltipContent side='bottom' sideOffset={4} className='tracking-[0.2px] !shadow-none'>
        {title}
      </TooltipContent>
    </Tooltip>
  );
}

function MiddlePages({ children }: { children: ReactNode }) {
  const { t } = useTranslation();

  return (
    <DropdownMenu>
      <Tooltip delayDuration={500}>
        <TooltipTrigger asChild>
          <DropdownMenuTrigger asChild>
            <Button
              variant='ghost'
              size='icon-sm'
              className='focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-border-theme-thick'
              aria-label={t('moreAction.moreOptions')}
            >
              <MoreIcon />
            </Button>
          </DropdownMenuTrigger>
        </TooltipTrigger>
        <TooltipContent>{t('moreAction.moreOptions')}</TooltipContent>
      </Tooltip>
      <DropdownMenuContent align='start'>{children}</DropdownMenuContent>
    </DropdownMenu>
  );
}

export function BreadcrumbBlock({ children, style, className }: EditorElementProps) {
  const { views, deleted, rowLabel, currentId, currentContainer, variant, navigate } = useDocumentPath();
  const { t } = useTranslation();
  const row = useRef<HTMLElement>(null);
  const [rowTitles, setRowTitles] = useState(() => new Map<string, string>());
  const [collapsed, setCollapsed] = useState(false);
  const trail = useMemo(() => {
    const pages = rowLabel ? [...views, rowLabel] : views;

    return pages.map((view) => {
      const source = BreadcrumbSource.fromView(view, variant);
      const title = rowTitles.get(source.identity) || source.initialTitle || t('menuAppHeader.defaultNewPageName');

      return { view, source, title };
    });
  }, [views, rowLabel, variant, rowTitles, t]);

  useLayoutEffect(() => {
    const element = row.current;

    if (!element || views.length < 4) return;
    // Measure the full trail, including hidden titles and the final row label.
    const context = document.createElement('canvas').getContext('2d');

    if (!context) return;
    const style = getComputedStyle(element);

    context.font = style.font;
    if ('letterSpacing' in context) context.letterSpacing = style.letterSpacing;
    const width = trail.reduce((sum, { view, title }, index) => {
      const label = view === rowLabel;

      if (label) context.font = `500 ${style.fontSize} ${style.fontFamily}`;
      const padding = index === 0 ? 10 : 12;
      const icon = !label && (view.is_space || view.extra?.is_space || view.icon?.value) ? 20 : 0;

      return sum + Math.min(context.measureText(title).width + padding + icon, 240);
    }, (trail.length - 1) * 12);

    const measure = () => setCollapsed(width > element.clientWidth);

    measure();
    const observer = new ResizeObserver(measure);

    observer.observe(element);
    return () => observer.disconnect();
  }, [views.length, rowLabel, trail]);

  const collapse = views.length > 3 && collapsed;
  const renderPage = ({ view, title }: typeof trail[number], menu = false) => {
    const current = view.view_id === currentId;
    const inert =
      view.is_space || view.extra?.is_space || !navigate || (variant === UIVariant.Publish && !view.is_published);
    const activate =
      current || view === currentContainer
        ? () => notify.default(t('breadcrumbs.currentPageHint'))
        : inert
        ? undefined
        : () => navigate(view.view_id);

    return (
      <Crumb key={view.view_id} view={view} title={title} current={current} onActivate={activate} menu={menu} />
    );
  };

  return (
    <div style={style} className={className}>
      <div className='pointer-events-none absolute caret-transparent'>{children}</div>
      <nav
        ref={row}
        contentEditable={false}
        aria-label={t('breadcrumbs.label')}
        className='flex min-h-7 w-full select-none items-center overflow-hidden text-sm tracking-[0.2px] text-text-secondary'
        onMouseDown={(event) => event.stopPropagation()}
      >
        {trail.map(({ view, source }) => source instanceof DatabaseRowBreadcrumbSource ? (
          <RowTitle key={source.identity} view={view} identity={source.identity} setTitles={setRowTitles} />
        ) : null)}
        {deleted && (
          <>
            <span className='px-1'>{t('trash.text')}</span>
            <Divider className='h-3 w-3 shrink-0 text-icon-primary' />
          </>
        )}
        {views.map((view, index) => {
          if (collapse && index > 1 && index < views.length - 2) return null;

          return (
            <Fragment key={view.view_id}>
              {index > 0 && <Divider className='h-3 w-3 shrink-0 text-icon-primary' />}
              {collapse && index === 1 ? (
                <MiddlePages>{trail.slice(1, views.length - 2).map((page) => renderPage(page, true))}</MiddlePages>
              ) : (
                renderPage(trail[index])
              )}
            </Fragment>
          );
        })}
        {rowLabel && (
          <>
            {views.length > 0 && <Divider className='h-3 w-3 shrink-0 text-icon-primary' />}
            <Crumb view={rowLabel} title={trail[views.length].title} label />
          </>
        )}
      </nav>
    </div>
  );
}
