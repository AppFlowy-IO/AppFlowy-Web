import { useCallback, useContext, useId, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import type { AutomationText, RuleAction, TextPart } from '@/application/services/js-services/http/automation-api';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { TextareaAutosize } from '@/components/ui/textarea-autosize';

import { ExpressionFields } from './ExpressionFields';
import { fitsLength, fixedText, type LimitedText, type RuleField, valueKinds } from './model';
import { usePendingRuleField } from './pending-rule-fields';
import { RichActionContext, MentionChoice, MentionName } from './RichActionText';
import { Select } from './Select';
import { useGuest } from './useGuest';

export function TextFields({
  label,
  value,
  fields,
  previous,
  allowRich = true,
  multiline = false,
  minRows = 4,
  kind,
  error: reason,
  change,
}: {
  label: string;
  allowRich?: boolean;
  multiline?: boolean;
  minRows?: number;
  /** What the text is for, if it has a limit of its own. */
  kind?: LimitedText;
  /** What is wrong with the fixed text. */
  error?: string;
  value?: AutomationText;
  fields: RuleField[];
  previous: RuleAction[];
  change: (v: AutomationText) => void;
}) {
  const { t } = useTranslation();
  const options = useContext(RichActionContext);
  const rich = allowRich && options.rich;
  const guest = useGuest(options.workspace);

  const input = useRef<HTMLInputElement | HTMLTextAreaElement | null>(null);
  const setInput = useCallback((node: HTMLInputElement | HTMLTextAreaElement | null) => {
    input.current = node;
  }, []);
  const Field = multiline ? TextareaAutosize : Input;
  const errorId = useId();
  const error = reason ?? (fitsLength(value ?? '', kind) ? undefined : t('userError.TEXT_TOO_LONG'));
  const bodyProps = {
    ...(multiline && { minRows, maxRows: 12, className: 'w-full py-2' }),
    ...(error && { 'aria-invalid': true, 'aria-describedby': errorId, variant: 'destructive' as const }),
  };
  const errorText = error && (
    <p id={errorId} className='text-xs text-text-error'>
      {error}
    </p>
  );
  const [pending, setPending] = useState<TextPart[]>();
  const [undo, setUndo] = useState<{ parts: TextPart[]; text: string }>();
  const confirming = typeof value === 'object' && pending === value.parts;

  usePendingRuleField(confirming);
  function insert(part: TextPart) {
    setUndo(undefined);
    if (typeof value === 'object') {
      change({ parts: [...value.parts, part] });
      return;
    }

    const text = value || '';
    const start = input.current?.selectionStart ?? text.length;
    const parts: TextPart[] = [];

    if (start) parts.push({ type: 'text', value: text.slice(0, start) });
    parts.push(part);
    if (start < text.length) parts.push({ type: 'text', value: text.slice(start) });
    change({ parts });
  }

  const shortcuts = rich && (
    <>
      <Button size='sm' variant='ghost' type='button' onClick={() => insert({ type: 'person', user_id: '' })}>
        @ {t('databaseAutomation.insertMention')}
      </Button>
      <Button size='sm' variant='ghost' type='button' onClick={() => insert({ type: 'expression', expression: '' })}>
        ∑ {t('databaseAutomation.kinds.formula')}
      </Button>
    </>
  );

  if (typeof value !== 'object')
    return (
      <div className='flex min-w-0 flex-col gap-1'>
        <label className='flex flex-col gap-1'>
          {label}
          <Field
            {...bodyProps}
            ref={setInput}
            aria-label={label}
            value={value || ''}
            onChange={(e) => {
              setUndo(undefined);
              change(e.target.value);
            }}
          />
        </label>
        {errorText}
        <div className='flex flex-wrap gap-1'>
          <Button
            size='sm'
            variant='ghost'
            type='button'
            onClick={() => {
              setUndo(undefined);
              change({ parts: [{ type: 'text', value: value || '' }] });
            }}
          >
            {t('databaseAutomation.template')}
          </Button>
          {shortcuts}
          {undo && undo.text === (value || '') && (
            <Button
              type='button'
              size='sm'
              variant='outline'
              onClick={() => {
                setUndo(undefined);
                change({ parts: undo.parts });
              }}
            >
              {t('databaseAutomation.undoConversion')}
            </Button>
          )}
        </div>
      </div>
    );
  const parts = value.parts;
  const text = fixedText(value);
  const dynamic = parts.some((part) => part.type !== 'text');

  function convert() {
    setPending(undefined);
    setUndo({ parts, text });
    change(text);
  }

  const readable = fields.filter((field) => valueKinds(field.type).length > 0);
  const variables = previous
    .filter((a) => a.type === 'define_variable' && a.name)
    .map((a) => ({ id: a.name!, name: a.name! }));
  const steps = previous.flatMap((a, i) =>
    a.type === 'create_row' ? [{ id: String(i), name: t('databaseAutomation.step', { n: i + 1 }) }] : []
  );

  function write(i: number, part: TextPart) {
    change({ parts: parts.map((p, n) => (i === n ? part : p)) });
  }

  return (
    <fieldset className='flex min-w-0 flex-col gap-2'>
      <legend>{label}</legend>
      {dynamic && (
        <div
          aria-label={t('databaseAutomation.templatePreview')}
          className='whitespace-pre-wrap break-words rounded-300 bg-surface-container-layer-00 px-2 py-1.5'
        >
          {parts.map((part, i) => {
            if (part.type === 'text') return part.value;
            const kind = t(`databaseAutomation.kinds.${part.type}`);
            const token =
              part.type === 'expression' ? (
                '∑ ' + (part.expression || kind)
              ) : part.type === 'variable' ? (
                part.name
              ) : part.type === 'field' ? (
                readable.find((f) => f.id === part.field_id)?.name
              ) : part.type === 'step_row_id' ? (
                t('databaseAutomation.step', { n: part.action_index + 1 })
              ) : part.type === 'date' ? (
                part.value
              ) : (
                <MentionName workspace={options.workspace} part={part} kind={kind} />
              );

            return (
              <span key={i} className='rounded-200 bg-fill-theme-select px-1 text-text-action'>
                {token || kind}
              </span>
            );
          })}
        </div>
      )}
      <fieldset disabled={confirming} className='flex min-w-0 flex-col gap-2'>
        {parts.map((p, i) => (
          <div key={i} className='flex flex-wrap items-center gap-2'>
            <Select
              label={t('databaseAutomation.source')}
              allowClear={false}
              value={p.type}
              options={[
                'text',
                ...(rich ? ['expression', 'date', 'page', 'person'] : []),
                ...(rich && (!guest || p.type === 'group') ? ['group'] : []),
                ...(readable.length ? ['field'] : []),
                ...(variables.length ? ['variable'] : []),
                ...(steps.length ? ['step_row_id'] : []),
              ].map((id) => ({ id, name: t(`databaseAutomation.kinds.${id}`, { defaultValue: id }) }))}
              change={([type]) => {
                if (type === 'expression') write(i, { type, expression: '' });
                else if (type === 'date') write(i, { type });
                else if (type === 'page') write(i, { type, view_id: '' });
                else if (type === 'group') write(i, { type, group_id: '' });
                else if (type === 'person') write(i, { type, user_id: '' });
                else if (type === 'field') write(i, { type, field_id: readable[0]?.id || '' });
                else if (type === 'variable') write(i, { type, name: variables[0]?.id || '' });
                else if (type === 'step_row_id') write(i, { type, action_index: Number(steps[0]?.id) });
                else write(i, { type: 'text', value: '' });
              }}
            />
            {p.type === 'expression' ? (
              <ExpressionFields
                source={p.expression}
                fields={fields}
                change={(expression) => write(i, { type: 'expression', expression })}
              />
            ) : p.type === 'date' ? (
              <label>
                {t('databaseAutomation.mentionDate')}
                <Input
                  type='date'
                  value={p.value || ''}
                  onChange={(e) => write(i, e.target.value ? { type: 'date', value: e.target.value } : { type: 'date' })}
                />
              </label>
            ) : p.type === 'page' || p.type === 'group' || p.type === 'person' ? (
              <MentionChoice
                key={options.workspace + p.type}
                workspace={options.workspace}
                part={p}
                change={(part) => write(i, part)}
              />
            ) : p.type === 'text' ? (
              <Field
                {...bodyProps}
                aria-label={t('databaseAutomation.value')}
                value={p.value}
                onChange={(e) => write(i, { ...p, value: e.target.value })}
              />
            ) : (
              <Select
                label={t('databaseAutomation.value')}
                value={
                  p.type === 'field'
                    ? p.field_id
                    : p.type === 'variable'
                    ? p.name
                    : steps.find((step) => step.id === String(p.action_index))?.id ?? ''
                }
                allowClear={p.type !== 'step_row_id'}
                options={p.type === 'field' ? readable : p.type === 'variable' ? variables : steps}
                change={([v]) =>
                  write(
                    i,
                    p.type === 'field'
                      ? { ...p, field_id: v }
                      : p.type === 'variable'
                      ? { ...p, name: v }
                      : { ...p, action_index: Number(v) }
                  )
                }
              />
            )}
            <Button
              variant='ghost'
              size='sm'
              type='button'
              onClick={() => change({ parts: parts.filter((_, n) => n !== i) })}
            >
              {t('databaseAutomation.removePart')}
            </Button>
          </div>
        ))}
        {errorText}
        <div className='flex flex-wrap gap-1'>
          <Button variant='outline' type='button' onClick={() => insert({ type: 'text', value: '' })}>
            {t('databaseAutomation.addPart')}
          </Button>
          {shortcuts}
          <Button variant='ghost' size='sm' type='button' onClick={() => (dynamic ? setPending(parts) : convert())}>
            {t('databaseAutomation.literal')}
          </Button>
        </div>
      </fieldset>
      {confirming && (
        <div data-unfinished tabIndex={-1} className='flex flex-col gap-2 rounded-300 bg-fill-warning-light p-3'>
          <p role='alert' className='text-text-warning-on-fill'>
            {t('databaseAutomation.plainTextWarning')}
          </p>
          <p className='whitespace-pre-wrap break-words'>{text || t('databaseAutomation.plainTextEmpty')}</p>
          <div className='flex flex-wrap gap-2'>
            <Button type='button' variant='outline' onClick={() => setPending(undefined)}>
              {t('databaseAutomation.cancel')}
            </Button>
            <Button type='button' variant='destructive-outline' onClick={convert}>
              {t('databaseAutomation.plainTextConfirm')}
            </Button>
          </div>
        </div>
      )}
    </fieldset>
  );
}
