import { useId, useMemo } from 'react';
import { useTranslation } from 'react-i18next';

import type { RuleAction, RuleTrigger } from '@/application/services/js-services/http/automation-api';
import { ReactComponent as DownIcon } from '@/assets/icons/alt_arrow_down.svg';
import { cn } from '@/lib/utils';

import { AutomationTooltip } from './AutomationTooltip';

import type { RuleField } from './model';
import type { TFunction } from 'i18next';
import type { ReactNode } from 'react';

/** Keep summaries useful without fetching each rule's destination schema or exposing message content. */
export function useRuleSummary(fields: RuleField[]) {
  const { t } = useTranslation();

  return useMemo(() => ruleSummary(fields, t), [fields, t]);
}

function ruleSummary(fields: RuleField[], t: TFunction) {
  const names = new Map(fields.map(({ id, name }) => [id, name]));
  const kind = (type: string) => t(`databaseAutomation.kinds.${type}`, { defaultValue: type.replaceAll('_', ' ') });
  const field = (id?: string) => id && names.get(id);
  const describe = (type: string, detail?: string) => [kind(type), detail].filter(Boolean).join(' · ');

  function trigger(event: RuleTrigger) {
    if (event.type === 'row_events' && event.triggers?.length) {
      const join = event.match === 'all' ? t('databaseAutomation.all') : t('databaseAutomation.any');
      const events = event.triggers.map((e) => describe(e.type, field(e.field_id)));

      return events.length === 1 ? events[0] : `${join} · ${events.join(' / ')}`;
    }

    return describe(event.type, field(event.field_id) || event.field_ids?.map(field).filter(Boolean).join(', '));
  }

  function action(step: RuleAction) {
    if (step.row?.type === 'matching' && !step.row.conditions?.length)
      return describe(step.type, t('databaseAutomation.everyRow'));
    if (step.type === 'notify' && step.notify_actor)
      return describe(step.type, t('databaseAutomation.recipientKinds.actor'));
    return describe(step.type, field(step.field_id) || step.name || (step.row && kind(step.row.type)));
  }

  return { trigger, action, kind };
}

/** Keep controls mounted so collapsing a step cannot discard a pending field or bypass validation. */
export function RuleSection({
  label,
  summary,
  open,
  toggle,
  invalid,
  children,
}: {
  label: string;
  summary: string;
  open: boolean;
  toggle: () => void;
  invalid?: boolean;
  children: ReactNode;
}) {
  const id = useId();

  return (
    <section className={cn('min-w-0 rounded-400 border border-border-primary', invalid && 'border-border-error-thick')}>
      <AutomationTooltip label={`${label} · ${summary}`}>
        <button
          type='button'
          aria-controls={id}
          aria-expanded={open}
          onClick={toggle}
          className='flex min-h-10 w-full items-center gap-2 rounded-400 px-3 py-2 text-left hover:bg-fill-content-hover focus-visible:outline-border-theme-thick'
        >
          <span className='shrink-0 font-medium'>{label}</span>
          <span className='min-w-0 flex-1 truncate text-text-secondary'>{summary}</span>
          <DownIcon aria-hidden className={cn('h-4 w-4 shrink-0 text-icon-secondary', open && 'rotate-180')} />
        </button>
      </AutomationTooltip>
      <div id={id} hidden={!open}>
        <div className='flex min-w-0 flex-col gap-2 px-3 pb-3'>{children}</div>
      </div>
    </section>
  );
}
