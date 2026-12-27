import { forwardRef, lazy, memo, Suspense, useCallback, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Element } from 'slate';
import { useReadOnly, useSlateStatic } from 'slate-react';

import { YjsEditor } from '@/application/slate-yjs';
import { BlockType, GalleryLayout } from '@/application/types';
import { ReactComponent as GalleryIcon } from '@/assets/icons/gallery.svg';
import { GalleryPreview } from '@/components/_shared/gallery-preview';
import { notify } from '@/components/_shared/notify';
import { usePopoverContext } from '@/components/editor/components/block-popover/BlockPopoverContext';
import GalleryToolbar from '@/components/editor/components/blocks/gallery/GalleryToolbar';
import ImageGallery from '@/components/editor/components/blocks/gallery/ImageGallery';
import { GalleryPhoto, useDisplayPhotos } from '@/components/editor/components/blocks/gallery/useDisplayPhotos';
import { EditorElementProps, GalleryBlockNode } from '@/components/editor/editor.type';
import { useEditorContext } from '@/components/editor/EditorContext';
import { copyTextToClipboard } from '@/utils/copy';
import { downloadFile } from '@/utils/download';
import {
  fileNameFromUrl,
  isAppFlowyAuthenticatedFileUrl,
  resolveAuthenticatedFileRoute,
  resolveFileUrl,
} from '@/utils/file-storage-url';

// Slate needs the selected block and its text leaf on the first render.
// Only the populated carousel can suspend while its viewer loads.
const Carousel = lazy(() => import('./Carousel'));

const GalleryBlock = memo(
  forwardRef<HTMLDivElement, EditorElementProps<GalleryBlockNode>>(({ node, children, ...attributes }, ref) => {
    const { t } = useTranslation();
    const { workspaceId, viewId } = useEditorContext();
    const { images = [], layout = GalleryLayout.Carousel } = useMemo(() => node.data || {}, [node.data]);
    const [openPreview, setOpenPreview] = useState(false);
    const previewIndexRef = useRef(0);
    const [hovered, setHovered] = useState(false);
    const editor = useSlateStatic() as YjsEditor;
    const readOnly = useReadOnly() || editor.isElementReadOnly(node as unknown as Element);
    const emptyRef = useRef<HTMLDivElement>(null);
    const { openPopover } = usePopoverContext();

    const className = useMemo(() => {
      const classList = ['gallery-block', 'relative', 'w-full', 'cursor-default', attributes.className || ''];

      return classList.join(' ');
    }, [attributes.className]);

    const photos = useMemo(() => {
      return images.flatMap<GalleryPhoto>((image) => {
        const src = resolveFileUrl(image.url, workspaceId, viewId);

        if (!src) return [];
        // Relative upload paths belong to the API origin, which can differ from the page's.
        const upload = resolveAuthenticatedFileRoute(src);

        if (upload) return { src: upload.url, thumb: upload.url };
        if (/^(blob|data):/i.test(src)) return { src, thumb: src };
        let url: URL;

        try {
          url = new URL(src);
        } catch {
          // Keep the rest of the gallery usable if a saved link is malformed.
          return [];
        }

        url.searchParams.set('auto', 'format');
        url.searchParams.set('fit', 'crop');
        return {
          src,
          thumb: url.toString() + '&w=240&q=80',
          responsive: [url.toString() + '&w=480&q=80 480', url.toString() + '&w=800&q=80 800'].join(', '),
        };
      });
    }, [images, workspaceId, viewId]);
    const displayPhotos = useDisplayPhotos(photos);

    const handleOpenPreview = useCallback(() => {
      setOpenPreview(true);
    }, []);

    const handleCopy = useCallback(async () => {
      const image = photos[previewIndexRef.current];

      if (!image) {
        return;
      }

      await copyTextToClipboard(image.src);
      notify.success(t('publish.copy.imageBlock'));
    }, [photos, t]);

    const handleDownload = useCallback(() => {
      const image = photos[previewIndexRef.current];

      if (!image) {
        return;
      }

      if (isAppFlowyAuthenticatedFileUrl(image.src)) {
        void downloadFile(image.src, fileNameFromUrl(image.src));
      } else {
        window.open(image.src, '_blank', 'noopener,noreferrer');
      }
    }, [photos]);

    const handlePreviewIndex = useCallback((index: number) => {
      previewIndexRef.current = index;
    }, []);
    const handleOpenUploadPopover = useCallback(() => {
      if (readOnly || !emptyRef.current) return;

      openPopover(node.blockId, BlockType.GalleryBlock, emptyRef.current);
    }, [node.blockId, openPopover, readOnly]);

    return (
      <div
        contentEditable={readOnly ? false : undefined}
        {...attributes}
        className={className}
        onMouseEnter={() => {
          if (!photos.length) return;
          setHovered(true);
        }}
        onMouseLeave={() => setHovered(false)}
        onClick={() => {
          if (!photos.length) {
            handleOpenUploadPopover();
          }
        }}
      >
        <div ref={ref} className={'absolute left-0 top-0 h-full w-full caret-transparent'}>
          {children}
        </div>
        <div
          contentEditable={false}
          data-media-placeholder={photos.length === 0}
          className={`embed-block p-4 ${photos.length > 0 ? '!rounded-none !border-none !bg-transparent !p-0' : ''}`}
        >
          {photos.length > 0 ? (
            layout === GalleryLayout.Carousel ? (
              <Suspense fallback={<div className='carousel-container w-full' aria-busy='true' />}>
                <Carousel
                  onPreview={handlePreviewIndex}
                  photos={photos}
                  images={displayPhotos}
                  autoplay={!openPreview}
                />
              </Suspense>
            ) : (
              <ImageGallery
                onPreview={(index) => {
                  previewIndexRef.current = index;
                  handleOpenPreview();
                }}
                images={displayPhotos}
              />
            )
          ) : (
            <div ref={emptyRef} className={'flex w-full select-none items-center gap-4 text-text-secondary'}>
              <GalleryIcon />
              {t('document.plugins.image.addAnImageMobile')}
            </div>
          )}
        </div>

        {hovered && <GalleryToolbar onCopy={handleCopy} onDownload={handleDownload} onOpenPreview={handleOpenPreview} />}

        {openPreview && (
          <Suspense>
            <GalleryPreview
              workspaceId={workspaceId}
              viewId={viewId}
              images={photos}
              previewIndex={previewIndexRef.current}
              open={openPreview}
              onClose={() => {
                setOpenPreview(false);
              }}
            />
          </Suspense>
        )}
      </div>
    );
  })
);

export default GalleryBlock;
