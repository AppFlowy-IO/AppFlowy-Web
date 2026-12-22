import { type RefObject, useLayoutEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';

import { useChatContext } from '@/components/chat/chat/context';
import { useMessagesHandlerContext } from '@/components/chat/provider/messages-handler-provider';
import { Button } from '@/components/ui/button';
import { CheckboxIndicator } from '@/components/ui/checkbox-indicator';

import { removeCitationLabels } from './citation-markdown';

import type { ResolvedMessageSource } from './message-sources';

const UNCHECKED_ITEM = '[data-block-type="todo_list"][data-checked="false"]';

interface ChecklistItem {
  icon: Element;
  text: string;
}

const NO_ITEMS: ChecklistItem[] = [];

interface AnswerChecklistProps {
  /** The element that the answer is drawn in. */
  answer: RefObject<HTMLElement>;
  /** Changes each time the answer is drawn. */
  drawing: number;
  sources: ResolvedMessageSource[];
}

/**
 * Lets the reader tick the unchecked items of an answer and send them as the next question.
 * The editor that draws the answer ignores clicks on its checkboxes, so each gets one of ours on top.
 */
export function AnswerChecklist({ answer, drawing, sources }: AnswerChecklistProps) {
  const [items, setItems] = useState(NO_ITEMS);

  useLayoutEffect(() => {
    const blocks = Array.from(answer.current?.querySelectorAll(UNCHECKED_ITEM) ?? []);
    const found = blocks.flatMap(({ firstElementChild: icon, lastElementChild: content }) => {
      const text = removeCitationLabels(content?.textContent ?? '', sources).trim();

      return icon && text ? [{ icon, text }] : [];
    });

    setItems(found.length > 0 ? found : NO_ITEMS);
  }, [answer, drawing, sources]);

  return items.length > 0 ? <Checklist items={items} /> : null;
}

function Checklist({ items }: { items: ChecklistItem[] }) {
  const { t } = useTranslation();
  const { selectionMode } = useChatContext();
  const { submitQuestion, questionSending, answerApplying } = useMessagesHandlerContext();
  const [ticked, setTicked] = useState<ReadonlySet<number>>(new Set());
  const disabled = questionSending || answerApplying;

  const toggle = (index: number) => {
    setTicked((previous) => {
      const next = new Set(previous);

      if (!next.delete(index)) next.add(index);
      return next;
    });
  };

  const send = async () => {
    const texts = items.filter((_, index) => ticked.has(index)).map(({ text }) => text);
    const question = texts.length === 1 ? texts[0] : texts.map((text) => `- ${text}`).join('\n');

    try {
      if (await submitQuestion(question)) setTicked(new Set());
    } catch {
      // The shared send handler reports failures. Keep the ticks for another try.
    }
  };

  if (selectionMode) return null;

  return (
    <>
      {items.map(({ icon, text }, index) =>
        createPortal(
          <ItemCheckbox
            label={text}
            checked={ticked.has(index)}
            disabled={disabled}
            onChange={() => toggle(index)}
          />,
          icon,
          String(index)
        )
      )}
      {ticked.size > 0 && (
        <Button size='sm' className='ml-1 mt-2' disabled={disabled} onClick={() => void send()}>
          {t('chat.sendSelected')}
        </Button>
      )}
    </>
  );
}

interface ItemCheckboxProps {
  label: string;
  checked: boolean;
  disabled: boolean;
  onChange: () => void;
}

/** Covers the editor's icon, which keeps showing what an unticked box looks like. */
function ItemCheckbox({ label, checked, disabled, onChange }: ItemCheckboxProps) {
  return (
    <span className='relative -mt-6 flex h-6 w-5 items-center'>
      <input
        type='checkbox'
        aria-label={label}
        checked={checked}
        disabled={disabled}
        className='peer absolute inset-0 h-full w-full cursor-pointer opacity-0 disabled:cursor-not-allowed forced-colors:appearance-auto forced-colors:opacity-100'
        onChange={onChange}
      />
      <span className='pointer-events-none h-5 w-5 rounded-200 peer-enabled:peer-hover:bg-fill-content-hover peer-focus-visible:ring-2 peer-focus-visible:ring-border-theme-thick'>
        {checked && <CheckboxIndicator checked />}
      </span>
    </span>
  );
}
