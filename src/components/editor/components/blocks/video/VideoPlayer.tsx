import { CircularProgress, Popover, Popper, Slider, Tooltip } from '@mui/material';
import {
  forwardRef,
  lazy,
  ReactNode,
  Suspense,
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from 'react';
import type ReactPlayer from 'react-player';
import { useTranslation } from 'react-i18next';

import { ReactComponent as CheckIcon } from '@/assets/icons/check.svg';
import errorIllustration from '@/assets/icons/video-block/error.svg';
import { notify } from '@/components/_shared/notify';
import { Button } from '@/components/ui/button';
import { isAppFlowyAuthenticatedFileUrl } from '@/utils/file-storage-url';

import { ImageIcon } from '../image/ImageIcons';
import { PDFMenuRow, pdfMenuPaper } from '../pdf/PDFMenuItems';

import { useVideoSource } from './useVideoSource';
import { isDirectVideo, videoTime } from './video-data';
import { VideoIcon } from './VideoIcons';

const ProviderPlayer = lazy(() => import('react-player/lazy'));
const speeds = [0.5, 0.75, 1, 1.25, 1.5, 2];

export type VideoPlayerHandle = { fullscreen: () => void };

/** Fullscreen promotes this element, retaining the decoder, time, and playback.
 * Only an intentional retry remounts a failed source. */
export const VideoPlayer = forwardRef<
  VideoPlayerHandle,
  {
    source: string;
    name: string;
    toolbar?: ReactNode;
    children?: ReactNode;
    resizing?: boolean;
    onMetadata: (width: number, height: number, duration: number) => void;
    onTitle?: (title: string) => void;
  }
>(({ source, name, toolbar, children, resizing, onMetadata, onTitle }, forwardedRef) => {
  const { t } = useTranslation();
  const root = useRef<HTMLDivElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  const [attempt, setAttempt] = useState(0);
  const resolved = useVideoSource(source, attempt);
  const [failed, setFailed] = useState(false);
  const [ready, setReady] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [time, setTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [volume, setVolume] = useState(1);
  const [speed, setSpeed] = useState(1);
  const [full, setFull] = useState(false);
  const [control, setControl] = useState<{ type: 'volume' | 'speed' | 'more'; anchor: HTMLElement }>();
  const volumePanel = useRef<HTMLDivElement>(null);
  const [preview, setPreview] = useState<number>();
  const titleRequest = useRef<{ cancelled: boolean; timer?: ReturnType<typeof setTimeout> }>();
  const titleCallback = useRef(onTitle);

  titleCallback.current = onTitle;
  useEffect(
    () => () => {
      if (titleRequest.current) {
        titleRequest.current.cancelled = true;
        clearTimeout(titleRequest.current.timer);
      }
    },
    [attempt]
  );

  useEffect(() => {
    if (control?.type !== 'volume') return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const move = (event: MouseEvent) => {
      const target = event.target;

      if (!(target instanceof Node)) return;
      if (control.anchor.contains(target) || volumePanel.current?.contains(target)) {
        clearTimeout(timer);
        timer = undefined;
      } else if (!timer) timer = setTimeout(() => setControl(undefined), 250);
    };

    const outside = (event: Event) => {
      if (
        event.target instanceof Node &&
        !control.anchor.contains(event.target) &&
        !volumePanel.current?.contains(event.target)
      )
        setControl(undefined);
    };

    document.addEventListener('mousemove', move);
    document.addEventListener('pointerdown', outside);
    document.addEventListener('focusin', outside);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('mousemove', move);
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('focusin', outside);
    };
  }, [control]);
  const direct = isDirectVideo(source) || isAppFlowyAuthenticatedFileUrl(source);
  const error = failed || resolved.error;

  useEffect(() => {
    if (error) setControl(undefined);
  }, [error]);
  useEffect(() => {
    const element = video.current;

    // React Strict Mode replays effects without recreating the DOM node.
    if (element && resolved.url && element.getAttribute('src') !== resolved.url) element.src = resolved.url;
    return () => {
      element?.pause();
      element?.removeAttribute('src');
      element?.load();
    };
  }, [resolved.url, attempt, error]);
  const toggleFullscreen = useCallback(() => {
    const operation =
      document.fullscreenElement === root.current ? document.exitFullscreen() : root.current?.requestFullscreen();

    void operation?.catch(() => notify.error(t('web.videoBlock.actionFailed')));
  }, [t]);

  useImperativeHandle(forwardedRef, () => ({ fullscreen: toggleFullscreen }), [toggleFullscreen]);
  useEffect(() => {
    const change = () => {
      setFull(document.fullscreenElement === root.current);
      setControl(undefined);
    };

    document.addEventListener('fullscreenchange', change);
    return () => document.removeEventListener('fullscreenchange', change);
  }, []);
  const readMetadata = () => {
    const element = video.current;

    if (!element) return;
    const value = Number.isFinite(element.duration) ? element.duration : 0;

    if (element.videoWidth > 0 && element.videoHeight > 0) {
      setReady(true);
      setDuration(value);
      onMetadata(element.videoWidth, element.videoHeight, value);
    }
  };

  // Cached metadata may already be available when the media element mounts.
  const metadataCallback = useRef(readMetadata);

  metadataCallback.current = readMetadata;
  useEffect(() => {
    metadataCallback.current();
  }, [resolved.url, attempt]);
  useEffect(() => {
    if (video.current) {
      video.current.volume = volume;
      video.current.playbackRate = speed;
    }
  }, [volume, speed, resolved.url, attempt]);
  useEffect(() => {
    if (!resolved.url || ready || error) return;
    const timeout = setTimeout(() => setFailed(true), 30_000);

    return () => clearTimeout(timeout);
  }, [resolved.url, ready, error, attempt]);

  const play = () => {
    const element = video.current;

    if (!element) return;
    if (!element.paused) element.pause();
    else {
      if (element.ended || (Number.isFinite(element.duration) && element.currentTime >= element.duration - 0.05))
        element.currentTime = 0;
      void element.play().catch((error: unknown) => {
        // A browser policy or interrupted play request is not a corrupt video.
        if (error instanceof DOMException && error.name === 'AbortError') return;
        notify.error(t('web.videoBlock.playbackBlocked'));
      });
    }
  };

  const controlButton = (type: 'volume' | 'speed' | 'more') => (
    <Tooltip title={t(type === 'more' ? 'button.more' : `web.videoBlock.${type}`)}>
      <button
        type='button'
        className='video-control'
        aria-label={t(type === 'more' ? 'button.more' : `web.videoBlock.${type}`)}
        aria-expanded={control?.type === type}
        onMouseEnter={type === 'volume' ? (event) => setControl({ type, anchor: event.currentTarget }) : undefined}
        onFocus={type === 'volume' ? (event) => setControl({ type, anchor: event.currentTarget }) : undefined}
        onKeyDown={(event) => {
          if (event.key === 'Escape') {
            event.stopPropagation();
            setControl(undefined);
          }
        }}
        onClick={(event) => setControl({ type, anchor: event.currentTarget })}
      >
        {type === 'more' ? <ImageIcon name='more' /> : <VideoIcon name={type} />}
      </button>
    </Tooltip>
  );
  const fullscreenButton = (
    <Tooltip title={t(full ? 'web.videoBlock.exitFullscreen' : 'web.videoBlock.fullscreen')}>
      <button
        className='video-control'
        type='button'
        aria-label={t(full ? 'web.videoBlock.exitFullscreen' : 'web.videoBlock.fullscreen')}
        onClick={toggleFullscreen}
      >
        <ImageIcon name='fullscreen' />
      </button>
    </Tooltip>
  );

  return (
    <div
      ref={root}
      data-testid='video-player'
      className='video-player video-selection-surface'
      data-fullscreen={full}
      data-resizing={!!resizing}
      data-ready={ready}
      data-playing={playing}
    >
      <div className='video-preview'>
        {!error &&
          resolved.url &&
          (direct ? (
            <video
              ref={video}
              key={attempt}
              src={resolved.url}
              playsInline
              preload='metadata'
              aria-label={name}
              onClick={play}
              onLoadedMetadata={readMetadata}
              onLoadedData={readMetadata}
              onDurationChange={readMetadata}
              onTimeUpdate={() => setTime(video.current?.currentTime || 0)}
              onPlay={() => setPlaying(true)}
              onPause={() => setPlaying(false)}
              onEnded={() => setPlaying(false)}
              onError={() => setFailed(true)}
            />
          ) : (
            <Suspense fallback={<CircularProgress size={24} />}>
              <ProviderPlayer
                key={attempt}
                url={resolved.url}
                width='100%'
                height='100%'
                controls
                onReady={(player: ReactPlayer) => {
                  setReady(true);
                  if (!titleCallback.current) return;
                  if (titleRequest.current) {
                    titleRequest.current.cancelled = true;
                    clearTimeout(titleRequest.current.timer);
                  }

                  const request: NonNullable<typeof titleRequest.current> = { cancelled: false };

                  titleRequest.current = request;
                  request.timer = setTimeout(() => {
                    request.cancelled = true;
                  }, 8_000);
                  // Read metadata from the already initialized provider SDK. A failed
                  // title lookup must never block playback or replace the saved URL.
                  void Promise.resolve()
                    .then(() => {
                      const provider = player.getInternalPlayer();

                      return provider?.getVideoData?.()?.title ?? provider?.getVideoTitle?.();
                    })
                    .then((title: unknown) => {
                      if (!request.cancelled && typeof title === 'string' && title.trim())
                        titleCallback.current?.(title.trim());
                    })
                    .catch(() => undefined)
                    .finally(() => clearTimeout(request.timer));
                }}
                onError={() => setFailed(true)}
              />
            </Suspense>
          ))}
        {!error && !ready && (
          <div className='video-loading'>
            <CircularProgress size={24} />
          </div>
        )}
        {error && (
          <div className='video-error' role='alert'>
            <img src={errorIllustration} width={64} height={64} alt='' />
            <p>{t('web.videoBlock.previewFailed')}</p>
            <Button
              size='sm'
              onClick={() => {
                setFailed(false);
                setReady(false);
                setPlaying(false);
                setAttempt((value) => value + 1);
              }}
            >
              {t('web.fileBlock.retry')}
            </Button>
          </div>
        )}
      </div>
      {!full && toolbar}
      {direct && ready && !error && (
        <>
          {!playing && (
            <button type='button' className='video-center-play' aria-label={t('web.videoBlock.play')} onClick={play}>
              <VideoIcon name='play' />
            </button>
          )}
          <span className='video-duration'>{videoTime(duration)}</span>
          <div className='video-playback'>
            <button
              className='video-play-button'
              type='button'
              aria-label={t(playing ? 'web.videoBlock.pause' : 'web.videoBlock.play')}
              onClick={play}
            >
              {playing ? <span className='video-pause-icon' aria-hidden='true' /> : <VideoIcon name='play' />}
            </button>
            <div className='video-playback-bar'>
              <span className='video-time'>
                {videoTime(time)} / {videoTime(duration)}
              </span>
              <div
                className='video-seek'
                onPointerLeave={() => setPreview(undefined)}
                onPointerMove={(event) => {
                  const rect = event.currentTarget.getBoundingClientRect();

                  setPreview(Math.max(0, Math.min(duration, ((event.clientX - rect.left) / rect.width) * duration)));
                }}
              >
                {preview !== undefined && <VideoSeekPreview source={resolved.url} time={preview} duration={duration} />}
                <Slider
                  min={0}
                  max={duration || 1}
                  step={0.1}
                  value={Math.min(time, duration)}
                  aria-label={t('web.videoBlock.seek')}
                  disabled={!duration}
                  onChange={(_, value) => {
                    if (video.current) video.current.currentTime = value as number;
                    setTime(value as number);
                  }}
                />
              </div>
              <div className='video-wide-controls'>
                {controlButton('volume')}
                {fullscreenButton}
                {controlButton('speed')}
              </div>
              <div className='video-compact-controls'>{controlButton('more')}</div>
            </div>
          </div>
        </>
      )}
      {full && (!direct || error) && <div className='video-fullscreen-exit'>{fullscreenButton}</div>}
      {!full && children}
      <Popper
        open={control?.type === 'volume'}
        anchorEl={control?.anchor}
        placement='top'
        disablePortal
        modifiers={[
          { name: 'offset', options: { offset: [0, 4] } },
          { name: 'flip', options: { padding: 16 } },
        ]}
        sx={{ zIndex: 10 }}
      >
        <div
          ref={volumePanel}
          className='video-volume-panel'
          onKeyDown={(event) => {
            if (event.key === 'Escape') {
              event.stopPropagation();
              setControl(undefined);
            }
          }}
        >
          <Slider
            orientation='vertical'
            min={0}
            max={1}
            step={0.01}
            value={volume}
            aria-label={t('web.videoBlock.volume')}
            onChange={(_, value) => setVolume(value as number)}
          />
        </div>
      </Popper>
      <Popover
        open={!!control && control.type !== 'volume'}
        anchorEl={control?.anchor}
        onClose={() => setControl(undefined)}
        container={full ? root.current : undefined}
        anchorOrigin={{ vertical: 'top', horizontal: 'center' }}
        transformOrigin={{ vertical: 'bottom', horizontal: 'center' }}
        PaperProps={pdfMenuPaper}
      >
        <div
          role={control?.type === 'speed' ? 'menu' : undefined}
          aria-label={control?.type === 'speed' ? t('web.videoBlock.speed') : undefined}
          className='video-player-menu'
        >
          {control?.type === 'speed' &&
            speeds.map((value) => (
              <PDFMenuRow
                key={value}
                role='menuitemradio'
                aria-checked={speed === value}
                onClick={() => {
                  setSpeed(value);
                  setControl(undefined);
                }}
              >
                <span className='flex justify-between'>
                  {value === 1 ? t('web.videoBlock.defaultSpeed') : `${value}x`}
                  {speed === value && <CheckIcon className='h-5 w-5 text-text-action' />}
                </span>
              </PDFMenuRow>
            ))}
          {control?.type === 'more' && (
            <>
              <PDFMenuRow
                icon={<VideoIcon name='volume' />}
                submenu
                onClick={() => setControl({ ...control, type: 'volume' })}
              >
                {t('web.videoBlock.volume')}
              </PDFMenuRow>
              <PDFMenuRow icon={<ImageIcon name='fullscreen' />} onClick={toggleFullscreen}>
                {t('web.videoBlock.fullscreen')}
              </PDFMenuRow>
              <PDFMenuRow
                icon={<VideoIcon name='speed' />}
                submenu
                onClick={() => setControl({ ...control, type: 'speed' })}
              >
                {t('web.videoBlock.speed')}
              </PDFMenuRow>
            </>
          )}
        </div>
      </Popover>
    </div>
  );
});
VideoPlayer.displayName = 'VideoPlayer';

function VideoSeekPreview({ source, time, duration }: { source: string; time: number; duration: number }) {
  const preview = useRef<HTMLVideoElement>(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    const element = preview.current;

    if (element && element.getAttribute('src') !== source) element.src = source;
    return () => {
      element?.pause();
      element?.removeAttribute('src');
      element?.load();
    };
  }, [source]);
  useEffect(() => {
    const timeout = setTimeout(() => {
      if (preview.current?.readyState) preview.current.currentTime = time;
    }, 80);

    return () => clearTimeout(timeout);
  }, [time]);
  return (
    <div className='video-seek-preview' style={{ left: `${duration ? (time / duration) * 100 : 0}%` }}>
      <video
        ref={preview}
        muted
        playsInline
        src={source}
        preload='metadata'
        aria-hidden='true'
        style={{ visibility: ready ? 'visible' : 'hidden' }}
        onLoadedMetadata={() => {
          if (preview.current) preview.current.currentTime = time;
        }}
        onSeeked={() => setReady(true)}
      />
      <span>{videoTime(time)}</span>
    </div>
  );
}
