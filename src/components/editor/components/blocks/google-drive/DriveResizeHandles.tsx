import { RefObject, useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';

import { GoogleDriveBlockData } from '@/application/types';

import { driveSize } from './drive-data';

const labels = {
  left: 'document.plugins.googleDrive.resizeLeft',
  right: 'document.plugins.googleDrive.resizeRight',
  top: 'document.plugins.googleDrive.resizeTop',
  bottom: 'document.plugins.googleDrive.resizeBottom',
} as const;

type Size = ReturnType<typeof driveSize>;
export const MIN_RESIZE_WIDTH = 120;

export function DriveResizeHandles({
  container,
  renderedCard,
  data,
  onDraft,
  onCommit,
}: {
  renderedCard?: RefObject<HTMLDivElement>;
  container: RefObject<HTMLDivElement>;
  data: GoogleDriveBlockData;
  onDraft: (value?: Size) => void;
  onCommit: (value: Size) => void;
}) {
  const { t } = useTranslation();
  // A nested Embed can be wider than its saved fraction or capped at
  // its default width. Vertical drags should keep an existing fraction.
  const availableWidth = () =>
    renderedCard ? container.current?.getBoundingClientRect().width : container.current?.clientWidth;
  const currentSize = (horizontal: boolean, width: number) => {
    const size = driveSize(data);

    if (renderedCard?.current && (horizontal || data.width_factor === undefined)) {
      size.width_factor = Math.min(1, renderedCard.current.getBoundingClientRect().width / width);
    }

    return size;
  };

  const commitSize = (initial: Size, next: Size) => {
    // Hitting the minimum should not overwrite a smaller saved fraction.
    if (next.width_factor !== initial.width_factor || next.height_factor !== initial.height_factor) {
      onCommit(next);
    }
  };

  const cleanup = useRef<() => void>();

  // A remote replacement/resize must cancel the gesture captured for the old
  // source or dimensions, just as unmounting releases its pointer listeners.
  useEffect(
    () => () => cleanup.current?.(),
    [data.url, data.file_id, data.email, data.align, data.width_factor, data.height_factor]
  );
  return (
    <>
      {(['left', 'right', 'top', 'bottom'] as const).map((side) => (
        <button
          key={side}
          type='button'
          className={`drive-resize drive-resize-${side}`}
          aria-label={t(labels[side])}
          onPointerDown={(event) => {
            event.preventDefault();
            event.stopPropagation();
            cleanup.current?.();
            const width = availableWidth();

            if (!width) return;
            const horizontal = side === 'left' || side === 'right';
            const initial = currentSize(horizontal, width);
            const { clientX, clientY, pointerId } = event;
            const handle = event.currentTarget;
            let next = initial;

            // Cross-origin iframes can swallow moves despite pointer capture.
            // Mark the gesture before the first move so the preview yields input.
            onDraft(initial);
            handle.setPointerCapture(pointerId);
            const move = (move: PointerEvent) => {
              const delta = horizontal
                ? ((move.clientX - clientX) / width) * (data.align === 'center' ? 2 : 1)
                : (move.clientY - clientY) / 400;
              const factor = side === 'left' || side === 'top' ? -1 : 1;

              next = horizontal
                ? {
                    ...initial,
                    width_factor: Math.min(1, Math.max(MIN_RESIZE_WIDTH / width, initial.width_factor + delta * factor)),
                  }
                : { ...initial, height_factor: Math.min(3, Math.max(0.3, initial.height_factor + delta * factor)) };
              onDraft(next);
            };

            const dispose = () => {
              handle.removeEventListener('pointermove', move);
              handle.removeEventListener('pointerup', commit);
              handle.removeEventListener('pointercancel', cancel);
              handle.removeEventListener('lostpointercapture', cancel);
              if (handle.hasPointerCapture(pointerId)) handle.releasePointerCapture(pointerId);
              cleanup.current = undefined;
            };

            const commit = () => {
              dispose();
              onDraft(undefined);
              commitSize(initial, next);
            };

            const cancel = () => {
              dispose();
              onDraft(undefined);
            };

            cleanup.current = cancel;
            handle.addEventListener('pointermove', move);
            handle.addEventListener('pointerup', commit);
            handle.addEventListener('pointercancel', cancel);
            handle.addEventListener('lostpointercapture', cancel);
          }}
          onKeyDown={(event) => {
            const horizontal = side === 'left' || side === 'right';

            if (!(horizontal ? ['ArrowLeft', 'ArrowRight'] : ['ArrowUp', 'ArrowDown']).includes(event.key)) return;
            event.preventDefault();
            event.stopPropagation();
            const width = availableWidth();

            if (!width) return;
            const size = currentSize(horizontal, width);
            const direction = event.key === 'ArrowRight' || event.key === 'ArrowDown' ? 1 : -1;
            const factor = side === 'left' || side === 'top' ? -1 : 1;
            const minimum = MIN_RESIZE_WIDTH / width;

            commitSize(
              size,
              horizontal
                ? { ...size, width_factor: Math.min(1, Math.max(minimum, size.width_factor + direction * factor * 0.05)) }
                : { ...size, height_factor: Math.min(3, Math.max(0.3, size.height_factor + direction * factor * 0.05)) }
            );
          }}
        />
      ))}
    </>
  );
}
