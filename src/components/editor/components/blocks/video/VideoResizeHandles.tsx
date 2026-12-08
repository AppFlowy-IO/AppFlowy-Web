import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';

import { VideoBlockData } from '@/application/types';

import { videoAlignment } from './video-data';

export function VideoResizeHandles({
  data,
  width,
  available,
  ratio,
  owner,
  onDraft,
  onCommit,
}: {
  data: VideoBlockData;
  width: number;
  available: number;
  ratio: number;
  owner?: string;
  onDraft: (width?: number) => void;
  onCommit: (factor: number) => void;
}) {
  const { t } = useTranslation();
  const cleanup = useRef<() => void>();

  useEffect(
    () => () => cleanup.current?.(),
    [data.url, data.url_type, data.video_type, data.align, data.width, data.height, data.size_factor, available, owner]
  );
  const clamp = (value: number) => Math.min(available, Math.max(Math.min(120, available), value));

  return (
    <>
      {(['left', 'right', 'top', 'bottom'] as const).map((side) => {
        const horizontal = side === 'left' || side === 'right';
        const direction = side === 'left' || side === 'top' ? -1 : 1;

        return (
          <button
            key={side}
            type='button'
            className={`video-resize video-resize-${side}`}
            aria-label={t(
              `document.plugins.googleDrive.resize${side.charAt(0).toUpperCase()}${side.slice(
                1
              )}` as 'document.plugins.googleDrive.resizeLeft'
            )}
            onPointerDown={(event) => {
              event.preventDefault();
              event.stopPropagation();
              cleanup.current?.();
              if (!available) return;
              const { clientX, clientY, pointerId } = event;
              const handle = event.currentTarget;
              let next = width;

              onDraft(width);
              handle.setPointerCapture(pointerId);
              const move = (event: PointerEvent) => {
                const delta = horizontal
                  ? (event.clientX - clientX) * (videoAlignment(data) === 'center' ? 2 : 1)
                  : (event.clientY - clientY) * ratio;

                next = clamp(width + delta * direction);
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
                onCommit(next / available);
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
              if (!(horizontal ? ['ArrowLeft', 'ArrowRight'] : ['ArrowUp', 'ArrowDown']).includes(event.key)) return;
              event.preventDefault();
              event.stopPropagation();
              const delta = event.key === 'ArrowRight' || event.key === 'ArrowDown' ? 10 : -10;

              if (available) onCommit(clamp(width + direction * delta * (horizontal ? 1 : ratio)) / available);
            }}
          />
        );
      })}
    </>
  );
}
