import { isTokenSessionCurrent, TokenSessionWitness } from '@/application/session/token';
import { useChatContext } from '@/components/chat/chat/context';
import { PrivateEvidenceAnswer } from '@/components/chat/request/private-evidence';
import { Button } from '@/components/ui/button';

export function PrivateAnswer({ answer, session, onNavigate }: {
  answer: PrivateEvidenceAnswer;
  session: TokenSessionWitness;
  onNavigate?: () => void;
}) {
  const { onOpenView } = useChatContext();

  return (
    <section aria-live='polite' className='flex min-w-0 flex-col gap-2'>
      <p className='whitespace-pre-wrap break-words'>{answer.text}</p>
      {answer.sources.map((source) => (
        <Button
          key={source.citation_id}
          type='button'
          variant='ghost'
          className='justify-start'
          onClick={() => {
            if (!isTokenSessionCurrent(session)) return;
            onNavigate?.();
            onOpenView?.(source.view_id, source.database_row_id || source.block_id || undefined);
          }}
        >
          [{source.citation_id}] {source.source_kind.replaceAll('_', ' ')}
        </Button>
      ))}
    </section>
  );
}
