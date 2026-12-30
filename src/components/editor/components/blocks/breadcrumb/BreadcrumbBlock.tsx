import { Fragment, ReactNode, useLayoutEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { UIVariant, View } from '@/application/types';
import { ReactComponent as MoreIcon } from '@/assets/icons/more.svg';
import { ReactComponent as Divider } from '@/assets/icons/title_bar_divider.svg';
import { BreadcrumbMark } from '@/components/_shared/breadcrumb/BreadcrumbVerification';
import { pathContainer } from '@/components/_shared/breadcrumb/narrow-path';
import { useBreadcrumbTitle } from '@/components/_shared/breadcrumb/useBreadcrumbTitle';
import { notify } from '@/components/_shared/notify';
import PageIcon from '@/components/_shared/view-icon/PageIcon';
import SpaceIcon from '@/components/_shared/view-icon/SpaceIcon';
import { EditorElementProps } from '@/components/editor/editor.type';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { cn } from '@/lib/utils';

import { useDocumentPath } from './useDocumentPath';

// Cloud's default for a space whose folder metadata omits the icon.
const DEFAULT_SPACE_ICON = 'interface_essential/home-3';

function Crumb({
  view,
  variant,
  current,
  onActivate,
  menu,
  label,
  mark,
}: {
  view: View;
  variant: UIVariant;
  current?: boolean;
  onActivate?: () => void;
  menu?: boolean;
  label?: boolean;
  /** Stands behind the name and belongs to its link. */
  mark?: ReactNode;
}) {
  const { t } = useTranslation();
  const title = useBreadcrumbTitle(view, variant) || t('menuAppHeader.defaultNewPageName');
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
      {menu ? (
        mark
      ) : (
        // It has a tooltip of its own, which says more than the name.
        <span className='contents' onPointerMove={(event) => event.stopPropagation()}>
          {mark}
        </span>
      )}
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
  const [collapsed, setCollapsed] = useState(false);

  useLayoutEffect(() => {
    const element = row.current;

    if (!element || views.length < 4) return;
    // Measure the full trail before shrinking. Keep the first and last two pages.
    const context = document.createElement('canvas').getContext('2d');

    if (!context) return;
    const style = getComputedStyle(element);

    context.font = style.font;
    if ('letterSpacing' in context) context.letterSpacing = style.letterSpacing;
    const width = views.reduce((sum, view, index) => {
      const text = context.measureText(view.name || t('menuAppHeader.defaultNewPageName')).width;

      const padding = index === 0 ? 10 : 12;
      const icon = view.is_space || view.extra?.is_space || view.icon?.value ? 20 : 0;

      return sum + Math.min(text + padding + icon, 240);
    }, (views.length - 1) * 12);

    const measure = () => setCollapsed(width > element.clientWidth);

    measure();
    const observer = new ResizeObserver(measure);

    observer.observe(element);
    return () => observer.disconnect();
  }, [views, t]);

  const collapse = views.length > 3 && collapsed;
  const renderPage = (view: View, menu = false) => {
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
      <Crumb
        key={view.view_id}
        view={view}
        variant={variant}
        current={current}
        onActivate={activate}
        menu={menu}
        // The page itself shows its status above the title.
        mark={!current && <BreadcrumbMark crumbs={views} crumb={view} variant={variant} />}
      />
    );
  };

  return (
    <div style={style} className={className}>
      <div className='pointer-events-none absolute caret-transparent'>{children}</div>
      <nav
        ref={row}
        contentEditable={false}
        aria-label={t('breadcrumbs.label')}
        className={cn(
          'flex min-h-7 w-full select-none items-center overflow-hidden text-sm tracking-[0.2px] text-text-secondary',
          pathContainer
        )}
        onMouseDown={(event) => event.stopPropagation()}
      >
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
                <MiddlePages>{views.slice(1, -2).map((page) => renderPage(page, true))}</MiddlePages>
              ) : (
                renderPage(view)
              )}
            </Fragment>
          );
        })}
        {rowLabel && (
          <>
            {views.length > 0 && <Divider className='h-3 w-3 shrink-0 text-icon-primary' />}
            <Crumb view={rowLabel} variant={variant} label />
          </>
        )}
      </nav>
    </div>
  );
}
