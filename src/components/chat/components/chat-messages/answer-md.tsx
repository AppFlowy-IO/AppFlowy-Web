import { AppFlowyEditor, Editor, EditorProvider, useEditor } from '@appflowyinc/editor';
import { useEffect, useLayoutEffect, useMemo, useReducer, useRef } from 'react';
import { ErrorBoundary } from 'react-error-boundary';

import { Alert, AlertDescription } from '@/components/chat/components/ui/alert';
import { useEditorContext } from '@/components/chat/provider/editor-provider';

import { AnswerChecklist } from './answer-checklist';
import { normalizeAnswerTables } from './answer-tables';
import { resolveCitationMarkdown } from './citation-markdown';

import type { ResolvedMessageSource } from './message-sources';

const EMPTY_RESOLVED_SOURCES: ResolvedMessageSource[] = [];

function RegisterMessageEditor({ editor, id }: { editor: AppFlowyEditor; id: number }) {
  const { setEditor: setMessageEditor } = useEditorContext();

  useEffect(() => {
    setMessageEditor(id, editor);
  }, [editor, id, setMessageEditor]);

  return null;
}

interface AnswerMdProps {
  mdContent: string;
  id?: number;
  sources?: ResolvedMessageSource[];
  /** The checkboxes of a finished answer can be ticked. */
  finished?: boolean;
}

export function AnswerMd(props: AnswerMdProps) {
  return (
    <EditorProvider>
      <AnswerEditor {...props} />
    </EditorProvider>
  );
}

function AnswerEditor({ mdContent, id, sources = EMPTY_RESOLVED_SOURCES, finished = false }: AnswerMdProps) {
  const editor = useEditor();
  const answer = useRef<HTMLDivElement>(null);
  const [drawing, redraw] = useReducer((count: number) => count + 1, 0);
  const renderedContent = useMemo(
    () => resolveCitationMarkdown(normalizeAnswerTables(mdContent), sources),
    [mdContent, sources]
  );

  // Applying Markdown replaces the editor's text without redrawing it. Redraw before the browser
  // paints, so new text and citation names appear in place instead of on some later render.
  useLayoutEffect(() => {
    if (!renderedContent) return;

    try {
      editor.applyMarkdown(renderedContent);
      redraw();
    } catch (error) {
      console.error('Failed to apply markdown', error);
    }
  }, [editor, renderedContent]);

  return (
    <>
      {id !== undefined && <RegisterMessageEditor editor={editor} id={id} />}
      <div ref={answer} className='w-full min-w-0 self-start [&_col]:!w-auto [&_td]:!w-auto [&_td]:!min-w-28'>
        <ErrorBoundary
          fallback={
            <Alert variant={'destructive'}>
              <AlertDescription>Failed to render content</AlertDescription>
            </Alert>
          }
        >
          <Editor readOnly />
        </ErrorBoundary>
        {finished && <AnswerChecklist key={mdContent} answer={answer} drawing={drawing} sources={sources} />}
      </div>
    </>
  );
}
