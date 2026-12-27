import { useTranslation } from 'react-i18next';

import type { GenerationStage, ReuseStage } from './types';

/** Use the same status text in the setup footer and while regenerating a saved deck. */
export default function SlideProgressMessage({
  stage,
}: {
  stage?: GenerationStage | ReuseStage | 'preparing' | 'analyzing';
}) {
  const { t } = useTranslation();

  const messages = {
    checking: 'checkingSavedDeck',
    preparing: 'preparingSources',
    analyzing: 'analyzing',
    opening: 'openingDeck',
    succeeded: 'openingDeck',
    queued: 'queuedDeck',
    running: 'writingSlides',
    writing: 'writingSlides',
    retrying: 'retryingSlides',
    resuming: 'resumingSlides',
    correcting: 'correctingSlides',
    reviewing: 'reviewingSlides',
    comparing: 'comparingSlides',
    validating: 'savingDeck',
    submitting: 'preparing',
    failed: 'preparing',
    canceled: 'preparing',
  } as const;

  return <>{t(`presentation.${messages[stage ?? 'submitting']}`)}</>;
}
