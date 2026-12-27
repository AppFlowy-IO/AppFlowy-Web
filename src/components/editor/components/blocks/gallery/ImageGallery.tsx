import React, { useCallback, useMemo } from 'react';

import type { GalleryPhoto } from './useDisplayPhotos';

const GROUP_SIZE = 4;

interface GridPhoto {
  src: string;
  /** Its place in the whole gallery. A row can show its photos in another order. */
  index: number;
}

interface ImageGalleryProps {
  images: GalleryPhoto[];
  onPreview: (index: number) => void;
}

const ImageGallery: React.FC<ImageGalleryProps> = ({ images, onPreview }) => {
  const optimizeImageUrl = useCallback((src: string, width: number, height: number): string => {
    // An upload, or the pixel that stands in for it, has only one size.
    if (/^(blob|data):/.test(src)) return src;
    const url = new URL(src);

    url.searchParams.set('auto', 'format');
    url.searchParams.set('fit', 'crop');
    url.searchParams.set('q', '80');
    return `${url.toString()}&w=${width}&h=${height}`;
  }, []);

  const groupImages = useCallback((images: GalleryPhoto[], groupSize: number = GROUP_SIZE): GridPhoto[][] => {
    return images.reduce((acc, _, index) => {
      if (index % groupSize === 0) {
        acc.push(images.slice(index, index + groupSize).map((img, offset) => ({ src: img.src, index: index + offset })));
      }

      return acc;
    }, [] as GridPhoto[][]);
  }, []);

  const imageGroups = useMemo(() => groupImages(images), [images, groupImages]);

  const renderImage = useCallback(({ src, index }: GridPhoto, width: number, height: number) => (
    <img
      key={src}
      alt={`Image ${index + 1}`}
      src={optimizeImageUrl(src, width, height)}
      className="w-full h-full object-cover rounded cursor-pointer transition-transform hover:scale-105"
      onClick={() => onPreview(index)}
    />
  ), [optimizeImageUrl, onPreview]);

  const renderGroup = useCallback((group: GridPhoto[], groupIndex: number) => {
    const isOdd = groupIndex % 2 !== 0;

    const renderLargeImage = (image: GridPhoto) => (
      <div className="w-1/2 h-96 p-1">
        {renderImage(image, 600, 800)}
      </div>
    );

    const renderSmallImages = (images: GridPhoto[]) => (
      <div className="w-1/2 h-96 flex flex-col">
        {images.length === 2 ? (
          <>
            <div className="h-1/2 p-1">{images[0] && renderImage(images[0], 600, 400)}</div>
            <div className="h-1/2 p-1">{images[1] && renderImage(images[1], 600, 400)}</div>
          </>
        ) : (
          <>
            <div className="h-1/2 flex">
              <div className="w-1/2 p-1">{images[0] && renderImage(images[0], 300, 400)}</div>
              <div className="w-1/2 p-1">{images[1] && renderImage(images[1], 300, 400)}</div>
            </div>
            <div className="h-1/2 p-1">{images[2] && renderImage(images[2], 600, 400)}</div>
          </>
        )}
      </div>
    );

    if (group.length === 1) {
      return <div className="w-full h-96 p-1">
        {renderImage(group[0], 1200, 800)}
      </div>;
    }

    if (group.length === 2) {
      return (
        <>
          {renderLargeImage(group[0])}
          {renderLargeImage(group[1])}
        </>
      );
    }

    if (isOdd) {
      const smallImages = group.length === 3 ? [group[0], group[2]] : [group[0], group[1], group[3]];
      const largeImage = group.length === 3 ? group[1] : group[2];

      return (
        <>
          {renderSmallImages(smallImages)}
          {largeImage && renderLargeImage(largeImage)}
        </>
      );
    } else {
      return (
        <>
          {renderLargeImage(group[0])}
          {renderSmallImages(group.slice(1))}
        </>
      );
    }
  }, [renderImage]);

  return (
    <div className="container mx-auto">
      {imageGroups.map((group, groupIndex) => (
        <div key={groupIndex} className="flex -mx-1">
          {renderGroup(group, groupIndex)}
        </div>
      ))}
    </div>
  );
};

export default ImageGallery;