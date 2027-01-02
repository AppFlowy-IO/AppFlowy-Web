import { useLayoutEffect, useRef } from 'react';

import { Progress } from '@/components/ui/progress';

function scrollPage(table: HTMLElement) {
  return table.closest<HTMLElement>('.appflowy-scroll-container');
}

export function revealMeetingTableEnd(table: HTMLElement) {
  const page = scrollPage(table);

  if (!page || page.scrollHeight - page.clientHeight - page.scrollTop <= 1) return;

  page.scrollTo({
    top: page.scrollHeight,
    behavior: window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth',
  });
}

// The calendar above the table can push its sticky footer below the visible
// page. Keep the loader in view without scrolling either list during prefetch.
export function MeetingPageProgress({ label }: { label: string }) {
  const footer = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const indicator = footer.current;
    const table = indicator?.parentElement;
    const page = table && scrollPage(table);

    if (!indicator || !table || !page) return;
    const position = () => {
      const bottom = Math.min(window.innerHeight, page.getBoundingClientRect().bottom);
      const clipped = Math.max(0, table.getBoundingClientRect().bottom - bottom);

      indicator.style.bottom = Math.ceil(clipped) + 'px';
    };

    position();
    const observer = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(position);

    observer?.observe(table);
    if (page.firstElementChild) observer?.observe(page.firstElementChild);
    page.addEventListener('scroll', position, { passive: true });
    window.addEventListener('resize', position);
    return () => {
      observer?.disconnect();
      page.removeEventListener('scroll', position);
      window.removeEventListener('resize', position);
    };
  }, []);

  return (
    <div ref={footer} className='pointer-events-none sticky bottom-0 left-0 flex h-9 items-center justify-center'>
      <div className='rounded-full bg-surface-container-layer-01 p-1'>
        <Progress role='progressbar' aria-label={label} variant='primary' />
      </div>
    </div>
  );
}
