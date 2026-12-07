import play from '@/assets/icons/video-block/play.svg';
import speed from '@/assets/icons/video-block/speed.svg';
import transcript from '@/assets/icons/video-block/transcript.svg';
import translate from '@/assets/icons/video-block/translate.svg';
import video from '@/assets/icons/video-block/video.svg';
import volume from '@/assets/icons/video-block/volume.svg';

const icons = { play, video, speed, transcript, translate, volume };

export function VideoIcon({ name }: { name: keyof typeof icons }) {
  return (
    <span
      aria-hidden='true'
      className={`video-icon video-icon-${name}`}
      style={{ maskImage: `url("${icons[name]}")`, WebkitMaskImage: `url("${icons[name]}")` }}
    />
  );
}
