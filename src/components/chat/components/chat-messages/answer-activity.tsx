import { useTranslation } from 'react-i18next';

import LoadingDots from '@/components/chat/components/ui/loading-dots';

const readingPagesStep = 'Reading pages for your question';
/**
 * Changes that chat makes in the workspace. The server sends the first two while the model is
 * still writing what the change needs, which can take a minute for a long page.
 */
const editSteps = [
  'Writing page', 'Writing database', 'Creating page', 'Editing page', 'Moving to the trash',
  'Creating database', 'Editing database',
];
const publicSteps = new Set([
  readingPagesStep, 'Search update queued', 'Search update pending',
  'Searching the web', 'Web search is temporarily unavailable', 'Web search found no results',
  'Verifying public quote', 'Searching workspace documents', 'Listing attached documents', 'Fetching web page',
  ...editSteps,
]);

/** Older servers append a query or destination. Only display the public activity name. */
export function publicProgressText(step: string) {
  if (publicSteps.has(step)) return step;
  // Where no page was read, the server names the page after the activity: "Creating page: Plan".
  const edit = editSteps.find((name) => step.startsWith(`${name}: `));

  if (edit) return edit;
  if (step.startsWith('Searching the web for ')) return 'Searching the web';
  if (step.startsWith('Searching workspace documents for ')) return 'Searching workspace documents';
  if (step.startsWith('Fetching http')) return 'Fetching web page';
}

type AnswerActivityProps =
  | { steps: string[]; status?: never }
  | { status: string; steps?: never };

/** A single pending status can sit inside an existing conversation log. */
export function AnswerActivity({ steps, status }: AnswerActivityProps) {
  const { t } = useTranslation();
  const entries = (
    <ol className='flex flex-col gap-1'>
      {steps?.map((step) => (
        <li key={step} className='flex items-baseline gap-2'>
          <span aria-hidden='true' className='h-1.5 w-1.5 shrink-0 self-center rounded-full bg-current opacity-50' />
          {step === readingPagesStep ? t('chat.readingPages', { defaultValue: step }) : step}
        </li>
      ))}
    </ol>
  );

  return (
    <div
      role={steps ? 'log' : 'status'}
      aria-label={steps ? t('chat.answerActivity') : undefined}
      aria-live='polite'
      aria-relevant='additions text'
      className='flex flex-col gap-1 pl-0.5 text-sm text-text-secondary'
    >
      {steps?.length ? entries : <span>{status ?? t('chat.generating')}</span>}
      <LoadingDots aria-hidden />
    </div>
  );
}
