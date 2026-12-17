import ImageRender from '@/components/_shared/image-render/ImageRender';
import { renderColor } from '@/utils/color';
import { coverOffsetToObjectPosition } from '@/utils/cover';
import type { DisplayFit } from '@/utils/display-size-image';

/** Shared cover artwork, without page editing controls or layout constraints. */
export default function ViewCoverContent({
  coverType,
  coverValue,
  coverOffset,
  decodeAtDisplaySize,
}: {
  coverType: string;
  coverValue: string;
  coverOffset?: number;
  /**
   * Decode an image cover at the size of the box it is drawn in, not at full resolution: for a
   * small cover, such as the strip of a card. The parent must size that box itself.
   */
  decodeAtDisplaySize?: DisplayFit;
}) {
  if (coverType === 'color') {
    return <div style={{ background: renderColor(coverValue) }} className='h-full w-full' />;
  }

  if (coverType === 'custom' || coverType === 'built_in') {
    return (
      <ImageRender
        key={coverValue}
        draggable={false}
        src={coverValue}
        alt=''
        className='h-full w-full object-cover'
        style={{ objectPosition: coverOffsetToObjectPosition(coverOffset) }}
        decodeAtDisplaySize={decodeAtDisplaySize}
      />
    );
  }

  return null;
}
