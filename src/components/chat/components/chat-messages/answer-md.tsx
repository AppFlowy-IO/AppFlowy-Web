import { AppFlowyEditor, Editor, EditorProvider, useEditor } from '@appflowyinc/editor';
import { useEffect, useMemo } from 'react';
import { ErrorBoundary } from 'react-error-boundary';

import { Alert, AlertDescription } from '@/components/chat/components/ui/alert';
import { useEditorContext } from '@/components/chat/provider/editor-provider';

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
}

export function AnswerMd({ mdContent, id, sources = EMPTY_RESOLVED_SOURCES }: AnswerMdProps) {
  const renderedContent = useMemo(() => resolveCitationMarkdown(mdContent, sources), [mdContent, sources]);
  // The read-only editor keeps its first Slate text on label-only changes. Refresh its
  // instance when citation names arrive, while preserving it across streamed text chunks.
  const citationLabels = useMemo(() => JSON.stringify(sources
    .filter(({ metadata }) => metadata.citation_id)
    .map(({ metadata, label, viewName, databaseId }) => [metadata.citation_id, label, viewName, databaseId])), [sources]);

  return (
    <EditorProvider key={citationLabels}>
      <AnswerEditor renderedContent={renderedContent} id={id} />
    </EditorProvider>
  );
}

function AnswerEditor({ renderedContent, id }: { renderedContent: string; id?: number }) {
  const editor = useEditor();

  useEffect(() => {
    if (!renderedContent) return;

    try {
      editor.applyMarkdown(renderedContent);
    } catch (error) {
      console.error('Failed to apply markdown', error);
    }
  }, [editor, renderedContent]);

  return (
    <>
      {id !== undefined && <RegisterMessageEditor editor={editor} id={id} />}
      <ErrorBoundary
        fallback={
          <Alert variant={'destructive'}>
            <AlertDescription>Failed to render content</AlertDescription>
          </Alert>
        }
      >
        <Editor readOnly />
      </ErrorBoundary>
    </>
  );
}
