import { act, fireEvent, render, screen } from '@testing-library/react';

import { MENTION_CARD_HIDE_MS, MENTION_CARD_SHOW_MS, MentionPill } from '../MentionPill';

// The repository's lodash mock runs a debounced function at once. The pauses are what is tested here.
jest.unmock('lodash-es');

jest.mock('react-i18next', () => ({
  useTranslation: () => ({ t: jest.requireActual('./english').inEnglish }),
}));

/** jsdom has no pointer events. This one says what pressed, which is all the pill asks of it. */
class TestPointerEvent extends MouseEvent {
  readonly pointerType: string;

  constructor(type: string, init: PointerEventInit = {}) {
    super(type, init);
    this.pointerType = init.pointerType ?? 'mouse';
  }
}

const NAME = 'Page: Q3 Plan';
const onActivate = jest.fn();

/** A pill in a line of text, as a question shows it. `plain` has nothing to open: a click shows its card. */
function Line({ pending = false, plain = false }: { pending?: boolean; plain?: boolean }) {
  return (
    <p>
      Summarize{' '}
      {pending ? (
        <MentionPill kind='page' pending />
      ) : (
        <MentionPill
          kind='page'
          status='available'
          tone='mention'
          name={NAME}
          onActivate={plain ? undefined : onActivate}
          card={(close) => (
            <div>
              About the page
              <button onClick={close}>Open</button>
            </div>
          )}
        >
          Q3 Plan
        </MentionPill>
      )}{' '}
      please
      <button>elsewhere</button>
    </p>
  );
}

const pill = () => screen.getByTestId('chat-question-mention');
const card = () => screen.queryByRole('dialog', { name: NAME });
const wait = (ms: number) => act(() => void jest.advanceTimersByTime(ms));

/** Rests the pointer on the pill until its card is open. */
function hoverOpen() {
  fireEvent.mouseEnter(pill());
  wait(MENTION_CARD_SHOW_MS);
  expect(card()).not.toBeNull();
}

function tap(element: HTMLElement) {
  fireEvent.pointerDown(element, { pointerType: 'touch' });
  fireEvent.click(element);
}

beforeAll(() => {
  window.PointerEvent = TestPointerEvent as unknown as typeof PointerEvent;
});

beforeEach(() => {
  jest.clearAllMocks();
  jest.useFakeTimers();
});

afterEach(() => {
  jest.runOnlyPendingTimers();
  jest.useRealTimers();
});

describe('a pill', () => {
  it('is a button in the text that the keyboard reaches, named for what it shows', () => {
    render(<Line />);

    expect(screen.getByRole('button', { name: NAME })).toBe(pill());
    expect(pill().tabIndex).toBe(0);
    expect(pill().getAttribute('aria-haspopup')).toBe('dialog');
    expect(pill().getAttribute('aria-expanded')).toBe('false');
    expect(pill().dataset).toMatchObject({ mentionKind: 'page', status: 'available' });
    expect(pill().parentElement?.textContent).toContain('Summarize Q3 Plan please');
  });

  it('activates on a click, on Enter and on Space, and shows no card for it', () => {
    render(<Line />);

    fireEvent.click(pill());
    fireEvent.keyDown(pill(), { key: 'Enter' });
    fireEvent.keyDown(pill(), { key: ' ' });
    wait(MENTION_CARD_SHOW_MS);

    expect(onActivate).toHaveBeenCalledTimes(3);
    expect(card()).toBeNull();
  });

  it('closes the card it was showing when it is activated', () => {
    render(<Line />);
    hoverOpen();

    fireEvent.click(pill());

    expect(onActivate).toHaveBeenCalledTimes(1);
    expect(card()).toBeNull();
  });
});

describe('the card of a pill, under the pointer', () => {
  it('opens once the pointer has rested on the pill for 120 ms', () => {
    render(<Line />);

    fireEvent.mouseEnter(pill());
    wait(119);
    expect(card()).toBeNull();
    wait(1);

    expect(card()?.textContent).toContain('About the page');
    expect(pill().getAttribute('aria-expanded')).toBe('true');
    expect(onActivate).not.toHaveBeenCalled();
  });

  it('does not open for a pointer that only passes over', () => {
    render(<Line />);

    fireEvent.mouseEnter(pill());
    wait(119);
    fireEvent.mouseLeave(pill());
    wait(1000);

    expect(card()).toBeNull();
  });

  it('does not open for a pointer that drags over the pill', () => {
    render(<Line />);

    fireEvent.mouseEnter(pill(), { buttons: 1 });
    wait(1000);

    expect(card()).toBeNull();
  });

  it('closes 240 ms after the pointer has left the pill', () => {
    render(<Line />);
    hoverOpen();

    fireEvent.mouseLeave(pill());
    wait(239);
    expect(card()).not.toBeNull();
    wait(1);

    expect(card()).toBeNull();
    expect(pill().getAttribute('aria-expanded')).toBe('false');
  });

  it('opens again after it was closed', () => {
    render(<Line />);
    hoverOpen();
    fireEvent.mouseLeave(pill());
    wait(MENTION_CARD_HIDE_MS);
    expect(card()).toBeNull();

    hoverOpen();
    wait(5000);

    expect(card()).not.toBeNull();
  });

  it('stays open while the pointer is on the card, and closes 240 ms after it leaves the card', () => {
    render(<Line />);
    hoverOpen();

    fireEvent.mouseLeave(pill());
    wait(200);
    fireEvent.mouseEnter(card() as HTMLElement);
    wait(5000);
    expect(card()).not.toBeNull();

    fireEvent.mouseLeave(card() as HTMLElement);
    wait(239);
    expect(card()).not.toBeNull();
    wait(1);
    expect(card()).toBeNull();
  });

  it('takes no focus, and Escape closes it without moving the focus', () => {
    render(<Line />);
    const elsewhere = screen.getByRole('button', { name: 'elsewhere' });

    elsewhere.focus();
    hoverOpen();
    expect(document.activeElement).toBe(elsewhere);

    fireEvent.keyDown(elsewhere, { key: 'Escape' });

    expect(card()).toBeNull();
    expect(document.activeElement).toBe(elsewhere);
  });

  it('stays open when the focus moves, which is not the pointer', () => {
    render(<Line />);
    hoverOpen();
    wait(1);

    act(() => screen.getByRole('button', { name: 'elsewhere' }).focus());

    expect(card()).not.toBeNull();
  });

  it('stays open for a press on its pill, and closes for a press anywhere else', () => {
    render(<Line plain />);
    hoverOpen();
    // The card starts to listen for presses outside it a moment after it opens.
    wait(1);

    fireEvent.pointerDown(pill());
    expect(card()).not.toBeNull();

    fireEvent.pointerDown(screen.getByRole('button', { name: 'elsewhere' }));
    expect(card()).toBeNull();
  });
});

describe('the card of a pill, from the keyboard', () => {
  it.each<[string, { key: string; shiftKey?: boolean }]>([
    ['ArrowDown', { key: 'ArrowDown' }],
    ['Shift+F10', { key: 'F10', shiftKey: true }],
  ])('opens at once on %s and takes the focus', (_keys, key) => {
    render(<Line />);
    pill().focus();

    fireEvent.keyDown(pill(), key);

    expect(card()).not.toBeNull();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Open' }));
    expect(onActivate).not.toHaveBeenCalled();
  });

  it('does not open on F10 alone, or on a letter', () => {
    render(<Line />);
    pill().focus();

    fireEvent.keyDown(pill(), { key: 'F10' });
    fireEvent.keyDown(pill(), { key: 'a' });
    wait(1000);

    expect(card()).toBeNull();
  });

  it('closes on Escape and returns the focus to the pill', () => {
    render(<Line />);
    pill().focus();
    fireEvent.keyDown(pill(), { key: 'ArrowDown' });

    fireEvent.keyDown(screen.getByRole('button', { name: 'Open' }), { key: 'Escape' });

    expect(card()).toBeNull();
    expect(document.activeElement).toBe(pill());
  });

  it('stays open when the pointer leaves, until it is dismissed', () => {
    render(<Line />);
    pill().focus();
    fireEvent.mouseEnter(pill());
    fireEvent.keyDown(pill(), { key: 'ArrowDown' });

    fireEvent.mouseLeave(pill());
    wait(5000);

    expect(card()).not.toBeNull();
  });

  it('takes the focus when the pointer had opened it already', () => {
    render(<Line />);
    pill().focus();
    hoverOpen();

    fireEvent.keyDown(pill(), { key: 'ArrowDown' });

    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Open' }));
  });

  it('closes when the focus leaves it for another part of the page', () => {
    render(<Line />);
    pill().focus();
    fireEvent.keyDown(pill(), { key: 'ArrowDown' });
    wait(1);

    act(() => screen.getByRole('button', { name: 'elsewhere' }).focus());

    expect(card()).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'elsewhere' }));
  });

  it('gives the focus back to the pill when its content closes it', () => {
    render(<Line />);
    pill().focus();
    fireEvent.keyDown(pill(), { key: 'ArrowDown' });

    fireEvent.click(screen.getByRole('button', { name: 'Open' }));

    expect(card()).toBeNull();
    expect(document.activeElement).toBe(pill());
  });
});

describe('the cards of pills that stand side by side', () => {
  function Pair() {
    return (
      <p>
        {['Q3 Plan', 'Budget'].map((title) => (
          <MentionPill
            key={title}
            kind='page'
            status='available'
            tone='mention'
            name={`Page: ${title}`}
            card={(close) => <button onClick={close}>Open {title}</button>}
          >
            {title}
          </MentionPill>
        ))}
      </p>
    );
  }

  const pillOf = (title: string) => screen.getByRole('button', { name: `Page: ${title}` });
  const cardOf = (title: string) => screen.queryByRole('dialog', { name: `Page: ${title}` });

  it('are open one at a time: the card of the pill the pointer went to replaces the one it came from', () => {
    render(<Pair />);
    fireEvent.mouseEnter(pillOf('Q3 Plan'));
    wait(MENTION_CARD_SHOW_MS);

    // The first card would stay for 240 ms more. The second opens after 120.
    fireEvent.mouseLeave(pillOf('Q3 Plan'));
    fireEvent.mouseEnter(pillOf('Budget'));
    wait(MENTION_CARD_SHOW_MS);

    expect(cardOf('Budget')).not.toBeNull();
    expect(cardOf('Q3 Plan')).toBeNull();
    expect(screen.getAllByRole('dialog')).toHaveLength(1);
  });

  it('return the focus to the pill whose card another card replaced while the keyboard was in it', () => {
    render(<Pair />);
    pillOf('Q3 Plan').focus();
    fireEvent.keyDown(pillOf('Q3 Plan'), { key: 'ArrowDown' });
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Open Q3 Plan' }));

    fireEvent.mouseEnter(pillOf('Budget'));
    wait(MENTION_CARD_SHOW_MS);

    expect(cardOf('Q3 Plan')).toBeNull();
    expect(cardOf('Budget')).not.toBeNull();
    expect(document.activeElement).toBe(pillOf('Q3 Plan'));
  });

  it('can each be opened again after the other was shown', () => {
    render(<Pair />);
    fireEvent.click(pillOf('Q3 Plan'));
    fireEvent.click(pillOf('Budget'));
    expect(cardOf('Q3 Plan')).toBeNull();

    fireEvent.click(pillOf('Q3 Plan'));

    expect(cardOf('Q3 Plan')).not.toBeNull();
    expect(cardOf('Budget')).toBeNull();
  });
});

describe('a pill with nothing to open', () => {
  it('shows its card on a click, keeps it when the pointer leaves, and hides it on the next click', () => {
    render(<Line plain />);

    fireEvent.click(pill());
    expect(card()).not.toBeNull();

    fireEvent.mouseLeave(pill());
    wait(5000);
    expect(card()).not.toBeNull();

    fireEvent.click(pill());
    expect(card()).toBeNull();
  });

  it('shows its card on Enter', () => {
    render(<Line plain />);
    pill().focus();

    fireEvent.keyDown(pill(), { key: 'Enter' });

    expect(card()).not.toBeNull();
  });

  it('keeps the card that the pointer opened when it is clicked', () => {
    render(<Line plain />);
    hoverOpen();

    fireEvent.click(pill());
    fireEvent.mouseLeave(pill());
    wait(5000);

    expect(card()).not.toBeNull();
  });
});

describe('a pill under a finger', () => {
  it('shows its card on the first tap, and activates on the next', () => {
    render(<Line />);

    tap(pill());
    expect(card()).not.toBeNull();
    expect(onActivate).not.toHaveBeenCalled();

    tap(pill());
    expect(onActivate).toHaveBeenCalledTimes(1);
    expect(card()).toBeNull();
  });

  it('still activates at once for a mouse after a finger has scrolled over it', () => {
    render(<Line />);

    // A finger that came down on the pill and moved on made no click.
    fireEvent.pointerDown(pill(), { pointerType: 'touch' });
    fireEvent.pointerDown(pill(), { pointerType: 'mouse' });
    fireEvent.click(pill());

    expect(onActivate).toHaveBeenCalledTimes(1);
    expect(card()).toBeNull();
  });

  it('hides the card of a pill with nothing to open on the second tap', () => {
    render(<Line plain />);

    tap(pill());
    expect(card()).not.toBeNull();
    tap(pill());

    expect(card()).toBeNull();
  });
});

describe('a pill of which nothing is known yet', () => {
  it('is a placeholder that names nothing, takes no part in the tab order and has no card', () => {
    render(<Line pending />);

    expect(pill().dataset.status).toBe('resolving');
    expect(pill().getAttribute('aria-busy')).toBe('true');
    expect(pill().textContent).toBe('Loading...');
    expect(pill().tabIndex).toBe(-1);
    expect(screen.queryByRole('button', { name: NAME })).toBeNull();

    fireEvent.mouseEnter(pill());
    fireEvent.click(pill());
    fireEvent.keyDown(pill(), { key: 'ArrowDown' });
    fireEvent.keyDown(pill(), { key: 'Enter' });
    wait(1000);

    expect(screen.queryByRole('dialog')).toBeNull();
    expect(onActivate).not.toHaveBeenCalled();
  });

  it('pulses only for a reader who has not asked for less motion', () => {
    // A pill can wait a long time, as for a reader the app has not placed in the workspace yet.
    render(<Line pending />);

    expect(pill().classList).toContain('animate-pulse');
    expect(pill().classList).toContain('motion-reduce:animate-none');
  });

  it('keeps the focus it had, and has it still when the pill is known again', () => {
    const { rerender } = render(<Line />);
    const element = pill();

    element.focus();
    rerender(<Line pending />);
    expect(pill()).toBe(element);
    expect(document.activeElement).toBe(element);

    rerender(<Line />);
    expect(pill()).toBe(element);
    expect(document.activeElement).toBe(element);
    expect(element.tabIndex).toBe(0);
  });

  it('closes the card that was open, and does not bring it back', () => {
    const { rerender } = render(<Line />);

    hoverOpen();
    rerender(<Line pending />);
    expect(screen.queryByRole('dialog')).toBeNull();

    rerender(<Line />);
    wait(5000);
    expect(card()).toBeNull();
  });
});
