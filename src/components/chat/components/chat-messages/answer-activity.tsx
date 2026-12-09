import { useTranslation } from 'react-i18next';

import LoadingDots from '@/components/chat/components/ui/loading-dots';

const readingPagesStep = 'Reading pages for your question';
const publicSteps = new Set([
  readingPagesStep, 'Search update queued', 'Search update pending',
  'Searching the web', 'Web search is temporarily unavailable', 'Web search found no results',
  'Verifying public quote', 'Searching workspace documents', 'Listing attached documents', 'Fetching web page',
]);

/** Older servers append a query or destination. Only display the public activity name. */
export function publicProgressText(step: string) {
  if (publicSteps.has(step)) return step;
  if (step.startsWith('Searching the web for ')) return 'Searching the web';
  if (step.startsWith('Searching workspace documents for ')) return 'Searching workspace documents';
  if (step.startsWith('Fetching http')) return 'Fetching web page';
}

export function AnswerActivity({ steps }: { steps: string[] }) {
  const { t } = useTranslation();
  const entries = (
    <ol className='flex flex-col gap-1'>
      {steps.map((step) => (
        <li key={step} className='flex items-baseline gap-2'>
          <span aria-hidden='true' className='h-1.5 w-1.5 shrink-0 self-center rounded-full bg-current opacity-50' />
          {step === readingPagesStep ? t('chat.readingPages', { defaultValue: step }) : step}
        </li>
      ))}
    </ol>
  );

  return (
    <div role='log' aria-label={t('chat.answerActivity')} aria-live='polite' aria-relevant='additions text' className='flex flex-col gap-1 pl-0.5 text-sm text-text-secondary'>
      {steps.length ? entries : <span>{t('chat.generating')}</span>}
      <LoadingDots />
    </div>
  );
}
