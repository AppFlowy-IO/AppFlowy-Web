import { useCallback, useRef } from 'react';
import { useTranslation } from 'react-i18next';

import { downloadPage } from '@/utils/url';

import { anchoredViewPromptPolicy } from './anchored-view-policy';
import { useFeaturePrompt } from './FeaturePromptProvider';

export function useAnchoredViewPrompt(policy = anchoredViewPromptPolicy) {
  const request = useFeaturePrompt();
  const { t } = useTranslation();
  const translate = useRef(t);

  translate.current = t;

  return useCallback((anchor?: Element | null) => {
    const t = translate.current;
    const { id, minimumDesktopVersion: version, presentation, maxShows } = policy;

    return request({
      id,
      revision: version ?? '1',
      presentation,
      maxShows,
      title: t('featurePrompts.anchoredViews.title'),
      rememberLabel: version ? t('featurePrompts.anchoredViews.alreadyUpdated', { version }) : undefined,
      description: (
        <>
          {version ? t('featurePrompts.anchoredViews.version', { version }) : t('featurePrompts.anchoredViews.latest')}{' '}
          <a className='text-text-action underline' href={downloadPage} target='_blank' rel='noopener noreferrer'>
            {t('publish.downloadApp')}
          </a>
        </>
      ),
    }, anchor);
  }, [policy, request]);
}
