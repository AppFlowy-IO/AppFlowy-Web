import { notify } from '@/components/_shared/notify';
import { copyTextToClipboard } from '@/utils/copy';

import { blockLinkURL, copyBlockLink } from '../copy-block-link';
import { clearDocumentBlockHighlight, highlightDocumentBlock } from '../reveal-document-block';

jest.mock('@/utils/copy', () => ({ copyTextToClipboard: jest.fn() }));
jest.mock('@/components/_shared/notify', () => ({ notify: { success: jest.fn(), error: jest.fn() } }));
jest.mock('@/i18n/config', () => ({ i18nInstance: { t: (key: string) => key } }));

beforeEach(() => jest.clearAllMocks());

it('targets the host document and removes unrelated route selections', () => {
  expect(blockLinkURL('workspace', 'drawer', 'block', 'https://appflowy.com/app/workspace/behind?r=row&v=tab#old')).toBe(
    'https://appflowy.com/app/workspace/drawer?blockId=block'
  );
});

it('keeps published links public instead of leaking an internal workspace route', () => {
  expect(blockLinkURL('workspace', 'private-id', 'block', 'https://appflowy.com/namespace/published#old')).toBe(
    'https://appflowy.com/namespace/published?blockId=block'
  );
});

it('reports success only after the clipboard write finishes', async () => {
  let resolve!: () => void;

  (copyTextToClipboard as jest.Mock).mockReturnValueOnce(
    new Promise<void>((done) => {
      resolve = done;
    })
  );
  const pending = copyBlockLink('workspace', 'page', 'block');

  expect(notify.success).not.toHaveBeenCalled();
  resolve();
  await pending;
  expect(notify.success).toHaveBeenCalledWith('chat.success.copied');
  expect(notify.error).not.toHaveBeenCalled();
});

it('handles a rejected clipboard without an unhandled promise or success toast', async () => {
  (copyTextToClipboard as jest.Mock).mockRejectedValueOnce(new Error('Clipboard blocked'));
  await copyBlockLink('workspace', 'page', 'block');
  expect(notify.error).toHaveBeenCalledWith('shareAction.copyLinkToBlockFailed');
  expect(notify.success).not.toHaveBeenCalled();
});

it('repeated navigation renews a single highlight and cleanup cancels it', () => {
  jest.useFakeTimers();
  const element = document.createElement('div');

  highlightDocumentBlock(element);
  jest.advanceTimersByTime(4000);
  highlightDocumentBlock(element);
  jest.advanceTimersByTime(4000);
  expect(element.className).toBe('highlight-block');
  jest.advanceTimersByTime(1000);
  expect(element.className).toBe('');
  highlightDocumentBlock(element);
  clearDocumentBlockHighlight(element);
  expect(jest.getTimerCount()).toBe(0);
  expect(element.className).toBe('');
  jest.useRealTimers();
});
