import { type KeyboardEvent, type MouseEvent, type ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { useHoverCard } from '@/components/_shared/hooks/useHoverCard';
import { useLatest } from '@/components/_shared/hooks/useLatest';
import { Popover, PopoverAnchor, PopoverContent } from '@/components/ui/popover';
import { cn } from '@/lib/utils';

/** How long the pointer rests on a pill before its card opens. The previews of links wait as long. */
export const MENTION_CARD_SHOW_MS = 120;
/** How long a card stays after the pointer has left: enough to move from the pill onto the card. */
export const MENTION_CARD_HIDE_MS = 240;

export type MentionKind = 'page' | 'person';

const FOCUS_RING = 'focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-border-theme-thick';

// Grey, with text as easy to read as the question's: lighter text on it misses WCAG AA's 4.5:1.
const MUTED = 'bg-fill-content-visible px-1 text-text-primary hover:bg-fill-content-visible-hover';

const TONES = {
  /** A page or person the reader can look at. */
  mention: 'text-text-primary hover:bg-fill-content-hover',
  /** A page the reader cannot open: a label in its place, and nothing that looks like a title. */
  unavailable: MUTED,
  /** Someone who has left: the name as it was sent, greyed and without a highlight. Their card says so. */
  former: MUTED,
} as const;

/**
 * Closes the card that is open, if one is. Pills often stand side by side, and a card lingers for
 * a moment after the pointer has left its pill: without this, the card of the next pill would
 * open over it.
 */
let dismissOpenCard: (() => void) | undefined;

/** What a pill shows once its page or person is known. */
interface MentionPillContent {
  /** What is known of the page or person: `available`, `member`, `left`, or why a page is closed. */
  status: string;
  tone: keyof typeof TONES;
  /** What a screen reader calls the pill and its card, such as "Page: Q3 Plan". */
  name: string;
  children: ReactNode;
  /** The content of the card. `close` closes the card and returns the focus to the pill. */
  card: (close: () => void) => ReactNode;
  /**
   * What a click on the pill does, or Enter while it has the focus. A pill without it shows its
   * card instead, and keeps the card open until it is dismissed.
   */
  onActivate?: () => void;
}

export type MentionPillProps = { kind: MentionKind } & (
  | ({ pending?: false } & MentionPillContent)
  /** Nothing is known yet. The pill names nothing, not even what the sender saw. */
  | { pending: true }
);

/**
 * A page or person in the text of a sent question, with the card that says more about it.
 *
 * The card opens when the pointer rests on the pill and stays while the pointer is on either. From
 * the keyboard, ArrowDown or Shift+F10 opens it and moves the focus into it, where Tab stays, and
 * Escape closes it and returns the focus to the pill. A finger has no hover, so its first tap
 * opens the card even on a pill that a click would activate. One card is open at a time.
 *
 * While nothing is known of the page or person, the pill is a neutral placeholder with no card.
 * It is the same element before and after, so a pill that has the focus keeps it.
 */
export function MentionPill(props: MentionPillProps) {
  const { t } = useTranslation();
  const hover = useHoverCard(MENTION_CARD_SHOW_MS, MENTION_CARD_HIDE_MS);
  const [pill, setPill] = useState<HTMLSpanElement | null>(null);
  const panel = useRef<HTMLDivElement | null>(null);
  // Whether the press that the next click ends was made by a finger.
  const touched = useRef(false);
  const { panelRef } = hover;
  const setPanel = useCallback(
    (element: HTMLDivElement | null) => {
      panel.current = element;
      panelRef(element);
    },
    [panelRef]
  );
  const content = props.pending ? null : props;
  const open = hover.open && content !== null;

  /** Closes the card. The focus returns to the pill from its own card, and from nowhere else. */
  const dismiss = () => hover.close(panel.current?.contains(document.activeElement) ? pill : undefined);
  const dismissRef = useLatest(dismiss);

  // A card does not stay for a page or person that is being asked for again.
  useEffect(() => {
    if (!content && hover.open) hover.close();
  });

  useEffect(() => {
    if (!open) return;
    const dismissThis = () => dismissRef.current();

    dismissOpenCard?.();
    dismissOpenCard = dismissThis;
    return () => {
      if (dismissOpenCard === dismissThis) dismissOpenCard = undefined;
    };
  }, [dismissRef, open]);

  /** Shows the card until it is dismissed, or dismisses the card that was shown that way. */
  const toggleCard = () => {
    if (hover.keyboard) hover.close(pill);
    else hover.openFromKeyboard();
  };

  const activate = () => {
    if (!content?.onActivate) {
      toggleCard();
      return;
    }

    hover.close();
    content.onActivate();
  };

  const handleClick = () => {
    const tapped = touched.current;

    touched.current = false;
    if (tapped && !hover.open) hover.openFromKeyboard();
    else activate();
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLSpanElement>) => {
    if (event.key === 'ArrowDown' || (event.key === 'F10' && event.shiftKey)) {
      event.preventDefault();
      hover.openFromKeyboard();
    } else if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      activate();
    }
  };

  const handleEnter = (event: MouseEvent) => {
    // A pointer that passes over while it drags or selects text asks for nothing.
    if (event.buttons > 0) return;
    hover.hide.cancel();
    hover.show();
  };

  const handleLeave = () => {
    hover.show.cancel();
    hover.hide();
  };

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        if (!next) hover.close();
      }}
    >
      <PopoverAnchor asChild>
        {content ? (
          <span
            ref={setPill}
            role='button'
            tabIndex={0}
            aria-haspopup='dialog'
            aria-expanded={open}
            aria-label={content.name}
            aria-keyshortcuts='ArrowDown Shift+F10'
            data-testid='chat-question-mention'
            data-mention-kind={props.kind}
            data-status={content.status}
            className={cn(
              'inline-flex max-w-[240px] cursor-pointer items-center whitespace-nowrap rounded-100 align-bottom',
              FOCUS_RING,
              TONES[content.tone]
            )}
            onPointerDown={(event) => {
              touched.current = event.pointerType === 'touch';
            }}
            onClick={handleClick}
            onKeyDown={handleKeyDown}
            onMouseEnter={handleEnter}
            onMouseLeave={handleLeave}
          >
            {content.children}
          </span>
        ) : (
          // The same element as the pill it becomes, so that a pill with the focus keeps it meanwhile.
          <span
            ref={setPill}
            tabIndex={-1}
            aria-busy='true'
            data-testid='chat-question-mention'
            data-mention-kind={props.kind}
            data-status='resolving'
            className={cn(
              'inline-block h-[1em] w-16 animate-pulse rounded-100 bg-fill-content-visible align-middle',
              // A pill may wait a long time: the pulse goes on until it is known.
              'motion-reduce:animate-none',
              FOCUS_RING
            )}
          >
            <span className='sr-only'>{t('loading')}</span>
          </span>
        )}
      </PopoverAnchor>
      {content && (
        <PopoverContent
          ref={setPanel}
          aria-label={content.name}
          tabIndex={-1}
          data-testid='chat-question-mention-card'
          side='top'
          align='start'
          sideOffset={6}
          collisionPadding={8}
          className='w-[280px] overflow-hidden rounded-400 border border-border-primary bg-surface-layer-04 p-0 text-sm text-text-primary shadow-popover'
          // The card takes the focus only when the keyboard opened it, and the pill gets it back here.
          onOpenAutoFocus={(event) => event.preventDefault()}
          onCloseAutoFocus={(event) => event.preventDefault()}
          onEscapeKeyDown={(event) => {
            event.preventDefault();
            dismiss();
          }}
          // Where the focus goes says nothing about a card that the pointer opened.
          onFocusOutside={(event) => {
            if (!hover.keyboard) event.preventDefault();
          }}
          // A press on the pill is the pill's to answer. It is no reason to close the card first.
          onInteractOutside={(event) => {
            if (event.target instanceof Node && pill?.contains(event.target)) event.preventDefault();
          }}
          onMouseEnter={() => hover.hide.cancel()}
          onMouseLeave={handleLeave}
        >
          {content.card(() => hover.close(pill))}
        </PopoverContent>
      )}
    </Popover>
  );
}
