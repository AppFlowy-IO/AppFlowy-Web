import LightGallery from 'lightgallery/react';
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import 'lightgallery/css/lightgallery.css';
import 'lightgallery/css/lg-thumbnail.css';
import 'lightgallery/css/lg-autoplay.css';
import './carousel.scss';
import lgThumbnail from 'lightgallery/plugins/thumbnail';
import lgAutoplay from 'lightgallery/plugins/autoplay';

import { GalleryPhoto, LOADING_PHOTO } from './useDisplayPhotos';

const plugins = [lgThumbnail, lgAutoplay];

function Carousel ({ photos, images, onPreview, autoplay }: {
  /** The gallery's own list. The viewer is built again when it changes. */
  photos: GalleryPhoto[];
  /** What there is to show of each of them so far. */
  images: GalleryPhoto[];
  onPreview: (index: number) => void;
  autoplay?: boolean;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const instance = useRef<any | null>(null);
  const [rendered, setRendered] = useState(false);
  const imagesRef = useRef(images);

  imagesRef.current = images;

  useEffect(() => {
    setRendered(true);

  }, []);

  useEffect(() => {
    if (!instance.current) return;
    if (autoplay) {
      instance.current.plugins[1].startAutoPlay();
    } else {
      instance.current.plugins[1].stopAutoPlay();
    }

  }, [autoplay]);

  // The viewer's React wrapper never drops a listener, so these stay the same for every list.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const handleInit = useCallback((detail: any) => {
    instance.current = detail.instance;
    detail.instance.openGallery(Math.ceil(imagesRef.current.length / 2) - 1);
  }, []);

  // Without an address, the slide keeps the viewer's own spinner until its photo arrives.
  const handleAppendSlide = useCallback(({ index }: { index: number }) => {
    if (imagesRef.current[index]?.src !== LOADING_PHOTO) return;
    instance.current.outer.get().querySelector(`.lg-object[data-index="${index}"]`)?.removeAttribute('src');
  }, []);

  // Rendering the viewer builds it again and loses the current slide, so a photo
  // that finishes loading goes straight into the open one.
  useEffect(() => {
    const viewer = instance.current;

    if (!viewer) return;
    const before = viewer.galleryItems as GalleryPhoto[];

    viewer.galleryItems = images;
    images.forEach(({ src }, index) => {
      if (before[index]?.src === src) return;
      // The thumbnail, and the slide if it has been opened. The page can still
      // hold the previous viewer, which closes with an animation.
      (viewer.outer.get() as HTMLElement)
        .querySelectorAll(`.lg-thumb-item img[data-lg-item-id="${index}"], .lg-object[data-index="${index}"]`)
        .forEach((image) => image.setAttribute('src', src));
    });
  }, [images]);

  const handleAfterSlide = useCallback((detail: { index: number }) => {
    onPreview(detail.index);
  }, [onPreview]);

  const renderCarousel = useMemo(() => {
    if (!containerRef.current || !rendered) return;
    return <LightGallery
      container={containerRef.current}
      onInit={handleInit}
      onAfterAppendSlide={handleAppendSlide}
      onAfterSlide={handleAfterSlide}
      plugins={plugins}
      dynamic={true}
      dynamicEl={photos.map((_, index) => imagesRef.current[index])}
      autoplay={true}
      progressBar={false}
      speed={500}
      slideDelay={0}
      thumbWidth={90}
      thumbMargin={6}
      closable={false}
    />;
  }, [handleAfterSlide, handleAppendSlide, handleInit, photos, rendered]);

  return (
    <div className={'flex flex-col images-carousel w-full'}>
      <div
        className={'relative carousel-container'}
        ref={containerRef}
      ></div>

      {renderCarousel}

    </div>
  );
}

export default memo(Carousel);