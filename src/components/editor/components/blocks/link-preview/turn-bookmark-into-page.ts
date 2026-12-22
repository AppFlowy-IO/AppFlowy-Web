import { YjsEditor } from '@/application/slate-yjs';
import { BlockType } from '@/application/types';
import { LinkPreviewNode } from '@/components/editor/editor.type';
import { EditorContextState } from '@/components/editor/EditorContext';
import { buildFallbackLinkPreviewData } from '@/utils/link-preview';

import { turnBlockIntoPage } from '../turn-block-into-page';

export { canContainChildPage as canContainBookmarkPage } from '../turn-block-into-page';

export function turnBookmarkIntoPage(editor: YjsEditor, context: EditorContextState, blockId: string) {
  return turnBlockIntoPage<LinkPreviewNode>(editor, context, blockId, BlockType.LinkPreview, ({ data }) => ({
    name: data.link_name || buildFallbackLinkPreviewData(data.url || '').title || 'Web Bookmark',
    data: { ...data, url: data.url || '' },
  }));
}
