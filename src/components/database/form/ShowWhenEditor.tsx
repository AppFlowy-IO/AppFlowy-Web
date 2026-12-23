import { MAX_FORM_CONDITIONS } from '@/application/database-yjs/form-conditions';
import type { ShowWhen, ShowWhenCondition } from '@/application/types/form';

export type BranchChoice = { condition: ShowWhenCondition; label: string; index: number };

function choiceIndex(choices: BranchChoice[], target: ShowWhenCondition) {
  return choices.findIndex(
    ({ condition }) =>
      condition.question_id === target.question_id &&
      condition.operator === target.operator &&
      condition.option_id === target.option_id
  );
}

export function invalidRule(rule: ShowWhen | undefined, choices: BranchChoice[], index: number) {
  if (!rule) return false;
  return (
    !rule.conditions.length ||
    rule.conditions.some((condition) => {
      const choice = choices[choiceIndex(choices, condition)];

      return !choice || choice.index >= index;
    })
  );
}

export function ShowWhenEditor({
  index,
  rule,
  choices,
  onChange,
}: {
  index: number;
  rule?: ShowWhen;
  choices: BranchChoice[];
  onChange: (rule?: ShowWhen) => void;
}) {
  const earlier = choices.filter((item) => item.index < index);
  const conditions = rule?.conditions ?? [];
  const available = earlier.filter((item) => !conditions.some((c) => choiceIndex([item], c) === 0));

  if (!earlier.length && !rule) return null;
  function replace(next: ShowWhenCondition[]) {
    onChange(next.length ? { mode: rule?.mode ?? 'all', conditions: next } : undefined);
  }

  return (
    <details
      className='px-3 pb-2 text-sm'
      onMouseDown={(e) => e.stopPropagation()}
      open={invalidRule(rule, choices, index)}
    >
      <summary className='cursor-pointer text-text-caption'>
        Show when
        {rule &&
          ' · ' +
            conditions
              .map((c) => earlier[choiceIndex(earlier, c)]?.label ?? 'Missing choice')
              .join(rule.mode === 'all' ? ' and ' : ' or ')}
      </summary>
      {invalidRule(rule, choices, index) && (
        <div role='alert'>Choose an earlier question and an available option, or remove this rule.</div>
      )}
      {conditions.length > 1 && (
        <select
          aria-label='Match conditions'
          value={rule?.mode}
          onChange={(e) => onChange({ conditions, mode: e.target.value === 'all' ? 'all' : 'any' })}
        >
          <option value='all'>All conditions</option>
          <option value='any'>Any condition</option>
        </select>
      )}
      {conditions.map((condition, i) => (
        <div key={i} className='flex items-center gap-2 py-1'>
          <select
            className='min-w-0 max-w-full flex-1'
            aria-label={'Condition ' + (i + 1)}
            value={choiceIndex(earlier, condition)}
            onChange={(e) =>
              replace(conditions.map((c, n) => (i === n ? earlier[Number(e.target.value)].condition : c)))
            }
          >
            <option disabled value={-1}>
              Missing choice
            </option>
            {earlier.map((item, n) => (
              <option key={n} value={n}>
                {item.label}
              </option>
            ))}
          </select>
          <button type='button' onClick={() => replace(conditions.filter((_, n) => n !== i))}>
            Remove
          </button>
        </div>
      ))}
      {available.length > 0 && conditions.length < MAX_FORM_CONDITIONS && (
        <select
          className='max-w-full'
          aria-label='Add condition'
          value=''
          onChange={(e) => replace([...conditions, available[Number(e.target.value)].condition])}
        >
          <option value='' disabled>
            Add condition…
          </option>
          {available.map((item, i) => (
            <option key={i} value={i}>
              {item.label}
            </option>
          ))}
        </select>
      )}
      {rule && (
        <button type='button' className='px-2' onClick={() => onChange()}>
          Always show
        </button>
      )}
    </details>
  );
}
