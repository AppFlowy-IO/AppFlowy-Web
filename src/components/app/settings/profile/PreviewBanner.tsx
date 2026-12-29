import { type Banner, getAssetBannerSrc } from './banner';
import { useAuthenticatedImage } from './useAuthenticatedImage';

export function PreviewBanner({ banner }: { banner: Banner }) {
  const networkSrc = useAuthenticatedImage(banner.kind === 'network' ? banner.url : undefined);

  if (banner.kind === 'color') {
    return <div className='h-20 w-full rounded-300' style={{ backgroundColor: banner.color }} />;
  }

  return (
    <img
      src={banner.kind === 'asset' ? getAssetBannerSrc(banner.path) : networkSrc}
      alt=''
      draggable={false}
      className='h-20 w-full rounded-300 object-cover'
    />
  );
}
