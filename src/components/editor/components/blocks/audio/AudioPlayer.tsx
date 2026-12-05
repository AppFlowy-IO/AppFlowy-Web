import { CircularProgress, Popper, Slider, Tooltip } from '@mui/material';
import { ReactNode, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import pauseIcon from '@/assets/icons/audio-block/pause.svg';
import playIcon from '@/assets/icons/audio-block/play.svg';
import { ReactComponent as CheckIcon } from '@/assets/icons/check.svg';
import { Popover } from '@/components/_shared/popover';
import { Button } from '@/components/ui/button';

import { audioTime } from './audio-data';
import { AudioIcon } from './AudioIcons';
import { useAudioSource } from './useAudioSource';

const rates = [0.5, 0.75, 1, 1.25, 1.5, 2];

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
  const [attempt, setAttempt] = useState(0);
  const { url, error: sourceError } = useAudioSource(source, attempt);
  const [failed, setFailed] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [waiting, setWaiting] = useState(false);
  const [position, setPosition] = useState(0);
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
        onTimeUpdate={() => setPosition(audio.current?.currentTime || 0)}
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onEnded={() => {
          setPlaying(false);
          setPosition(end);
        }}
        onWaiting={() => setWaiting(true)}
        onCanPlay={() => setWaiting(false)}
        onPlaying={() => setWaiting(false)}
        onEmptied={() => {
          setPosition(0);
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
        disabled={!url || failedLoad}
        onClick={() => {
          const player = audio.current;

          if (!player) return;
          if (!player.paused) player.pause();
          else {
            if (player.ended) player.currentTime = 0;
            void player.play().catch((error: DOMException) => {
              if (error.name !== 'AbortError') setFailed(true);
            });
          }
        }}
      >
        {thumbnail && <img className='audio-cover' src={thumbnail} alt='' />}
        {waiting || (!url && !failedLoad) ? (
          <CircularProgress size={24} />
        ) : (
          <img src={playing ? pauseIcon : playIcon} alt='' width={72} height={72} />
        )}
      </button>
      <div className='audio-info'>
        <div className='audio-title' title={name}>
          {name}
        </div>
        <div className='audio-time' aria-live='off'>
          {audioTime(position)} / {audioTime(end)}
        </div>
        {failedLoad ? (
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
        ) : (
          <div className='audio-controls'>
            <Slider
              aria-label={t('web.audioBlock.seek')}
              min={0}
              max={end || 1}
              step={0.1}
              value={Math.min(position, end)}
              disabled={!duration}
              onChange={(_, value) => {
                const next = value as number;

                setPosition(next);
                if (audio.current) audio.current.currentTime = next;
              }}
              className='audio-progress'
            />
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
                modifiers={[
                  { name: 'flip', options: { padding: 16 } },
                  { name: 'preventOverflow', options: { padding: 16 } },
                ]}
                sx={{ zIndex: 5 }}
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
          </div>
        )}
      </div>
      {toolbar}
    </div>
  );
}
