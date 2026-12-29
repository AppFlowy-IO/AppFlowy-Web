import { useRef, useState } from 'react';

import { ViewCover } from '@/application/types';
import { useAuthenticatedImage } from '@/components/_shared/hooks/useAuthenticatedImage';
import { renderColor } from '@/utils/color';
import { coverOffsetToObjectPosition, resolveViewCover } from '@/utils/cover';

const defaultCover = '/covers/embeds/default.png';

export function PageLinkCover({ cover, bookmark = false }: { cover?: ViewCover; bookmark?: boolean }) {
  const boxRef = useRef<HTMLDivElement>(null);
  const [failedImage, setFailedImage] = useState<string>();
  const resolved = resolveViewCover(cover);
  const color = resolved?.coverType === 'color' ? renderColor(resolved.coverValue) : undefined;
  const image = useAuthenticatedImage(color ? undefined : resolved?.coverValue, { fit: 'cover', boxRef });
  const showCover = !!image && failedImage !== image;

  return (
    <div ref={boxRef} className={bookmark ? 'bookmark-page-cover' : 'embed-page-cover'} style={{ background: color }}>
      {!color && (
        <img
          draggable={false}
          src={showCover ? image : bookmark ? '/covers/bookmarks/default.png' : defaultCover}
          alt=''
          className={!showCover && bookmark ? 'bookmark-default-cover' : 'h-full w-full object-cover'}
          style={{ objectPosition: coverOffsetToObjectPosition(showCover ? cover?.offset : 0) }}
          onError={showCover ? () => setFailedImage(image) : undefined}
        />
      )}
    </div>
  );
}
