import lightGallery from 'lightgallery';
import { memo, useEffect, useLayoutEffect, useRef } from 'react';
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
  const instance = useRef<ReturnType<typeof lightGallery> | null>(null);
  const imagesRef = useRef(images);
  const previewRef = useRef(onPreview);

  useLayoutEffect(() => {
    imagesRef.current = images;
    previewRef.current = onPreview;
  }, [images, onPreview]);

  useEffect(() => {
    const container = containerRef.current;

    if (!container || !photos.length) return;

    // Each viewer needs its own event target. The old one can still be closing
    // when the next list opens, and the React wrapper leaves its listeners behind.
    const host = container.ownerDocument.createElement('div');

    host.className = 'lg-react-element';
    container.appendChild(host);
    const viewer = lightGallery(host, {
      container,
      plugins,
      dynamic: true,
      dynamicEl: imagesRef.current.slice(),
      autoplay: true,
      progressBar: false,
      speed: 500,
      slideDelay: 0,
      thumbWidth: 90,
      thumbMargin: 6,
      closable: false,
    });

    instance.current = viewer;
    const handleAppend = (event: Event) => {
      const { index } = (event as CustomEvent<{ index: number }>).detail;

      // Without an address the viewer keeps its spinner until the photo arrives.
      if (imagesRef.current[index]?.src !== LOADING_PHOTO) return;
      viewer.outer.get().querySelector(`.lg-object[data-index="${index}"]`)?.removeAttribute('src');
    };

    const handleSlide = (event: Event) => {
      previewRef.current((event as CustomEvent<{ index: number }>).detail.index);
    };

    host.addEventListener('lgAfterAppendSlide', handleAppend);
    // Copy, download and full screen must already target the next photo during the transition.
    host.addEventListener('lgBeforeSlide', handleSlide);
    viewer.openGallery(Math.ceil(photos.length / 2) - 1);
    return () => {
      host.removeEventListener('lgAfterAppendSlide', handleAppend);
      host.removeEventListener('lgBeforeSlide', handleSlide);
      viewer.destroy();
      host.remove();
      instance.current = null;
    };
  }, [photos]);

  useEffect(() => {
    const player = instance.current?.plugins[1];

    if (autoplay && photos.length > 1) {
      player?.startAutoPlay();
    } else {
      player?.stopAutoPlay();
    }
  }, [autoplay, photos]);

  // Rendering the viewer builds it again and loses the current slide, so a photo
  // that finishes loading goes straight into the open one.
  useEffect(() => {
    const viewer = instance.current;

    if (!viewer) return;
    const before = viewer.galleryItems;

    viewer.galleryItems = images;
    images.forEach(({ src }, index) => {
      if (before[index]?.src === src) return;
      // The thumbnail, and the slide if it has been opened. The page can still
      // hold the previous viewer, which closes with an animation.
      viewer.outer.get()
        .querySelectorAll(`.lg-thumb-item img[data-lg-item-id="${index}"], .lg-object[data-index="${index}"]`)
        .forEach((image) => image.setAttribute('src', src));
    });
  }, [images]);

  return (
    <div className='flex flex-col images-carousel w-full'>
      <div className='relative carousel-container' ref={containerRef} />
    </div>
  );
}

export default memo(Carousel);
