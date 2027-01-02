import { useContext, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { Descendant } from 'slate';
import { useSlateSelector } from 'slate-react';

import { getMeetingChatSuggestions, type SuggestionSource } from '@/application/services/js-services/http/meeting-chat-api';
import { captureTokenSession, isTokenSessionCurrent } from '@/application/session/token';
import type { YjsEditor } from '@/application/slate-yjs';
import { useLatest } from '@/components/_shared/hooks/useLatest';
import type { AIMeetingNode } from '@/components/editor/editor.type';
import { Button } from '@/components/ui/button';

import { chatStarters } from './chat-starters';
import { PageDatabaseTabs, resolvePageDatabase } from './PageDatabases';

interface Props {
  choose: (question: string) => void;
  title?: string;
  selection?: string[];
  source?: SuggestionSource;
  drafting?: boolean;
}

// Mount the subscription only while an empty chat can show starters. The
// editor's children keep their identity across cursor moves and chat typing.
export function PageStarters({ editor, ...props }: Props & { editor: YjsEditor }) {
  const content = useSlateSelector((current) => current === editor ? current.children : undefined);

  return content ? <ChatStarters {...props} content={content} /> : null;
}

type Content = Descendant[] | AIMeetingNode | undefined;
const noSuggestions: string[] = [];

// Read once per eligible source. Typing never starts a request, and an edit
// to the page discards old hints instead of fetching on every keystroke.
function useSuggestions(source: SuggestionSource | undefined, locale: string, content: Content, drafting: boolean) {
  const { workspaceId, sourceId, context } = source ?? {};
  const latest = useLatest({ content, drafting });
  const request = useMemo(() => workspaceId && sourceId && context
    ? { workspaceId, sourceId, context, locale } : undefined, [workspaceId, sourceId, context, locale]);
  const [result, setResult] = useState<{ request: typeof request; content: Content; questions: string[] }>();

  useEffect(() => {
    if (!request || latest.current.drafting) return;
    const snapshot = latest.current.content;
    const session = captureTokenSession();

    if (!session.userId) return;
    const controller = new AbortController();

    void getMeetingChatSuggestions(request, request.locale, controller.signal).then((questions) => {
      if (!controller.signal.aborted && latest.current.content === snapshot && !latest.current.drafting && isTokenSessionCurrent(session)) {
        setResult({ request, content: snapshot, questions });
      }
    }).catch(() => {
      // Older servers and offline pages still have local suggestions.
    });
    return () => controller.abort();
  }, [request, latest]);

  return result && result.request === request && result.content === content ? result.questions : noSuggestions;
}

export function ChatStarters({ content, choose, title, selection, source, drafting = false }: Props & { content?: Content }) {
  const { t, i18n } = useTranslation();
  const tabs = useContext(PageDatabaseTabs);
  const starters = useMemo(
    () => content ? chatStarters(Array.isArray(content) ? content : [content], title, selection) : [],
    [content, title, selection]
  );
  const generic = starters.some(({ key }) => key === 'summarizePage');
  const roomForHints = generic || (starters.length === 1 && starters[0].key === 'sectionKeyPoints');
  const remote = useSuggestions(
    !selection?.length && (source?.context === 'database' || roomForHints) ? source : undefined,
    i18n?.language || i18n?.resolvedLanguage || 'en', content, drafting
  );
  const pageWorkspace = source?.context === 'page' && !selection?.length ? source.workspaceId : undefined;
  const visible = useMemo(() => {
    // A heading can coincide with a visible database name. Don't offer a
    // question that the composer would route to another source.
    const inScope = (question: string) => !pageWorkspace || !resolvePageDatabase(question, tabs, pageWorkspace);
    const questions = starters.filter(({ key }) => key !== 'summarizePage')
      .map((starter) => t(`document.aiMeeting.chat.${starter.key}` as const, starter)).filter(inScope);
    const hints = remote.filter(inScope);

    if (hints.length) questions.push(...hints);
    else if (generic) questions.push(t('document.aiMeeting.chat.summarizePage'));
    return [...new Set(questions)].slice(0, 2);
  }, [generic, pageWorkspace, remote, starters, t, tabs]);

  if (!visible.length) return null;
  return (
    <div className='flex flex-wrap gap-2'>
      {visible.map((question) => (
        <Button
          key={question}
          type='button'
          size='sm'
          variant='outline'
          className='min-w-0 shrink whitespace-normal break-words text-left'
          onClick={() => choose(question)}
        >
          {question}
        </Button>
      ))}
    </div>
  );
}
