import { type ReactNode, useContext, useMemo, useRef } from 'react';
import { Element, Text } from 'slate';
import { useReadOnly, useSlateStatic } from 'slate-react';

import { Mention, MentionType } from '@/application/types';
import { useLeafSelected } from '@/components/editor/components/leaf/leaf.hooks';
import MentionDatabase from '@/components/editor/components/leaf/mention/MentionDatabase';
import MentionDate from '@/components/editor/components/leaf/mention/MentionDate';
import MentionExternalLink from '@/components/editor/components/leaf/mention/MentionExternalLink';
import MentionPage from '@/components/editor/components/leaf/mention/MentionPage';
import { MentionPerson } from '@/components/editor/components/leaf/mention/MentionPerson';

import { CellMentionContext } from './CellMentionContext';

export function MentionLeaf({ mention, text, children }: { mention: Mention; text: Text; children: ReactNode }) {
  const cell = useContext(CellMentionContext);
  const editor = useSlateStatic();
  const readonly = useReadOnly() || editor.isElementReadOnly(text as unknown as Element);
  const {
    type,
    date,
    page_id,
    reminder_id,
    reminder_option,
    block_id,
    url,
    person_id,
    person_name,
    include_time,
    database_id,
    database_view_id,
    row_id,
    database_row_id,
    row_document_id,
  } = mention;
  const databaseRowId = row_id || database_row_id;
  const tabOnly = !page_id && Boolean(database_view_id);
  const rawDatabaseTitle = mention.data?.title || (tabOnly && !databaseRowId && mention.data?.database_name);
  const databaseTitle =
    typeof rawDatabaseTitle === 'string' && rawDatabaseTitle.length > 0 ? rawDatabaseTitle : undefined;
  const isDatabaseReference =
    type === MentionType.PageRef &&
    (tabOnly ||
      (Boolean(databaseRowId) && Boolean(database_id || database_view_id || page_id)) ||
      (Boolean(database_id) && Boolean(databaseTitle)));

  const reminder = useMemo(() => {
    return reminder_id ? { id: reminder_id ?? '', option: reminder_option ?? '' } : undefined;
  }, [reminder_id, reminder_option]);

  const variable = 'template_when' in mention ? mention.template_when : undefined;
  const content = useMemo(() => {
    if (typeof variable === 'string' && ['@today', '@today+7', '@now', '@me'].includes(variable)) {
      return <span className='text-text-action'>{variable}</span>;
    }

    // Desktop can store just a tab ID. Title-less references with a page ID
    // still use the page renderer to resolve their label from the outline.
    if (isDatabaseReference) {
      return (
        <MentionDatabase
          databaseId={database_id}
          databaseViewId={database_view_id || page_id}
          rowId={databaseRowId}
          rowDocumentId={row_document_id}
          title={databaseTitle}
        />
      );
    }

    if ([MentionType.PageRef, MentionType.childPage].includes(type) && page_id) {
      return <MentionPage text={text} type={type} pageId={page_id} blockId={block_id} />;
    }

    if (type === MentionType.Date && date) {
      return <MentionDate date={date} reminder={reminder} includeTime={include_time} text={text} />;
    }

    if (type === MentionType.externalLink && url) {
      return <MentionExternalLink url={url} text={text} />;
    }

    if (type === MentionType.Person && person_id) {
      return <MentionPerson type={type} personId={person_id} person_name={person_name} />;
    }
  }, [
    variable,
    type,
    page_id,
    date,
    text,
    block_id,
    reminder,
    url,
    person_id,
    person_name,
    include_time,
    database_id,
    database_view_id,
    databaseRowId,
    row_document_id,
    databaseTitle,
    isDatabaseReference,
  ]);

  // check if the mention is selected
  const { isSelected, select, isCursorBefore } = useLeafSelected(text);
  const className = useMemo(() => {
    const classList = ['w-fit mention', 'relative', 'rounded-[2px]', cell ? 'py-0.5' : 'py-0.5 px-1'];

    if (readonly) classList.push('cursor-default');
    else classList.push('cursor-pointer');

    if (isSelected) classList.push('selected');
    return classList.join(' ');
  }, [cell, readonly, isSelected]);

  const ref = useRef<HTMLSpanElement>(null);

  // A mention type from a newer client (database Text cells): its label, as
  // plain text in the surrounding style, without a link (rich text spec
  // R39). Documents never label mentions, so they render as before.
  if (typeof mention.label === 'string' && !Object.values(MentionType).includes(type)) {
    return (
      <>
        <span className={'pointer-events-none absolute bottom-0 right-0 overflow-hidden !text-transparent'}>
          {children}
        </span>
        <span contentEditable={false} data-testid={'mention-label'}>
          {mention.label}
        </span>
      </>
    );
  }

  return (
    <>
      <span
        style={{
          left: isCursorBefore ? 0 : 'auto',
          right: isCursorBefore ? 'auto' : 0,
          top: isCursorBefore ? 0 : 'auto',
          bottom: isCursorBefore ? 'auto' : 0,
        }}
        className={'pointer-events-none absolute bottom-0 right-0 overflow-hidden !text-transparent'}
      >
        {children}
      </span>

      <span ref={ref} onClick={select} contentEditable={false} className={className}>
        {content}
      </span>
    </>
  );
}

export default MentionLeaf;
