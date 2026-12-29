import { lazy, Suspense, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { WEB_LIVE_MEETINGS_ENABLED } from '@/application/integrations/meeting-start';
import { ReactComponent as MeetingIcon } from '@/assets/icons/ai_notes.svg';
import { useAIEnabled } from '@/components/app/app.hooks';
import { useMeetingEnabled } from '@/components/app/hooks/useMeetingEnabled';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { dropdownMenuItemVariants } from '@/components/ui/dropdown-menu';
import { Progress } from '@/components/ui/progress';
import { cn } from '@/lib/utils';

const MeetingsPanel = lazy(() => import('./MeetingsPanel'));

export function Meetings({ workspaceId, userId }: { workspaceId: string; userId: string }) {
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const { t } = useTranslation();
  const enabled = useMeetingEnabled();
  const ai = useAIEnabled();

  if (!WEB_LIVE_MEETINGS_ENABLED || !enabled || !ai) return null;
  return (
    <Dialog open={open} onOpenChange={(next) => !saving && setOpen(next)}>
      <DialogTrigger asChild>
        <Button
          variant='ghost'
          className={cn(
            dropdownMenuItemVariants(),
            'w-full justify-start focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-border-theme-thick'
          )}
        >
          <MeetingIcon aria-hidden='true' />
          {t('meetings.title')}
        </Button>
      </DialogTrigger>
      <DialogContent
        size='lg'
        className='flex min-w-0 flex-col gap-5'
        aria-describedby={undefined}
        aria-busy={saving}
        showCloseButton={!saving}
        closeLabel={t('button.close')}
      >
        <DialogTitle className='pr-10 text-text-primary'>{t('meetings.title')}</DialogTitle>
        {saving && <Progress variant='primary' />}
        <Suspense fallback={<Progress variant='primary' />}>
          <MeetingsPanel
            workspaceId={workspaceId}
            userId={userId}
            onSavingChange={setSaving}
            onClose={() => setOpen(false)}
          />
        </Suspense>
      </DialogContent>
    </Dialog>
  );
}
