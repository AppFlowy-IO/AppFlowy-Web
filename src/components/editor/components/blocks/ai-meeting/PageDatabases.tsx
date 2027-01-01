import { createContext, type ReactNode, useCallback, useContext, useLayoutEffect, useState } from 'react';

import {
  DatabaseViewLayout, type YDatabaseView, type YDatabaseViews, YjsDatabaseKey,
} from '@/application/types';

// Only these tab layouts expose saved rows to the database evidence reader.
const EVA_TAB_LAYOUTS = new Set([
  DatabaseViewLayout.Grid,
  DatabaseViewLayout.Board,
  DatabaseViewLayout.List,
  DatabaseViewLayout.Gallery,
  DatabaseViewLayout.Feed,
]);

export function isEvaDatabaseTab(tab: YDatabaseView) {
  return !tab.get(YjsDatabaseKey.is_inline) && !tab.get(YjsDatabaseKey.dashboard_owner) &&
    EVA_TAB_LAYOUTS.has(Number(tab.get(YjsDatabaseKey.layout)));
}

export interface PageDatabaseTab {
  workspaceId: string;
  viewId: string;
  title: string;
}

export const PageDatabaseTabs = createContext<readonly PageDatabaseTab[]>([]);
const RegisterTab = createContext<((tab: PageDatabaseTab) => () => void) | null>(null);

// Each editor (including a row peek) owns its own set of mounted readable tabs.
// Never collect their cells, look up hidden tabs, or share tabs between editors.
export function PageDatabaseProvider({ children }: { children: ReactNode }) {
  const [tabs, setTabs] = useState<PageDatabaseTab[]>([]);
  const register = useCallback((tab: PageDatabaseTab) => {
    setTabs((current) => [...current, tab]);
    return () => setTabs((current) => current.filter((item) => item !== tab));
  }, []);

  return (
    <RegisterTab.Provider value={register}>
      <PageDatabaseTabs.Provider value={tabs}>{children}</PageDatabaseTabs.Provider>
    </RegisterTab.Provider>
  );
}

// The editor confirms the source permission. DatabaseTabs supplies the actual
// visible name, which can differ from the database collab after a desktop rename.
export const ReadableEmbeddedTab = createContext<string | undefined>(undefined);

export function useEmbeddedDatabaseTab(
  workspaceId: string, views: YDatabaseViews | undefined, viewId?: string, nameOverride?: string
) {
  const register = useContext(RegisterTab);
  const readableViewId = useContext(ReadableEmbeddedTab);

  useLayoutEffect(() => {
    if (!register || !views || !viewId || viewId !== readableViewId) return;
    let unregister: (() => void) | undefined;
    const sync = () => {
      unregister?.();
      const tab = views.get(viewId);
      const title = nameOverride?.trim() || tab?.get(YjsDatabaseKey.name);

      unregister = tab && isEvaDatabaseTab(tab) && typeof title === 'string' && title.trim()
        ? register({ workspaceId, viewId, title }) : undefined;
    };

    // Replacing a tab or changing its filters/sort invalidates an in-flight
    // answer even if the tab has the same ID and display name.
    const changed: Parameters<typeof views.observeDeep>[0] = (events) => {
      if (events.some((event) => event.path[0] === viewId ||
        (!event.path.length && event.changes.keys.has(viewId)))) sync();
    };

    sync();
    views.observeDeep(changed);
    return () => {
      views.unobserveDeep(changed);
      unregister?.();
    };
  }, [register, workspaceId, views, viewId, readableViewId, nameOverride]);
}

function normalize(text: string) {
  return text.normalize('NFKC').toLowerCase().trim().replace(/\s+/g, ' ');
}

// A typo may swap two adjacent letters in a longer word, but must leave
// several other words intact. Do not fuzzy-match short titles or numbers.
function oneTransposition(words: string[], title: string, candidate: string) {
  if (title.length < 20 || words.length < 4) return false;
  let index = 0;

  while (index < title.length && candidate[index] === title[index]) index++;
  if (!/^[a-z]{2}$/.test(title.slice(index, index + 2)) || title[index] !== candidate[index + 1] ||
    title[index + 1] !== candidate[index] || title.slice(index + 2) !== candidate.slice(index + 2)) return false;
  for (const word of words) {
    if (index < word.length) return word.length >= 4 && index + 1 < word.length;
    index -= word.length;
  }

  return false;
}

const databaseLabel = /^(?:table|view|database|grid|tab)$/;

interface Token {
  text: string;
  start: number;
  end: number;
}

function titleSpan(title: string, tokens: Token[]) {
  const words = normalize(title).split(' ');
  const compact = words.join('');
  const distinctive = words.length >= 2 && compact.length >= 12;

  // Keep punctuation and word boundaries at both ends. Inside the title the
  // user can type one word as two (e.g. "on boarding") or vice versa.
  for (let start = 0; start < tokens.length; start++) {
    let end = start;
    let candidate = '';

    while (end < tokens.length && candidate.length < compact.length) candidate += tokens[end++].text;
    if (candidate.length !== compact.length) continue;
    if (candidate !== compact && !oneTransposition(words, compact, candidate)) continue;

    const before = tokens[start - 1]?.text;
    const after = tokens[end]?.text;
    const quoted = /^["“‘']$/.test(before) && /^["”’']$/.test(after);

    if (!distinctive && !quoted && !databaseLabel.test(before) && !databaseLabel.test(after)) continue;
    let first = quoted ? start - 1 : start;
    let last = quoted ? end : end - 1;

    if (databaseLabel.test(tokens[first - 1]?.text)) first--;
    if (databaseLabel.test(tokens[last + 1]?.text)) last++;
    if (tokens[first - 1]?.text === 'the') first--;
    return { start: tokens[first].start, end: tokens[last].end };
  }
}

// Routing is deliberately narrower than the page agent. Only a read referring
// to a unique, displayed title may leave the page's saved conversation.
const read = /^(?:(?:can|could|would|will) you )?(?:please )?(?:summari[sz]e|describe|explain|analy[sz]e|show|list|count|find|give|tell|what|which|who|where|when|why|how|is|are|does|do|summary|overview)\b/;
const leadingScope = /^(?:in|on|within|from|for|using|about|regarding|based on|according to|looking at)$/;
const write = /\b(?:add|append|archive|assign|change|clear|copy|create|delete|draft|duplicate|edit|export|insert|invite|make|move|overwrite|post|publish|remove|rename|replace|save|send|set|share|trash|update|write)\b/;

export function resolvePageDatabase(question: string, tabs: readonly PageDatabaseTab[], workspaceId: string) {
  if (!tabs.length) return;
  const text = normalize(question);

  if (write.test(text)) return;
  // Match normalized tokens, but splice the original string. Case folding and
  // Unicode normalization can change lengths, including before the title.
  const tokens: Token[] = [];

  for (const match of question.matchAll(/[\p{L}\p{M}\p{N}_]+|[^\s]/gu)) {
    if (match.index === undefined) return;
    tokens.push({ text: normalize(match[0]), start: match.index, end: match.index + match[0].length });
  }

  let target: { tab: PageDatabaseTab; question: string } | undefined;

  for (const tab of tabs) {
    if (tab.workspaceId !== workspaceId) continue;
    const span = titleSpan(tab.title, tokens);

    if (!span) continue;
    if (target) return;
    if (!read.test(text)) {
      // "In <view>, what …" puts the question after the title. Only skip a
      // complete scope phrase, so a later question cannot mask another intent.
      const prefix = normalize(question.slice(0, span.start));
      const body = normalize(question.slice(span.end)).replace(/^[,:;–—-]\s*/, '');

      if (!leadingScope.test(prefix) || !read.test(body)) return;
    }

    // The server applies the saved view. Passing its name to the model can
    // cause it to invent a second filter, sort or required column.
    target = { tab, question: question.slice(0, span.start) + 'this view' + question.slice(span.end) };
  }

  return target;
}
