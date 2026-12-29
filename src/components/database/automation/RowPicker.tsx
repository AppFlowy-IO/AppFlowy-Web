import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { useDatabaseContextOptional, useDatabaseFields } from '@/application/database-yjs';
import { getCell } from '@/application/database-yjs/const';
import { decodeCellToText } from '@/application/database-yjs/decode';
import { usePublishedRowOrders } from '@/application/database-yjs/row-orders-store';
import type { Row } from '@/application/database-yjs/selector';
import { YjsDatabaseKey } from '@/application/types';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

import { AutomationTooltip } from './AutomationTooltip';
import { validRowId } from './model';
import { usePendingRuleField } from './pending-rule-fields';
import { searchRowTitles } from './row-titles';

import type { Item } from './Select';

type Props = {
  workspace: string;
  database: string;
  value: string;
  change: (value: string) => void;
  required: boolean;
  fixed?: boolean;
};

// Only the open view picker subscribes to view orders. A guest editing a
// specific row must never request suggestions for other rows.
export function InvocationRow(props: Props) {
  return props.fixed ? <RowPicker {...props} /> : <ViewRowPicker {...props} />;
}

function ViewRowPicker(props: Props) {
  // Reuse the mounted view's work. Computing a second filtered view here would
  // hydrate and sort the whole database just to suggest a few cached titles.
  const snapshot = usePublishedRowOrders();

  return <RowPicker {...props} rows={snapshot?.published ? snapshot.rows : undefined} />;
}

function useRowSearch(workspace: string, database: string, id: string, query: string, open: boolean) {
  const [result, setResult] = useState<{ key: string; items: Item[]; failed?: boolean }>();
  const key = JSON.stringify([workspace, database, id, query]);

  useEffect(() => {
    if ((!open && !id) || !database) return;
    const ac = new AbortController();

    async function search() {
      try {
        const items = await searchRowTitles(workspace, database, ac.signal, query, id ? [id] : undefined);

        if (!ac.signal.aborted) setResult({ key, items: Array.from(items, ([id, name]) => ({ id, name })) });
      } catch {
        if (!ac.signal.aborted) setResult({ key, items: [], failed: true });
      }
    }

    const timer = setTimeout(() => void search(), query ? 200 : 0);

    return () => {
      clearTimeout(timer);
      ac.abort();
    };
  }, [workspace, database, open, id, query, key]);
  return result?.key === key ? result : undefined;
}

export function RowPicker({ workspace, database, value, change, required, fixed, rows }: Props & { rows?: Row[] }) {
  const { t } = useTranslation();
  const list = useId();
  const input = useRef<HTMLInputElement>(null);
  const context = useDatabaseContextOptional();
  const fields = useDatabaseFields();
  // The owning form stores a row ID, never a partial search. An empty
  // draft means the list is open with all rows, undefined means dismissed.
  const [draft, setDraft] = useState<string>();
  // A title that was typed in an empty field and left without a choice. It stays, so that no form is saved without the row.
  const [rest, setRest] = useState('');
  const [touched, setTouched] = useState(false);
  const [active, setActive] = useState('');
  const [chosen, setChosen] = useState<Item>();
  const selected = validRowId(value) ? value.toLowerCase() : '';
  const open = draft !== undefined;
  const id = open ? '' : selected;
  const query = draft?.trim() ?? '';

  usePendingRuleField(!selected && !!(query || rest));
  const result = useRowSearch(workspace, database, id, query, open);
  // Bound local reads even for a 100k-row view. The permission-filtered
  // search endpoint handles matches beyond the cached window.
  const options = useMemo(() => {
    const items = new Map(result?.items.map((item) => [item.id, item.name]));
    const primary = fields && Array.from(fields.values()).find((field) => field.get(YjsDatabaseKey.is_primary));
    const primaryId = primary?.get(YjsDatabaseKey.id);
    const needle = query.toLocaleLowerCase();
    const local = rows?.slice(0, 50) || [];

    // An arbitrary pasted ID must not reveal a title from an unrelated
    // cached document. Wait for the scoped lookup for non-visible IDs.
    if (id && !fixed && !local.some((row) => row.id === id && !row.is_deleted)) {
      if (!items.has(id)) items.set(id, '');
      return Array.from(items, ([id, name]) => ({ id, name }));
    }

    for (const row of id ? [{ id, is_deleted: false }] : local) {
      if (!row.id || row.is_deleted || items.has(row.id)) continue;
      if (items.size >= 50) break;
      const prefix = row.id.toLowerCase().startsWith(needle);

      const doc = context?.rowMap?.[row.id] ?? context?.peekRowDocFromSeed?.(row.id);
      const cell = doc && primaryId && getCell(row.id, primaryId, { [row.id]: doc });
      const name = cell && primary ? decodeCellToText(cell, primary) : '';

      if (prefix || name.toLocaleLowerCase().includes(needle)) items.set(row.id, name);
    }

    return Array.from(items, ([id, name]) => ({ id, name }));
  }, [context, fields, rows, result, id, query, fixed]);
  const selectedName = id && ((chosen?.id === id && chosen.name) || options.find((o) => o.id === id)?.name);
  const [clipped, setClipped] = useState(false);

  useEffect(() => {
    const field = input.current;

    if (!field || !selectedName) return;
    const measure = () => setClipped(field.scrollWidth > field.clientWidth);

    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);

    observer.observe(field);
    return () => observer.disconnect();
  }, [selectedName]);

  const highlighted = options.findIndex((o) => o.id === active);
  const invalid = !selected && (!!value || (!!rest && !open) || (required && touched));
  const dismiss = (unfinished = '') => {
    setDraft(undefined);
    setActive('');
    setRest(unfinished);
  };

  const choose = (item: Item) => {
    change(item.id);
    setChosen(item);
    dismiss();
  };

  const search = (text: string) => {
    if (selectedName) setChosen({ id: selected, name: selectedName });
    setActive('');
    setDraft(text);
  };

  return (
    <div className='flex min-w-0 flex-col gap-1'>
      <div className='flex min-w-0 items-end gap-1'>
        <label className='flex min-w-0 flex-1 flex-col gap-1'>
          {t(required ? 'databaseAutomation.rowLabel' : 'databaseAutomation.optionalRowLabel')}
          <AutomationTooltip label={clipped && selectedName ? selectedName : ''}>
            <Input
              ref={input}
              required={required}
              readOnly={fixed}
              placeholder={t('databaseAutomation.searchRow')}
              value={draft ?? (selectedName || value || rest)}
              data-row-id={selected}
              variant={invalid ? 'destructive' : 'default'}
              aria-invalid={invalid}
              {...(invalid && { 'aria-describedby': list + '-error' })}
              role={fixed ? undefined : 'combobox'}
              aria-expanded={fixed ? undefined : open}
              aria-controls={open ? list : undefined}
              aria-autocomplete={fixed ? undefined : 'list'}
              aria-activedescendant={open && highlighted >= 0 ? list + highlighted : undefined}
              onFocus={(e) => {
                if (fixed) return;
                if (!selected) search(rest);
                e.target.select();
              }}
              onClick={() => !fixed && !open && search('')}
              onBlur={() => {
                if (fixed) return;
                setTouched(true);
                dismiss(selected ? '' : query);
              }}
              onChange={(e) => {
                if (fixed) return;
                const next = e.target.value;

                if (validRowId(next)) {
                  choose({ id: next.toLowerCase(), name: '' });
                } else {
                  search(next);
                }
              }}
              onKeyDown={(e) => {
                if (fixed || e.nativeEvent.isComposing) return;
                if (e.key === 'Escape' && open) {
                  e.stopPropagation();
                  e.preventDefault();
                  dismiss();
                } else if (e.key === 'Enter' && open) {
                  // Never submit the old row while the user is searching for another.
                  e.preventDefault();
                  if (highlighted >= 0) choose(options[highlighted]);
                } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                  e.preventDefault();
                  if (!open) search('');
                  if (!options.length) return;
                  const index =
                    e.key === 'ArrowDown' ? Math.min(highlighted + 1, options.length - 1) : Math.max(0, highlighted - 1);

                  setActive(options[index].id);
                  document.getElementById(list + index)?.scrollIntoView?.({ block: 'nearest' });
                }
              }}
            />
          </AutomationTooltip>
        </label>
        {!required && !fixed && value && (
          <Button
            type='button'
            variant='ghost'
            size='sm'
            onClick={() => {
              input.current?.focus();
              choose({ id: '', name: '' });
            }}
          >
            {t('button.clear')}
          </Button>
        )}
      </div>
      {open && (
        <div
          role='listbox'
          id={list}
          className='max-h-40 overflow-auto rounded-400 border border-border-primary bg-surface-layer-04 p-1'
        >
          {options.map((item, i) => (
            <AutomationTooltip
              key={item.id}
              label={item.name || t('databaseAutomation.untitledRow')}
              active={active === item.id}
            >
              <div
                role='option'
                id={list + i}
                data-row-id={item.id}
                aria-selected={item.id === selected}
                className={`flex cursor-pointer items-center justify-between gap-2 rounded-200 px-2 py-1.5 hover:bg-fill-content-hover aria-selected:bg-fill-theme-select ${
                  active === item.id
                    ? 'bg-fill-content-hover outline outline-2 -outline-offset-2 outline-border-theme-thick'
                    : ''
                }`}
                onMouseMove={() => active && setActive('')}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => choose(item)}
              >
                <span className='truncate'>{item.name || t('databaseAutomation.untitledRow')}</span>
                <span className='text-xs text-text-secondary'>{item.id.slice(0, 8)}</span>
              </div>
            </AutomationTooltip>
          ))}
          {!options.length && (
            <p className='p-2 text-xs text-text-secondary'>
              {t(
                !result
                  ? 'databaseAutomation.loading'
                  : result.failed
                  ? 'databaseAutomation.rowSearchError'
                  : 'databaseAutomation.noMatchingRows'
              )}
            </p>
          )}
        </div>
      )}
      {invalid && (
        <p id={list + '-error'} className='text-xs text-text-error'>
          {t('databaseAutomation.selectRow')}
        </p>
      )}
    </div>
  );
}
