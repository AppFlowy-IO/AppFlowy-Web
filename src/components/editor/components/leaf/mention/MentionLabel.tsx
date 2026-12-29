import { ViewLayout } from '@/application/types';
import { ReactComponent as LinkArrowOverlay } from '@/assets/icons/link_arrow.svg';
import PageIcon from '@/components/_shared/view-icon/PageIcon';

import type { ComponentProps, ReactNode } from 'react';

import '../inline-leaf.scss';
import './style.css';

// Presentation only. The document and chat have different access, navigation and notification rules.
export const pageMentionClassName = 'mention-inline pr-1 underline';

const defaultPage = { layout: ViewLayout.Document };

export function MentionPageIcon({
  view = defaultPage,
  linked = true,
}: {
  view?: ComponentProps<typeof PageIcon>['view'];
  linked?: boolean;
}) {
  return (
    <>
      <PageIcon view={view} className='ml-0.5 flex h-[1.25em] w-[1.25em] items-center text-text-primary' />
      {linked && (
        <span className='absolute left-0 top-0 ml-0.5'>
          <LinkArrowOverlay className='link-arrow-overlay h-[1.25em] w-[1.25em]' />
        </span>
      )}
    </>
  );
}

export function PageMentionLabel({ icon, children }: { icon: ReactNode; children: ReactNode }) {
  return (
    <>
      <span className='mention-icon'>{icon}</span>
      <span className='mention-content max-w-[330px] truncate opacity-80'>{children}</span>
    </>
  );
}

export function PersonMentionLabel({
  children,
  tone = 'document',
}: {
  children: ReactNode;
  tone?: 'document' | 'surface' | 'fill';
}) {
  // Secondary text on a tinted question falls below 4.5:1 in both themes.
  const name = tone === 'fill' ? 'text-text-primary opacity-80' : 'text-text-secondary';
  const marker = tone === 'document' ? 'text-text-tertiary' : name;

  return (
    <>
      <span className={`mr-0.5 ${marker}`}>@</span>
      <span className={name}>{children}</span>
    </>
  );
}
