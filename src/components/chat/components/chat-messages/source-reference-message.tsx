import { useTranslation } from 'react-i18next';

import type { PendingSourceChoice } from '@/components/chat/hooks/use-source-reference-confirmation';

import { InteractiveMessage } from './interactive-message';

export function SourceReferenceMessage({
  workspaceId, references, suggested, busy, fallbackText, onChoose, onEdit,
}: PendingSourceChoice & { onEdit?: () => void }) {
  const { t } = useTranslation();
  const canSelect = fallbackText === undefined;
  const title = suggested ? 'chat.sourceReferences.suggestedTitle' : 'chat.sourceReferences.title';

  return (
    <InteractiveMessage<'add' | 'keep' | 'edit'>
      testId='chat-source-reference-message'
      focusOnMount
      disabled={busy}
      title={canSelect ? t(title) : fallbackText || t('chat.sourceReferences.textOnly')}
      description={canSelect ? t('chat.sourceReferences.description') : undefined}
      pages={canSelect ? references.map(({ view_id, title }) => ({ id: view_id, label: title, workspaceId })) : undefined}
      actions={[
        ...(canSelect ? [{ id: 'add' as const, label: t('chat.sourceReferences.add'), requiresSelection: true }] : []),
        { id: 'keep', label: t('chat.sourceReferences.keep'), variant: 'outline' },
        { id: 'edit', label: t('chat.sourceReferences.edit'), variant: 'ghost' },
      ]}
      onAction={(action, selected) => {
        if (action === 'edit') {
          onEdit?.();
          onChoose('cancel');
        } else {
          onChoose(action === 'add' ? { add: selected } : 'keep');
        }
      }}
    />
  );
}
