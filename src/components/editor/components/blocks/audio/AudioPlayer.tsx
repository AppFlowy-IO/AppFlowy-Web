import { CircularProgress, Popper, Slider, Tooltip } from '@mui/material';
import { ReactNode, RefObject, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import pauseIcon from '@/assets/icons/audio-block/pause.svg';
import playIcon from '@/assets/icons/audio-block/play.svg';
import { ReactComponent as CheckIcon } from '@/assets/icons/check.svg';
import { useLatest } from '@/components/_shared/hooks/useLatest';
import { Popover } from '@/components/_shared/popover';
import { Button } from '@/components/ui/button';

import { audioTime } from './audio-data';
import { AudioIcon } from './AudioIcons';
import { useAudioSource } from './useAudioSource';

const rates = [0.5, 0.75, 1, 1.25, 1.5, 2];
// Popper rebuilds its positioning instance whenever these props change identity.
const volumeModifiers = [
  { name: 'flip', options: { padding: 16 } },
  { name: 'preventOverflow', options: { padding: 16 } },
];
const volumeSx = { zIndex: 5 };

function startPlayback(player: HTMLAudioElement, fail: () => void) {
  // Seeking to the end updates currentTime before the browser sets ended.
  const atEnd = Number.isFinite(player.duration) && player.duration > 0 && player.currentTime >= player.duration;

  if (player.ended || atEnd) player.currentTime = 0;
  void player.play().catch((error: DOMException) => {
    // AbortError: a newer load replaced this one. NotAllowedError: after an
    // asynchronous download the browser may want another click; Play remains.
    if (error.name !== 'AbortError' && error.name !== 'NotAllowedError') fail();
  });
}

/**
 * The playback position changes several times a second. It lives here, with
 * the position of an active drag, so the rest of the player does not re-render
 * with it. A drag seeks once, on release; keys seek immediately.
 */
function AudioTimeline({
  audio,
  end,
  seekable,
  alert,
  children,
}: {
  audio: RefObject<HTMLAudioElement>;
  end: number;
  seekable: boolean;
  alert?: ReactNode;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  const [position, setPosition] = useState(0);
  const [dragging, setDragging] = useState<number>();
  const target = useRef<number>();
  const latestEnd = useLatest(end);

  useEffect(() => {
    const player = audio.current;

    if (!player) return;
    const sync = () => setPosition(player.currentTime || 0);
    const finish = () => setPosition(latestEnd.current);
    const reset = () => setPosition(0);

    player.addEventListener('timeupdate', sync);
    player.addEventListener('ended', finish);
    player.addEventListener('emptied', reset);
    return () => {
      player.removeEventListener('timeupdate', sync);
      player.removeEventListener('ended', finish);
      player.removeEventListener('emptied', reset);
    };
  }, [audio, latestEnd]);

  const shown = dragging ?? position;

  return (
    <>
      <div className='audio-time' aria-live='off'>
        {audioTime(shown)} / {audioTime(end)}
      </div>
      {alert ?? (
        <div className='audio-controls'>
          <Slider
            aria-label={t('web.audioBlock.seek')}
            min={0}
            max={end || 1}
            step={0.1}
            value={Math.min(shown, end)}
            disabled={!seekable}
            onChange={(_, value) => {
              target.current = value as number;
              setDragging(value as number);
            }}
            onChangeCommitted={() => {
              // MUI also commits a key press that changed nothing, with the
              // value of an earlier drag. Seek only to this gesture's value.
              const next = target.current;

              target.current = undefined;
              setDragging(undefined);
              if (next === undefined) return;
              setPosition(next);
              if (audio.current) audio.current.currentTime = next;
            }}
            className='audio-progress'
          />
          {children}
        </div>
      )}
    </>
  );
}

export function AudioPlayer({
  source,
  name,
  duration: savedDuration = 0,
  thumbnail,
  onDuration,
  toolbar,
}: {
  source: string;
  name: string;
  duration?: number;
  thumbnail?: string;
  onDuration: (duration: number) => void;
  toolbar: ReactNode;
}) {
  const { t } = useTranslation();
  const audio = useRef<HTMLAudioElement>(null);
  // Protected audio downloads on its first Play, then starts once it can.
  const playWhenReady = useRef(false);
  const [attempt, setAttempt] = useState(0);
  const [requested, setRequested] = useState(false);
  const { url, error: sourceError, loading } = useAudioSource(source, attempt, requested);
  const [failed, setFailed] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [waiting, setWaiting] = useState(false);
  const [duration, setDuration] = useState(0);
  const [volume, setVolume] = useState(1);
  const [muted, setMuted] = useState(false);
  const [rate, setRate] = useState(1);
  const [speedMenu, setSpeedMenu] = useState<HTMLElement | null>(null);
  const [volumeMenu, setVolumeMenu] = useState<HTMLElement | null>(null);
  const end = duration || (Number.isFinite(savedDuration) ? Math.max(0, savedDuration) : 0);
  const failedLoad = failed || sourceError;

  // Own the native resource for this source/attempt. Capture the element now:
  // React clears the ref before unmount cleanup, and removing an audio node
  // alone does not release its resource. Setup also restores it in StrictMode.
  useEffect(() => {
    const player = audio.current;

    if (!player || !url) return;
    player.src = url;
    if (playWhenReady.current) {
      playWhenReady.current = false;
      startPlayback(player, () => setFailed(true));
    }

    return () => {
      player.pause();
      player.removeAttribute('src');
      player.load();
    };
  }, [url, attempt]);

  const syncDuration = () => {
    const seconds = audio.current?.duration;

    if (seconds && Number.isFinite(seconds) && seconds > 0) {
      setDuration(seconds);
      onDuration(Math.floor(seconds));
    }
  };

  return (
    <div
      className='audio-player audio-selection-surface'
      data-testid='audio-player'
      onKeyDown={(event) => {
        if (event.key !== 'Escape') event.stopPropagation();
      }}
    >
      <audio
        ref={audio}
        preload='metadata'
        onLoadedMetadata={syncDuration}
        onDurationChange={syncDuration}
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onEnded={() => setPlaying(false)}
        onWaiting={() => setWaiting(true)}
        onCanPlay={() => setWaiting(false)}
        onPlaying={() => setWaiting(false)}
        onEmptied={() => {
          setDuration(0);
          setPlaying(false);
          setWaiting(false);
        }}
        onRateChange={() => setRate(audio.current?.playbackRate || 1)}
        onError={() => {
          setFailed(true);
          setPlaying(false);
          setWaiting(false);
        }}
      />
      <button
        type='button'
        className='audio-play'
        aria-label={t(playing ? 'web.audioBlock.pause' : 'web.audioBlock.play')}
        disabled={failedLoad || loading}
        onClick={() => {
          const player = audio.current;

          if (!player) return;
          if (!url) {
            playWhenReady.current = true;
            setRequested(true);
          } else if (!player.paused) player.pause();
          else startPlayback(player, () => setFailed(true));
        }}
      >
        {thumbnail && <img className='audio-cover' src={thumbnail} alt='' />}
        {waiting || loading ? (
          <CircularProgress size={24} />
        ) : (
          <img src={playing ? pauseIcon : playIcon} alt='' width={72} height={72} />
        )}
      </button>
      <div className='audio-info'>
        <div className='audio-title' title={name}>
          {name}
        </div>
        <AudioTimeline
          audio={audio}
          end={end}
          seekable={!!duration}
          alert={
            failedLoad ? (
              <div role='alert' className='flex items-center gap-2 text-xs text-text-error'>
                {t('web.audioBlock.loadFailed')}
                <Button
                  size='sm'
                  variant='ghost'
                  onClick={() => {
                    // Failure unmounts the controls and their anchor elements.
                    // A fresh attempt must not reopen a popover at a detached anchor.
                    setSpeedMenu(null);
                    setVolumeMenu(null);
                    setFailed(false);
                    setWaiting(false);
                    setAttempt((value) => value + 1);
                  }}
                >
                  {t('web.fileBlock.retry')}
                </Button>
              </div>
            ) : undefined
          }
        >
          <div
            className='audio-volume-control'
            onMouseEnter={(event) => setVolumeMenu(event.currentTarget)}
            onMouseLeave={(event) => {
              if (!event.currentTarget.contains(document.activeElement)) setVolumeMenu(null);
            }}
            onBlur={(event) => {
              if (!event.currentTarget.contains(event.relatedTarget)) setVolumeMenu(null);
            }}
          >
            <Tooltip title={t(muted ? 'web.audioBlock.unmute' : 'web.audioBlock.mute')}>
              <Button
                variant='ghost'
                size='icon'
                className='audio-control'
                aria-label={t(muted ? 'web.audioBlock.unmute' : 'web.audioBlock.mute')}
                onFocus={(event) => setVolumeMenu(event.currentTarget.parentElement)}
                onClick={() => {
                  if (audio.current) audio.current.muted = !muted;
                  setMuted((value) => !value);
                }}
              >
                <AudioIcon name='volume' />
                {muted && <span className='audio-muted' aria-hidden='true' />}
              </Button>
            </Tooltip>
            <Popper
              open={!!volumeMenu}
              anchorEl={volumeMenu}
              placement='top'
              disablePortal
              modifiers={volumeModifiers}
              sx={volumeSx}
            >
              <div
                className='audio-volume-panel'
                onKeyDown={(event) => {
                  if (event.key === 'Escape') setVolumeMenu(null);
                }}
              >
                <Slider
                  orientation='vertical'
                  aria-label={t('web.audioBlock.volume')}
                  min={0}
                  max={100}
                  value={muted ? 0 : volume * 100}
                  onChange={(_, value) => {
                    const next = (value as number) / 100;

                    setVolume(next);
                    setMuted(false);
                    if (audio.current) {
                      audio.current.volume = next;
                      audio.current.muted = false;
                    }
                  }}
                />
              </div>
            </Popper>
          </div>
          <Tooltip title={t('web.audioBlock.speed')}>
            <Button
              variant='ghost'
              size='icon'
              className='audio-control'
              aria-label={t('web.audioBlock.speed')}
              onClick={(event) => setSpeedMenu(event.currentTarget)}
            >
              <AudioIcon name='speed' />
            </Button>
          </Tooltip>
          <Popover
            open={!!speedMenu}
            anchorEl={speedMenu}
            onClose={() => setSpeedMenu(null)}
            anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }}
            transformOrigin={{ vertical: 'top', horizontal: 'right' }}
            PaperProps={{ className: '!rounded-xl !bg-surface-layer-04 border border-border-primary' }}
          >
            <div role='menu' className='w-40 p-2' aria-label={t('web.audioBlock.speed')}>
              {rates.map((value) => (
                <Button
                  key={value}
                  variant='ghost'
                  role='menuitemradio'
                  aria-checked={rate === value}
                  className='h-8 w-full justify-between px-2 font-normal'
                  onClick={() => {
                    if (audio.current) {
                      // load() resets playbackRate to defaultPlaybackRate.
                      audio.current.defaultPlaybackRate = value;
                      audio.current.playbackRate = value;
                    }

                    setRate(value);
                    setSpeedMenu(null);
                  }}
                >
                  {value === 1 ? t('web.audioBlock.defaultSpeed') : `${value}x`}
                  {value === rate && <CheckIcon className='h-5 w-5 text-text-action' />}
                </Button>
              ))}
            </div>
          </Popover>
        </AudioTimeline>
      </div>
      {toolbar}
    </div>
  );
}

export default AudioPlayer;
