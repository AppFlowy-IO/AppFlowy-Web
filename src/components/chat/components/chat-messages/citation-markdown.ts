import { mapMarkdownLines } from './markdown-lines';

import type { ResolvedMessageSource } from './message-sources';

const MARKDOWN_CONTROL_CHARACTERS: Record<string, string> = {
  '\\': '＼',
  '`': 'ˋ',
  '*': '∗',
  _: '＿',
  '[': '［',
  ']': '］',
  '(': '（',
  ')': '）',
  '{': '｛',
  '}': '｝',
  '|': '｜',
};

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function formatCitationLabel(label: string): string {
  const normalized = label
    .trim()
    .replace(/\s+/g, ' ')
    .replace(/[\\`*_(){}|[\]]/g, (character) => MARKDOWN_CONTROL_CHARACTERS[character] || character);

  return `【${normalized}】`;
}

function isEscaped(value: string, index: number): boolean {
  let slashCount = 0;

  for (let cursor = index - 1; cursor >= 0 && value[cursor] === '\\'; cursor -= 1) {
    slashCount += 1;
  }

  return slashCount % 2 === 1;
}

function replaceOutsideInlineCode(value: string, replaceText: (text: string) => string): string {
  let output = '';
  let segmentStart = 0;
  let delimiterLength = 0;
  let cursor = 0;

  while (cursor < value.length) {
    if (value[cursor] !== '`' || isEscaped(value, cursor)) {
      cursor += 1;
      continue;
    }

    let runEnd = cursor + 1;

    while (runEnd < value.length && value[runEnd] === '`') {
      runEnd += 1;
    }

    const runLength = runEnd - cursor;

    if (delimiterLength === 0) {
      output += replaceText(value.slice(segmentStart, cursor));
      output += value.slice(cursor, runEnd);
      delimiterLength = runLength;
      segmentStart = runEnd;
    } else if (runLength === delimiterLength) {
      output += value.slice(segmentStart, runEnd);
      delimiterLength = 0;
      segmentStart = runEnd;
    }

    cursor = runEnd;
  }

  output += delimiterLength === 0 ? replaceText(value.slice(segmentStart)) : value.slice(segmentStart);

  return output;
}

export function resolveCitationMarkdown(markdown: string, sources: ResolvedMessageSource[]): string {
  if (!markdown || sources.length === 0) return markdown;

  const byId = new Map<string, ResolvedMessageSource>();

  sources.forEach((source) => {
    const citationId = source.metadata.citation_id?.trim();

    if (citationId && source.metadata.cited !== false && !byId.has(citationId)) {
      byId.set(citationId, source);
    }
  });

  if (byId.size === 0) return markdown;

  const ids = Array.from(byId.keys()).sort((a, b) => b.length - a.length).map(escapeRegExp).join('|');
  const marker = `\\[\\[?(?:${ids})(?:[ \\t]*,[ \\t]*(?:${ids}))*\\]\\]?`;
  // Some saved answers repeat [M18] as [S:M18]. Only the full, known alias can
  // take this alternate spelling. Keep unknown labels and reference links intact.
  const citations = new RegExp(`(?:${marker}|\\[S:(?:${ids})\\])+`, 'g');
  const citationIds = new RegExp(`(?:S:)?(${ids})`, 'g');

  const replaceCitations = (text: string) =>
    text.replace(citations, (match: string, offset: number) => {
      const next = text[offset + match.length];

      if (isEscaped(text, offset) || next === '(') return match;
      if (match.includes('[S:') && (
        text[offset - 1] === ']' || next === '[' || (next === ':' && !text.slice(0, offset).trim())
      )) return match;

      const aliases = new Set(Array.from(match.matchAll(citationIds), ([, id]) => id));
      const labels = new Map<string, string>();

      for (const alias of aliases) {
        const source = byId.get(alias)!;
        // The source menu keeps each cited row's route, including rows reached through another tab.
        const view = aliases.size > 1 && source.viewName && source.metadata.database_view_id;
        const key = view ? source.containerId || view : `alias:${alias}`;

        labels.set(key, formatCitationLabel((view && source.viewName) || source.label || alias));
      }

      return Array.from(labels.values()).join('');
    });

  return mapMarkdownLines(markdown, (line) => replaceOutsideInlineCode(line, replaceCitations));
}

/** Removes the source names that resolveCitationMarkdown adds to an answer. */
export function removeCitationLabels(text: string, sources: ResolvedMessageSource[]): string {
  return sources
    .flatMap(({ label, viewName, metadata }) => [label || metadata.citation_id, viewName])
    .reduce<string>(
      (rest, name) => (name ? rest.replace(new RegExp(`\\s*${escapeRegExp(formatCitationLabel(name))}`, 'g'), '') : rest),
      text
    );
}
