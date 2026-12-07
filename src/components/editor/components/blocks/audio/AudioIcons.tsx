import music from '@/assets/icons/audio-block/music.svg';
import speed from '@/assets/icons/audio-block/speed.svg';
import volume from '@/assets/icons/audio-block/volume.svg';

const icons = { music, speed, volume };

export function AudioIcon({ name }: { name: keyof typeof icons }) {
  return (
    <span
      aria-hidden='true'
      className={`audio-icon audio-icon-${name}`}
      style={{ maskImage: `url("${icons[name]}")`, WebkitMaskImage: `url("${icons[name]}")` }}
    />
  );
}
