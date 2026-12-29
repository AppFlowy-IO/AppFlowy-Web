import bookmark from '@/assets/icons/paste-link/bookmark.svg';
import earth from '@/assets/icons/paste-link/earth.svg';
import embed from '@/assets/icons/paste-link/embed.svg';
import paragraph from '@/assets/icons/paste-link/paragraph.svg';

const icons = { url: earth, mention: paragraph, bookmark, embed };

export function LinkFormatIcon({ format }: { format: keyof typeof icons }) {
  const mask = `url("${icons[format]}")`;

  return <span aria-hidden className='h-5 w-5 shrink-0 bg-current' style={{ maskImage: mask, WebkitMaskImage: mask }} />;
}
