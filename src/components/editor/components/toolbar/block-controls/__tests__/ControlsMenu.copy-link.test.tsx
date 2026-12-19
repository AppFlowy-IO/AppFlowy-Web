import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ReactNode } from 'react';
import { createEditor, Element } from 'slate';

import { withYjs, YjsEditor } from '@/application/slate-yjs';
import { withTestingYDoc } from '@/application/slate-yjs/__tests__/withTestingYjsEditor';
import { slateContentInsertToYData } from '@/application/slate-yjs/utils/convert';
import { BlockType, CollabOrigin, YjsEditorKey } from '@/application/types';
import { EditorContextState } from '@/components/editor/EditorContext';
import { copyTextToClipboard } from '@/utils/copy';

import ControlsMenu from '../ControlsMenu';

let mockEditor: YjsEditor;
let mockSelectedBlockIds: string[];
const mockContext: EditorContextState = { workspaceId: 'workspace', viewId: 'document' };
const mockTranslate = (key: string, options?: { defaultValue?: string }) => options?.defaultValue ?? key;

jest.mock('react-i18next', () => ({
  ...jest.requireActual('react-i18next'),
  useTranslation: () => ({ t: mockTranslate }),
}));
jest.mock('@/i18n/config', () => ({ i18nInstance: { t: (key: string) => key } }));
jest.mock('slate-react', () => ({
  ...jest.requireActual('slate-react'),
  useSlateStatic: () => mockEditor,
  useSlateSelector: (selector: (editor: YjsEditor) => unknown) => selector(mockEditor),
}));
jest.mock('@/components/editor/EditorContext', () => ({
  useEditorContext: () => mockContext,
  useEditorLocalState: () => ({ selectedBlockIds: mockSelectedBlockIds }),
}));
jest.mock('@/components/_shared/popover', () => ({
  Popover: ({ children }: { children: ReactNode }) => <div>{children}</div>,
}));
jest.mock('@/components/_shared/notify', () => ({ notify: { error: jest.fn(), success: jest.fn() } }));
jest.mock('@/utils/copy', () => ({ copyTextToClipboard: jest.fn().mockResolvedValue(undefined) }));

// These structural blocks use the same menu as bookmarks. Exercise its real
// copy handler without depending on a hydrated database or meeting service.
it.each([
  BlockType.GridBlock,
  BlockType.BoardBlock,
  BlockType.CalendarBlock,
  BlockType.TimelineBlock,
  BlockType.DashboardBlock,
  BlockType.ListBlock,
  BlockType.ChartBlock,
  BlockType.DatabaseGalleryBlock,
  BlockType.FeedBlock,
  BlockType.GalleryBlock,
  BlockType.AIMeetingBlock,
])('%s copies the selected block in its document host', async (type) => {
  jest.clearAllMocks();
  window.history.replaceState({}, '', '/app/outer-workspace/outer-document?blockId=old');
  const doc = withTestingYDoc('document');

  slateContentInsertToYData('document', 0, [{
    type, data: {}, children: [{ type: YjsEditorKey.text, children: [{ text: '' }] }],
  }] as Element[], doc);
  mockEditor = withYjs(createEditor(), doc, { readOnly: false, localOrigin: CollabOrigin.Local });
  mockEditor.connect();
  mockSelectedBlockIds = [mockEditor.children[0].blockId!];
  const close = jest.fn();
  const menu = render(<ControlsMenu open anchorEl={null} onClose={close} />);

  try {
    expect(screen.getByTestId('controls-menu').classList.contains('block-controls-menu')).toBe(true);
    fireEvent.click(screen.getByTestId('copyLinkToBlock'));
    await waitFor(() => expect(copyTextToClipboard).toHaveBeenCalledWith(
      `${window.location.origin}/app/workspace/document?blockId=${mockSelectedBlockIds[0]}`
    ));
    expect(close).toHaveBeenCalledTimes(1);
  } finally {
    menu.unmount();
    mockEditor.disconnect();
    doc.destroy();
  }
});
