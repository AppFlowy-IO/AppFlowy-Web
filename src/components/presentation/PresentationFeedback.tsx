import { ThumbsDown, ThumbsUp } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { Button } from '@/components/ui/button';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';

import { getDeckFeedback, saveDeckFeedback } from './server-client';

import type { DeckFeedback, VersionedId } from './server-contract';

const thumbs = [
  { value: 'up', name: 'good', Icon: ThumbsUp },
  { value: 'down', name: 'bad', Icon: ThumbsDown },
] as const;

/** The member's own vote on one version of a deck. With its own key, no version gets a late answer of another one. */
export default function PresentationFeedback({ workspaceId, id, version }: VersionedId & { workspaceId: string }) {
  const { t } = useTranslation();
  // Undefined until the stored vote is known, which could otherwise replace a new one.
  const [rating, setRating] = useState<DeckFeedback['rating']>();
  const [label, setLabel] = useState<'rate' | 'thanks' | 'failed'>('rate');
  const [saving, setSaving] = useState(false);
  const pressedByKey = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    const controller = new AbortController();

    getDeckFeedback(workspaceId, id, version, controller.signal)
      .then((stored) => setRating(stored.rating))
      .catch((error: { name?: string; status?: number }) => {
        // A server without votes answers 404. After any other failure the member can still vote.
        if (error.name !== 'AbortError' && error.status !== 404) setRating(null);
      });
    return () => controller.abort();
  }, [workspaceId, id, version]);

  useEffect(() => {
    // A disabled button loses the focus, and a keyboard user would have to come back from the top of the dialog.
    if (!saving && document.activeElement?.contains(pressedByKey.current)) pressedByKey.current?.focus();
  }, [saving]);

  async function vote(value: 'up' | 'down') {
    const next = rating === value ? null : value;

    setRating(next);
    setSaving(true);
    setLabel((current) => (current === 'failed' ? 'rate' : current));
    try {
      const stored = await saveDeckFeedback(workspaceId, id, { version, rating: next });

      setRating(stored.rating);
      setLabel(stored.rating ? 'thanks' : 'rate');
    } catch (error) {
      // Somebody else signed in meanwhile.
      if ((error as Error).name === 'AbortError') return;
      setRating(rating);
      setLabel('failed');
    }

    setSaving(false);
  }

  if (rating === undefined) return null;

  return (
    <div className='ps-feedback' role='group' aria-label={t('presentation.feedback.rate')}>
      <span role='status' className={label === 'failed' ? 'text-text-error' : undefined}>
        {t(`presentation.feedback.${label}`)}
      </span>
      {thumbs.map(({ value, name, Icon }) => (
        <Tooltip key={value}>
          <TooltipTrigger asChild>
            <Button
              variant='ghost'
              size='icon'
              disabled={saving}
              aria-label={t(`presentation.feedback.${name}`)}
              aria-pressed={rating === value}
              onClick={(event) => {
                pressedByKey.current = event.detail ? null : event.currentTarget;
                void vote(value);
              }}
            >
              <Icon size={16} fill={rating === value ? 'currentColor' : 'none'} />
            </Button>
          </TooltipTrigger>
          <TooltipContent sideOffset={6} className='ps-feedback-tooltip z-[1500]'>
            {t(`presentation.feedback.${name}`)}
          </TooltipContent>
        </Tooltip>
      ))}
    </div>
  );
}
