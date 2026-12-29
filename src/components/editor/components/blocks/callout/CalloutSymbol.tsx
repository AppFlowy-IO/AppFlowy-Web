import { useRef } from 'react';

import { useAuthenticatedImage } from '@/components/_shared/hooks/useAuthenticatedImage';
import { cn } from '@/lib/utils';
import { isFlagEmoji } from '@/utils/emoji';

import { CalloutGlyph } from './CalloutGlyph';

import type { CalloutIconData } from './callout.utils';

/** An uploaded icon is a private file: a plain `<img src>` would be refused. */
function UploadedSymbol({ url }: { url: string }) {
  const boxRef = useRef<HTMLImageElement>(null);
  const src = useAuthenticatedImage(url, { fit: 'contain', boxRef });

  return (
    <img
      ref={boxRef}
      src={src || undefined}
      alt=''
      // Browsers outline an image that has no source yet.
      className={cn('h-5 w-5 object-contain', !src && 'invisible')}
      draggable={false}
    />
  );
}

/** The native callout icon without its editing controls. */
export function CalloutSymbol({ icon, color }: { icon: CalloutIconData; color: string }) {
  if (icon.type === 'emoji') return <span className={isFlagEmoji(icon.value) ? 'icon' : undefined}>{icon.value}</span>;
  if (icon.type === 'custom') return <UploadedSymbol url={icon.value} />;
  return <CalloutGlyph id={icon.value} color={icon.color || color} />;
}
