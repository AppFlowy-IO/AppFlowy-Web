import { type FocusEvent, forwardRef, useContext, useId, useLayoutEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { templatePage, type TemplateToken, variablesKey } from '@/application/database-yjs/template/variables';
import { Popover, PopoverAnchor, PopoverContent } from '@/components/ui/popover';
import { Separator } from '@/components/ui/separator';
import { TextareaAutosize, type TextareaAutosizeProps } from '@/components/ui/textarea-autosize';

import { TemplateChoiceField } from './TemplateChoices';
import { matchingChoices, TemplateMentionItems, useTemplateChoices } from './TemplateMentionItems';
import { changeTemplateData, TemplateParentContext } from './TemplateParentContext';

function findQuery(input: HTMLTextAreaElement) {
  const { value, selectionStart: end, selectionEnd } = input;

  // Match the token boundaries used by resolveTemplate. In particular, never
  // suggest a replacement in an email address or in the middle of a word.
  if (end !== selectionEnd || /^[\p{L}\p{N}_]/u.test(value.slice(end))) return;
  const match = /(?<![\p{L}\p{N}_])@([\p{L}\p{N}+]*)$/u.exec(value.slice(0, end));

  if (match) return { input, start: match.index, end, query: match[1], index: 0 };
}

// Titles and text properties share Desktop's plain-text token format. Slate
// page mentions have their own marker, and never need this opt-in.
interface Props extends Omit<TextareaAutosizeProps, 'onChange'> {
  onValueChange: (value: string) => void;
  templateStyle?: boolean;
}

export const DatabaseTextInput = forwardRef<HTMLTextAreaElement, Props>(
  ({ templateStyle, onValueChange, ...props }, ref) =>
    templateStyle ? (
      <TemplateTextInput {...props} onValueChange={onValueChange} ref={ref} />
    ) : (
      <TextareaAutosize {...props} onChange={(event) => onValueChange(event.target.value)} ref={ref} />
    )
);

DatabaseTextInput.displayName = 'DatabaseTextInput';

const TemplateTextInput = forwardRef<HTMLTextAreaElement, Props>(
  ({ onValueChange, onKeyDown, onBlur, ...props }, ref) => {
    const parent = useContext(TemplateParentContext);
    const doc = parent?.draft?.doc;
    const { t } = useTranslation();
    const [match, setMatch] = useState<ReturnType<typeof findQuery>>();
    const choices = useTemplateChoices();
    const options = match ? matchingChoices(choices, match.query) : [];
    const selected = match && options[match.index];
    const open = !!(match && selected && doc);
    const listId = useId();
    const panel = useRef<HTMLDivElement>(null);
    const checkbox = useRef<HTMLInputElement>(null);
    const deferredBlur = useRef<FocusEvent<HTMLTextAreaElement>>();

    const caret = useRef<{ input: HTMLTextAreaElement; value: string; offset: number }>();

    useLayoutEffect(() => {
      const next = caret.current;

      if (!next || next.input.value !== next.value) return;
      next.input.focus({ preventScroll: true });
      next.input.setSelectionRange(next.offset, next.offset);
      caret.current = undefined;
    }, [match, props.value]);

    const select = (token?: TemplateToken) => {
      if (!match || !parent || !doc) return;
      const { input, start, end, query } = match;

      setMatch(undefined);
      if (input.selectionStart !== end || input.selectionEnd !== end || findQuery(input)?.query !== query) return;
      // A change to this template-wide preference consumes the trigger too.
      const replacement = token ?? '';
      const value = input.value.slice(0, start) + replacement + input.value.slice(end);

      caret.current = { input, value, offset: start + replacement.length };
      const enable = token !== undefined || templatePage(doc).data[variablesKey] !== true;

      changeTemplateData(parent, variablesKey, enable || undefined);
      onValueChange(value);
    };

    return (
      <Popover open={open} onOpenChange={(open) => !open && setMatch(undefined)}>
        <PopoverAnchor asChild>
          <TextareaAutosize
            {...props}
            ref={ref}
            aria-autocomplete='list'
            aria-controls={open ? listId : undefined}
            aria-activedescendant={open ? listId + '-' + match?.index : undefined}
            onChange={(event) => {
              onValueChange(event.currentTarget.value);
              if (!(event.nativeEvent as InputEvent).isComposing) setMatch(findQuery(event.currentTarget));
            }}
            onBlur={(event) => {
              // Entering the preference must not commit and unmount a text cell.
              if (panel.current?.contains(event.relatedTarget)) {
                deferredBlur.current = event;
                return;
              }

              setMatch(undefined);
              onBlur?.(event);
            }}
            onClick={() => setMatch(undefined)}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing) return;
              if (event.key === 'Tab' && !event.shiftKey && checkbox.current) {
                event.preventDefault();
                event.stopPropagation();
                checkbox.current.focus();
                return;
              }

              if (match && selected && doc && ['Enter', 'Escape', 'ArrowUp', 'ArrowDown'].includes(event.key)) {
                event.preventDefault();
                event.stopPropagation();
                if (event.key === 'Enter') select(selected.key);
                else if (event.key === 'Escape') setMatch(undefined);
                else {
                  const offset = event.key === 'ArrowDown' ? 1 : -1;

                  setMatch({ ...match, index: (match.index + offset + options.length) % options.length });
                }

                return;
              }

              if (['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) setMatch(undefined);
              onKeyDown?.(event);
            }}
          />
        </PopoverAnchor>
        {match && selected && doc && (
          <PopoverContent
            ref={panel}
            align='start'
            role='presentation'
            className='max-h-[var(--radix-popover-content-available-height)] w-72 max-w-[90vw] overflow-y-auto py-1'
            onOpenAutoFocus={(event) => event.preventDefault()}
            onCloseAutoFocus={(event) => event.preventDefault()}
            onEscapeKeyDown={(event) => {
              event.preventDefault();
              match.input.focus({ preventScroll: true });
              setMatch(undefined);
            }}
            onInteractOutside={(event) => {
              if (event.target === match.input) event.preventDefault();
            }}
            onBlur={(event) => {
              if (event.relatedTarget !== match.input && !event.currentTarget.contains(event.relatedTarget)) {
                setMatch(undefined);
                if (deferredBlur.current) onBlur?.(deferredBlur.current);
              }

              deferredBlur.current = undefined;
            }}
            onMouseDown={(event) => event.preventDefault()}
            onClick={(event) => event.stopPropagation()}
            onKeyDown={(event) => {
              event.stopPropagation();
              // Tab can move focus here before Radix registers the new
              // popover as the top layer for its document Escape listener.
              if (event.key === 'Escape' || (event.key === 'Tab' && event.shiftKey)) {
                event.preventDefault();
                match.input.focus({ preventScroll: true });
                if (event.key === 'Escape') setMatch(undefined);
              }
            }}
          >
            <TemplateMentionItems choices={options} selected={selected.key} onSelect={select} listId={listId} />
            {!match.query && (
              <>
                <Separator />
                <TemplateChoiceField
                  className='px-4 py-2 text-xs text-text-secondary'
                  inputRef={checkbox}
                  checked={templatePage(doc).data[variablesKey] === true}
                  onChange={() => select()}
                >
                  {t('grid.rowTemplate.expand', { defaultValue: 'Resolve text mentions when duplicated' })}
                </TemplateChoiceField>
              </>
            )}
          </PopoverContent>
        )}
      </Popover>
    );
  }
);

TemplateTextInput.displayName = 'TemplateTextInput';
