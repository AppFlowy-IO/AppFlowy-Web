import { BlockType, LinkPreviewType } from '@/application/types';

import { inlineLinkBlock } from '../inline-link-block';

it.each([
  ['https://example.com/movie.AVI?token=1', BlockType.VideoBlock],
  ['https://vimeo.com/76979871', BlockType.VideoBlock],
  ['https://example.com/live.m3u8', BlockType.VideoBlock],
  ['https://example.com/live.mpd', BlockType.VideoBlock],
  ['https://example.com/page?file=movie.mp4', BlockType.LinkPreview],
  ['https://example.com/docs/youtu.be/dQw4w9WgXcQ', BlockType.LinkPreview],
  ['https://notyoutube.com/watch?v=dQw4w9WgXcQ', BlockType.LinkPreview],
  ['https://www.youtube.com/results?search_query=https://youtu.be/dQw4w9WgXcQ', BlockType.LinkPreview],
  ['https://www.youtube.com/redirect?q=https://youtu.be/dQw4w9WgXcQ', BlockType.LinkPreview],
  ['https://www.youtube.com/watch?feature=shared&v=dQw4w9WgXcQ', BlockType.VideoBlock],
  ['https://vimeo.com/about', BlockType.LinkPreview],
  ['https://player.vimeo.com/video/76979871?h=abcdef', BlockType.VideoBlock],
  ['https://vimeo.com/76979871/abcdef', BlockType.VideoBlock],
  ['https://user:pass@example.com/movie.mp4', BlockType.LinkPreview],
  ['https://example.com/song.mp3?download=1', BlockType.AudioBlock],
  ['https://www.youtube.com/watch?v=ARic_UXOYDQ', BlockType.VideoBlock],
  ['https://example.com/Photo.PNG?v=2', BlockType.ImageBlock],
  ['https://example.com/Report.PDF#page=3', BlockType.PDFBlock],
  ['https://drive.google.com/file/d/1aBcDeFgHiJkLmNoPqRsTuVwXyZ/view', BlockType.GoogleDriveBlock],
  ['https://example.com/article?file=report.pdf', BlockType.LinkPreview],
])('specializes only the Embed choice for %s', (url, type) => {
  expect(inlineLinkBlock(url, 'embed')).toMatchObject({ ty: type, data: { url } });
  expect(inlineLinkBlock(url, 'bookmark')).toEqual({
    ty: BlockType.LinkPreview,
    data: { url, preview_type: LinkPreviewType.Bookmark },
  });
});
