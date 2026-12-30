import { useContext } from 'react';
import { useTranslation } from 'react-i18next';

import type { View } from '@/application/types';
import { MentionTooltip } from '@/components/_shared/mention/MentionTooltip';
import { AppOutlineContext } from '@/components/app/contexts/AppOutlineContext';
import { cn } from '@/lib/utils';

import { MentionPageIcon } from './MentionLabel';
import { hintDescriptions, isMissingPage, labels, missingPageCardClass, MissingPageMessage, statusHintClass, TrashHint } from './PageReferenceError';

import type { ReferenceError } from './usePageReferenceMetadata';

export const cellPageMentionClassName = 'mention-inline !inline ![white-space:inherit] cursor-pointer underline';

// Inline padding travels with the first word. A separate inline-flex icon
// would introduce a line break opportunity between the icon and the name.
function CellPageName({ view, name, trashed }: { view?: View | null; name: string; trashed?: boolean }) {
  if (!view) return <>{name}</>;
  return (
    <span className={cn('relative ps-[calc(1.25em+0.375rem)]', !/\s/.test(name) && 'break-all')}>
      <span
        className={cn(
          'absolute start-0 top-0 inline-flex',
          trashed ? '[&_svg]:text-text-tertiary' : 'cell-reference-icon [&_svg]:text-icon-secondary'
        )}
      >
        <MentionPageIcon view={view} linked={!view.icon?.value} />
      </span>
      {name}
    </span>
  );
}

function TrashedPage({ pageId }: { pageId: string }) {
  const { t } = useTranslation();
  // The workspace refreshes this list on mount and on folder changes.
  const view = useContext(AppOutlineContext)?.trashList?.find((item) => item.view_id === pageId);
  const name = view?.name || t(labels.in_trash);

  const trigger = (
    <span className='cursor-default' data-cell-copy-label={name}>
      <CellPageName name={name} view={view} trashed />
    </span>
  );

  return (
    <MentionTooltip trigger={trigger} className={cn(statusHintClass, 'w-fit max-w-[min(320px,90vw)]')}>
      <TrashHint deletedAt={view?.deleted_at} />
    </MentionTooltip>
  );
}

export function CellPagePreview({
  pageId,
  view,
  error,
  name,
}: {
  pageId: string;
  view: View | null;
  error: ReferenceError | null;
  name: string;
}) {
  const { t } = useTranslation();

  if (error === 'in_trash') return <TrashedPage pageId={pageId} />;

  const missing = !!error && isMissingPage(error);
  const displayName = error ? t(labels[error]) : name;
  const label = (
    <span
      className={error ? (missing ? 'mention-missing-label' : 'text-text-secondary') : 'rounded-200 hover:bg-fill-content-hover'}
      data-cell-copy-label={view || error ? displayName : undefined}
    >
      <CellPageName name={displayName} view={view} />
    </span>
  );

  if (!error) return label;

  return (
    <MentionTooltip trigger={label} className={missing ? missingPageCardClass : statusHintClass}>
      {missing ? <MissingPageMessage /> : t(hintDescriptions[error])}
    </MentionTooltip>
  );
}
