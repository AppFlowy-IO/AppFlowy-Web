import { ComponentProps, CSSProperties } from 'react';

import { cn } from '@/lib/utils';

import { PageVerificationControl } from './PageVerificationControl';

/** The status or "Verify" in its own line below a title, on phones and in narrow windows, whose bar has no room for it. */
export function VerificationHeader({
  className,
  style,
  ...control
}: Pick<ComponentProps<typeof PageVerificationControl>, 'targetId' | 'workspaceId' | 'readOnly'> & {
  className?: string;
  style?: CSSProperties;
}) {
  return (
    <div
      style={style}
      className={cn('flex max-w-full empty:hidden [&>button]:-ml-1 [&>button]:px-1 [&>button]:text-sm', className)}
    >
      <PageVerificationControl {...control} />
    </div>
  );
}
