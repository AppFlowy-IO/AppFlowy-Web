import { useRef } from 'react';

import { ViewCover } from '@/application/types';
import { useAuthenticatedImage } from '@/components/_shared/hooks/useAuthenticatedImage';
import { renderColor } from '@/utils/color';
import { coverOffsetToObjectPosition, resolveViewCover } from '@/utils/cover';

const defaultCover = '/covers/m_cover_image_1.png';

export function PageLinkCover({
  cover,
  failedImage,
  onError,
}: {
  cover?: ViewCover;
  failedImage: string;
  onError: (image: string) => void;
}) {
  const boxRef = useRef<HTMLDivElement>(null);
  const resolved = resolveViewCover(cover);
  const color = resolved?.coverType === 'color' ? renderColor(resolved.coverValue) : undefined;
  const image = useAuthenticatedImage(color ? undefined : resolved?.coverValue, { fit: 'cover', boxRef });
  const showCover = !!image && failedImage !== image;

  return (
    <div ref={boxRef} className='h-full w-full' style={{ background: color }}>
      {!color && (
        <img
          draggable={false}
          src={showCover ? image : defaultCover}
          alt=''
          className='h-full w-full object-cover'
          style={{ objectPosition: coverOffsetToObjectPosition(showCover ? cover?.offset : 0) }}
          onError={showCover ? () => onError(image) : undefined}
        />
      )}
    </div>
  );
}
