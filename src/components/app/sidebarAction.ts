import { cn } from '@/lib/utils';

// Keep the 20px glyphs centered in the same 22px space as the Desktop sidebar.
export const sidebarActionClass = cn(
  'group/action flex min-h-[30px] w-full cursor-pointer select-none items-center justify-start gap-1.5 !rounded-200 px-1.5 py-1',
  // Escape restores keyboard focus. Keep the ring, but only highlight one row under the pointer.
  'text-sm font-normal text-text-primary hover:bg-fill-content-hover group-[:not(:hover)]/actions:focus-visible:bg-fill-content-hover',
  'focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-border-theme-thick',
  '[&_svg]:mx-px [&_svg]:h-5 [&_svg]:w-5 [&_svg]:shrink-0'
);

export const sidebarActionLabelClass =
  'truncate opacity-80 group-focus-visible/action:opacity-100 group-hover/action:opacity-100 group-aria-expanded/action:opacity-100';
