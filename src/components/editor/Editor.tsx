import { memo, useCallback, useState } from 'react';

import type { FirstBodyOwner } from '@/application/row-document/first-body-owner';
import { YjsEditor } from '@/application/slate-yjs';
import { YDoc } from '@/application/types';
import CollaborativeEditor from '@/components/editor/CollaborativeEditor';
import { defaultLayoutStyle, EditorContextProvider, EditorContextState } from '@/components/editor/EditorContext';
import { EditorPreviewContextProvider } from '@/components/editor/EditorPreviewContext';
import './editor.scss';

export interface EditorProps extends EditorContextState {
  doc: YDoc;
  firstBody?: FirstBodyOwner;
  /** Isolate preview DOM identities and prevent nested Feed document previews. */
  preview?: boolean;
  /** Opt in only a saved document or registered row host, never an editor preview. */
  pageChatTitle?: string;
  /** Enable floating navigation only for full document hosts. */
  dockableOutline?: boolean;
  onEditorConnected?: (editor: YjsEditor) => void;
  onSelectionChange?: (editor: YjsEditor) => void;
}

export const Editor = memo(
  ({
    doc,
    firstBody,
    preview = false,
    dockableOutline = false,
    pageChatTitle,
    onEditorConnected,
    onSelectionChange,
    layoutStyle = defaultLayoutStyle,
    ...props
  }: EditorProps) => {
    const [codeGrammars, setCodeGrammars] = useState<Record<string, string>>({});

    const handleAddCodeGrammars = useCallback((blockId: string, grammar: string) => {
      setCodeGrammars((prev) => (prev[blockId] === grammar ? prev : { ...prev, [blockId]: grammar }));
    }, []);

    return (
      <EditorPreviewContextProvider enabled={preview}>
        <EditorContextProvider
          {...props}
          codeGrammars={codeGrammars}
          addCodeGrammars={handleAddCodeGrammars}
          layoutStyle={layoutStyle}
        >
          <CollaborativeEditor
            doc={doc}
            firstBody={firstBody}
            pageChatTitle={preview ? undefined : pageChatTitle}
            dockableOutline={dockableOutline && !preview}
            onEditorConnected={onEditorConnected}
            onSelectionChange={onSelectionChange}
          />
        </EditorContextProvider>
      </EditorPreviewContextProvider>
    );
  }
);

export default Editor;
