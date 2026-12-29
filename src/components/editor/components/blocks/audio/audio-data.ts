import { AudioBlockData, AudioUrlType } from '@/application/types';

export const AUDIO_EXTENSIONS = '.mp3,.mpga,.wav,.ogg,.flac,.aac,.wma,.alac,.aiff,.m4a';

export function parseAudioLink(value: string) {
  try {
    const url = new URL(value.trim());

    if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) return;
    const name = decodeURIComponent(url.pathname.split('/').filter(Boolean).pop() || url.hostname);

    return { url: url.href, name, isAudio: /\.(mp3|mpga|wav|ogg|flac|aac|wma|alac|aiff|m4a)$/i.test(url.pathname) };
  } catch {
    return;
  }
}

export function audioName(data: AudioBlockData) {
  return data.name?.trim() || parseAudioLink(data.url || '')?.name || 'Audio';
}

export function audioTime(seconds: number) {
  const value = Number.isFinite(seconds) ? Math.max(0, Math.floor(seconds)) : 0;

  return `${Math.floor(value / 60)
    .toString()
    .padStart(2, '0')}:${(value % 60).toString().padStart(2, '0')}`;
}

export function isSupportedAudio(data: AudioBlockData) {
  return !data.url_type || Object.values(AudioUrlType).includes(data.url_type as AudioUrlType);
}
