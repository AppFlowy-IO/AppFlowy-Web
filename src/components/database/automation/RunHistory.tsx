import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { type DatabaseRule, ruleApi, type RuleRun } from '@/application/services/js-services/http/automation-api';
import { RAW_INTERPOLATION } from '@/components/mcp/rawInterpolation';
import { Button } from '@/components/ui/button';
import { toIntlLocale } from '@/i18n/intl-locale';

import { validRowId } from './model';
import { searchRowTitles } from './row-titles';
import { reasonText } from './run-reason';

export function RunHistory({
  includeDatabase,
  rowScope,
  workspace,
  database,
  rule,
  back,
}: {
  includeDatabase: boolean;
  rowScope?: string;
  workspace: string;
  database: string;
  rule: DatabaseRule;
  back: () => void;
}) {
  const { t } = useTranslation();
  const [pages, setPages] = useState<RuleRun[][]>([]);
  const [cursor, setCursor] = useState<number>();
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState(false);
  const active = useRef<AbortController>();

  async function load(before?: number) {
    active.current?.abort();
    const ac = new AbortController();

    active.current = ac;
    setBusy(true);
    setError(false);
    try {
      const page = await ruleApi.runs(workspace, database, rule.id, before, ac.signal, includeDatabase, rowScope);

      if (!ac.signal.aborted) {
        setPages((old) => (before === undefined ? [page.items] : [...old, page.items]));
        setCursor(page.next_cursor);
      }
    } catch {
      if (!ac.signal.aborted) setError(true);
    } finally {
      if (!ac.signal.aborted) setBusy(false);
    }
  }

  useEffect(() => {
    void load();
    return () => active.current?.abort();
  }, [workspace, database, rule.id, includeDatabase, rowScope]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <section className='flex flex-col gap-3'>
      <h3>
        {rule.name} · {t('databaseAutomation.history')}
      </h3>
      {pages.map((runs, index) => (
        <RunPage key={index} workspace={workspace} database={database} runs={runs} />
      ))}
      {!busy && !error && !pages[0]?.length && <p>{t('databaseAutomation.noRuns')}</p>}
      {busy && <p role='status'>{t('databaseAutomation.loading')}</p>}
      {error && (
        <p role='alert' className='text-text-error'>
          {t('databaseAutomation.listError')}
        </p>
      )}
      {(error || cursor !== undefined) && (
        <Button disabled={busy} variant='outline' onClick={() => void load(cursor)}>
          {t(error ? 'databaseAutomation.retry' : 'databaseAutomation.more')}
        </Button>
      )}
      <Button variant='ghost' onClick={back}>
        {t('databaseAutomation.back')}
      </Button>
    </section>
  );
}

// Resolve only this page's distinct row IDs. Paging should neither refetch
// earlier labels nor make a missing title block the history itself.
function RunPage({ workspace, database, runs }: { workspace: string; database: string; runs: RuleRun[] }) {
  const { t, i18n } = useTranslation();
  const [titles, setTitles] = useState(() => new Map<string, string>());

  useEffect(() => {
    const ids = Array.from(new Set(runs.flatMap(({ row_id }) => (row_id && validRowId(row_id) ? [row_id] : []))));

    if (!ids.length) return;
    const ac = new AbortController();

    // History pages have 25 runs, while mention search returns at most 20 rows.
    const batchSize = 20;

    async function resolve(batch: string[]) {
      try {
        const labels = await searchRowTitles(workspace, database, ac.signal, '', batch);

        if (!ac.signal.aborted) setTitles((previous) => new Map([...previous, ...labels]));
      } catch {
        // A revoked or unavailable row has no label. Never substitute a cached title.
      }
    }

    for (let i = 0; i < ids.length; i += batchSize) void resolve(ids.slice(i, i + batchSize));
    return () => ac.abort();
  }, [workspace, database, runs]);

  return (
    <>
      {runs.map((run) => (
        <div key={run.id} className='border-b border-border-primary py-2'>
          <span>
            {new Date(run.event_observed_at).toLocaleString(toIntlLocale(i18n.language))} ·{' '}
            {t(`databaseAutomation.status.${run.status}`, { defaultValue: run.status })}
          </span>
          {run.row_id && titles.get(run.row_id) && (
            <p className='break-words'>
              {t('databaseAutomation.rowReference', { row: titles.get(run.row_id), ...RAW_INTERPOLATION })}
            </p>
          )}
          <div className='text-sm text-text-secondary'>
            {t('databaseAutomation.runCounts', { attempts: run.attempts, count: run.notified_count })}
            {run.reason && ` · ${reasonText(run.reason, t)}`}
          </div>
        </div>
      ))}
    </>
  );
}
