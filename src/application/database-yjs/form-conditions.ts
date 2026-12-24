import type { FormAnswerValue, PublicQuestion, ShowWhen, ShowWhenCondition } from '@/application/types/form';

export const MAX_FORM_CONDITIONS = 16;

export function readShowWhen(raw: unknown): ShowWhen | undefined {
  if (raw === undefined) return;
  // A corrupt or newer rule must be visible to the author and must never
  // silently turn into an unconditional required question.
  const invalid: ShowWhen = { mode: 'all', conditions: [] };

  if (typeof raw !== 'string') return invalid;
  try {
    const rule = JSON.parse(raw) as ShowWhen;

    if (rule.mode !== 'all' && rule.mode !== 'any') return invalid;
    if (!Array.isArray(rule.conditions) || rule.conditions.length > MAX_FORM_CONDITIONS) return invalid;
    if (Object.keys(rule).some((key) => key !== 'mode' && key !== 'conditions')) return invalid;
    if (
      rule.conditions.some((item) => {
        if (!item?.question_id || typeof item.question_id !== 'string') return true;
        if (Object.keys(item).some((key) => !['question_id', 'operator', 'option_id'].includes(key))) return true;
        if (item.operator === 'checked') return item.option_id !== undefined;
        return !['equals', 'contains'].includes(item.operator) || typeof item.option_id !== 'string' || !item.option_id;
      })
    )
      return invalid;
    return rule;
  } catch {
    return invalid;
  }
}

function matches(condition: ShowWhenCondition, answer?: FormAnswerValue) {
  switch (condition.operator) {
    case 'checked':
      return answer?.kind === 'checkbox' && answer.value;
    case 'equals':
      return answer?.kind === 'single_select' && answer.option_id === condition.option_id;
    case 'contains':
      return answer?.kind === 'multi_select' && answer.option_ids.includes(condition.option_id);
    default:
      return false;
  }
}

// Resolve branches once in authored order. Only previously visible questions
// may drive a branch. A hidden file answer never enters the upload queue.
export function visibleResponse(
  questions: PublicQuestion[],
  values: Record<string, FormAnswerValue>,
  defaultAnswer: (question: PublicQuestion) => FormAnswerValue
) {
  const visible: PublicQuestion[] = [];
  const answers: Record<string, FormAnswerValue> = {};

  for (const question of questions) {
    const rule = question.show_when;

    if (rule) {
      const satisfied = (condition: ShowWhenCondition) => matches(condition, answers[condition.question_id]);

      if (!rule.conditions.length) continue;
      if (rule.mode === 'all' ? !rule.conditions.every(satisfied) : !rule.conditions.some(satisfied)) continue;
    }

    const initial = defaultAnswer(question);
    let value = values[question.id];

    // A freshly projected form can have fewer options than the open draft.
    if (
      question.kind === 'single_select' &&
      value?.kind === 'single_select' &&
      !(question.options ?? []).map((o) => o.id).includes(value.option_id ?? '')
    ) {
      value = initial;
    } else if (question.kind === 'multi_select' && value?.kind === 'multi_select') {
      const choices = new Set((question.options ?? []).map((o) => o.id));

      value = { ...value, option_ids: value.option_ids.filter((id) => choices.has(id)) };
    }

    visible.push(question);
    answers[question.id] = value?.kind === initial.kind ? value : initial;
  }

  return { visible, answers };
}
