import { Maximize, Minimize } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { Action } from './ui';

import type { usePresentationFullscreen } from './usePresentationFullscreen';

export default function FullscreenControl({ fullscreen }: { fullscreen: ReturnType<typeof usePresentationFullscreen> }) {
  const { t } = useTranslation();
  const label = t(fullscreen.active ? 'presentation.fullscreen.exit' : 'presentation.fullscreen.enter');

  return (
    <div className='ps-fullscreen-control'>
      {fullscreen.error && (
        <span className='ps-fullscreen-error' role='alert'>
          {t(`presentation.fullscreen.${fullscreen.error}`)}
        </span>
      )}
      <Action
        aria-label={label}
        title={label}
        aria-pressed={fullscreen.active}
        disabled={fullscreen.pending}
        onClick={() => void fullscreen.toggle()}
      >
        {fullscreen.active ? <Minimize size={17} /> : <Maximize size={17} />}
      </Action>
    </div>
  );
}
