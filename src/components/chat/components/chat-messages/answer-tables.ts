import { mapMarkdownLines } from './markdown-lines';

// A generated answer sometimes switches from Markdown pipes to box drawing mid-table.
// Only repair complete rows under a matching header. Never guess how prose splits into cells.
function cells(line: string) {
  const text = line.trim();

  if (!/^[|│].*[|│]$/.test(text) || /^(?: {4}|\t)/.test(line) || /[\\`]/.test(text)) return [];

  return text
    .slice(1, -1)
    .split(/[|│]/)
    .map((cell) => cell.trim());
}

function headerWidth(header: string, separator: string) {
  if (!/^ {0,3}\|[\s:|-]+\|\s*$/.test(separator)) return 0;

  const rules = cells(separator);

  return rules.length >= 2 && rules.every((rule) => /^:?-+:?$/.test(rule)) && cells(header).length === rules.length
    ? rules.length
    : 0;
}

// With a missing divider cell the editor can put a score under Salary and lose
// the rest of the row. Only flatten a run of short, pipe-terminated fragments.
// A complete row, a link or an unfinished line leaves the whole block alone.
function tableFragments(lines: readonly string[], index: number) {
  const divider = lines[index + 1] || '';

  if (!/\|[ \t]*\|/.test(divider)) return;
  const rules = cells(divider);

  if (rules.filter(Boolean).length < 2 || !rules.every((rule) => !rule || /^:?-+:?$/.test(rule))) return;
  const titles = cells(lines[index]);

  if (titles.length !== rules.length || titles.includes('') || /\]\(|\]\[/.test(lines[index])) return;
  const parts = [titles.join(' · ')];
  let end = index + 2;

  while (lines[end]?.trim()) {
    const line = lines[end];

    if (/^(?: {4}|\t| {0,3}~~~)|[\\`│]|\]\(|\]\[/.test(line)) return;
    const values = line.trim().split('|');

    if (values.pop() !== '' || values.length >= titles.length || values.some((value) => !value.trim())) return;
    parts.push(values.map((value) => value.trim()).join(' · '));
    end++;
  }

  // Keep the headings and at least two fragments as separate paragraphs so
  // inline formatting and citation resolution still apply on each line.
  if (parts.length < 3) return;

  return { end, text: parts.join(divider.endsWith('\r') ? '\r\n\r\n' : '\n\n') };
}

/** Recover malformed model tables for the read-only answer editor. The stored reply stays intact. */
export function normalizeAnswerTables(markdown: string): string {
  if (!markdown.includes('|') || !/│|└─|&nbsp;|\|[ \t]*\|/.test(markdown)) return markdown;

  let width = 0;
  let lastRow = -2;
  let detail = -1;
  let skipUntil = -1;

  return mapMarkdownLines(markdown, (line, index, lines) => {
    if (index < skipUntil) return null;
    const fragments = tableFragments(lines, index);

    if (fragments) {
      width = 0;
      skipUntil = fragments.end;
      return fragments.text;
    }

    if (index === detail) {
      const text = line
        .split(/└─+[⋯…]?—?/)
        .map((part) => part.trim())
        .filter(Boolean);

      return '- ' + text.join(' ');
    }

    const columns = headerWidth(lines[index - 1] || '', line);

    if (columns) {
      width = columns;
      lastRow = index;
      return line;
    }

    if (!width || index > lastRow + 2) return line;

    const next = lines[index + 1] || '';

    if (index === lastRow + 2) {
      // The editor silently drops a standalone | heading | before a tree diagram.
      // Keep that pair as text rather than inventing values for the other columns.
      const heading = cells(line);

      if (!lines[index - 1].trim() && heading.length === 1 && heading[0] && /^ {0,3}└─/.test(next)) {
        detail = index + 1;
        return heading[0];
      }

      return line;
    }

    if (!line.trim()) {
      // A stray blank ends the editor's table. A second header starts a separate table.
      if (/│|&nbsp;/.test(next) && cells(next).length === width && !headerWidth(next, lines[index + 2] || '')) {
        lastRow = index;
        return null;
      }

      return line;
    }

    const row = cells(line);

    if (row.length !== width) return line;
    lastRow = index;

    if (!/│|&nbsp;/.test(line)) return line;

    // The editor discards empty cells, which would shift all following values left.
    const values = row.map((value) => value.replace(/^(?:&nbsp;\s*)+/, '') || '—');

    return `| ${values.join(' | ')} |`;
  });
}
