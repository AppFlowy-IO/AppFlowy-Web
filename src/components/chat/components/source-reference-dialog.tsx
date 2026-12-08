import { useTranslation } from 'react-i18next';

import { ChatSourceReference } from '@/components/chat/types';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';

export type SourceChoice = 'add' | 'keep' | 'cancel';

export function SourceReferenceDialog({ references, suggested, onChoose }: {
  references: ChatSourceReference[];
  suggested: boolean;
  onChoose: (choice: SourceChoice) => void;
}) {
  const { t } = useTranslation();

  return (
    <Dialog open onOpenChange={(open) => { if (!open) onChoose('cancel'); }}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t(suggested ? 'chat.sourceReferences.suggestedTitle' : 'chat.sourceReferences.title')}</DialogTitle>
          <DialogDescription>{t(suggested ? 'chat.sourceReferences.suggestedDescription' : 'chat.sourceReferences.description')}</DialogDescription>
        </DialogHeader>
        <ul className='max-h-48 list-disc space-y-1 overflow-y-auto pl-5 text-sm text-text-primary'>
          {references.map(({ view_id, title }) => <li key={view_id} className='break-words'>{title}</li>)}
        </ul>
        <DialogFooter>
          <Button variant='outline' onClick={() => onChoose('keep')}>{t('chat.sourceReferences.keep')}</Button>
          <Button onClick={() => onChoose('add')}>{t('chat.sourceReferences.add')}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
