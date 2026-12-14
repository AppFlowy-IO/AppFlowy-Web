import { act, fireEvent, render, screen } from '@testing-library/react';
import type { ReactEditor } from 'slate-react';

import { openLinkPreviewAtCaret, useLinkPreviewPopover } from '../useLinkPreviewPopover';

// The repository's lodash mock runs a debounced function at once. The pauses are what is tested here.
jest.unmock('lodash-es');

let mockLinkNode: HTMLElement | null = null;

jest.mock('slate-react', () => ({
  ReactEditor: {
    hasRange: () => true,
    toDOMNode: () => mockLinkNode,
  },
}));

/** A link with the card a document shows for it. */
function Link() {
  const preview = useLinkPreviewPopover(200, 200);

  return (
    <p data-testid='text'>
      <span
        ref={preview.triggerRef}
        role='link'
        tabIndex={0}
        aria-haspopup='dialog'
        onMouseEnter={() => {
          preview.hide.cancel();
          preview.show();
        }}
        onMouseLeave={() => {
          preview.show.cancel();
          preview.hide();
        }}
      >
        AppFlowy
      </span>
      {preview.open && (
        <span ref={preview.panelRef} role='dialog' tabIndex={-1}>
          <button onClick={() => preview.close(preview.trigger.current)}>Copy link</button>
        </span>
      )}
    </p>
  );
}

/** An editor whose caret stands in a run of text with these marks. */
function editorWithCaretIn(text: Record<string, unknown>) {
  const point = { path: [0, 0], offset: 1 };

  return { selection: { anchor: point, focus: point }, leaf: () => [text] } as unknown as ReactEditor;
}

const link = () => screen.getByRole('link', { name: 'AppFlowy' });

beforeEach(() => {
  jest.useFakeTimers();
  render(<Link />);
  mockLinkNode = screen.getByTestId('text');
});

afterEach(() => {
  jest.runOnlyPendingTimers();
  jest.useRealTimers();
});

it('opens the card of the link under the editing caret, with the focus on its first action', () => {
  let opened = false;

  act(() => {
    opened = openLinkPreviewAtCaret(editorWithCaretIn({ text: 'AppFlowy', href: 'https://appflowy.io' }));
  });

  expect(opened).toBe(true);
  expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Copy link' }));
});

it('opens the card of a link mention under the caret', () => {
  act(() => {
    openLinkPreviewAtCaret(editorWithCaretIn({ text: '@', mention: { url: 'https://appflowy.io' } }));
  });

  expect(screen.getByRole('dialog')).toBeTruthy();
});

it('opens nothing when the caret is in text that is no link', () => {
  let opened = true;

  act(() => {
    opened = openLinkPreviewAtCaret(editorWithCaretIn({ text: 'plain' }));
  });

  expect(opened).toBe(false);
  expect(screen.queryByRole('dialog')).toBeNull();
});

it('opens nothing for a link that is no longer on the page', () => {
  const editor = editorWithCaretIn({ text: 'AppFlowy', href: 'https://appflowy.io' });

  mockLinkNode = screen.getByTestId('text').cloneNode(true) as HTMLElement;

  expect(openLinkPreviewAtCaret(editor)).toBe(false);
});

it('returns the focus to the link when the card is closed for it', () => {
  link().focus();
  act(() => {
    openLinkPreviewAtCaret(editorWithCaretIn({ text: 'AppFlowy', href: 'https://appflowy.io' }));
  });

  fireEvent.click(screen.getByRole('button', { name: 'Copy link' }));

  expect(screen.queryByRole('dialog')).toBeNull();
  expect(document.activeElement).toBe(link());
});

it('still opens after the pause on hover, and closes after the pause on leaving', () => {
  fireEvent.mouseEnter(link());
  act(() => void jest.advanceTimersByTime(199));
  expect(screen.queryByRole('dialog')).toBeNull();
  act(() => void jest.advanceTimersByTime(1));
  expect(screen.getByRole('dialog')).toBeTruthy();

  fireEvent.mouseLeave(link());
  act(() => void jest.advanceTimersByTime(199));
  expect(screen.getByRole('dialog')).toBeTruthy();
  act(() => void jest.advanceTimersByTime(1));
  expect(screen.queryByRole('dialog')).toBeNull();
});
