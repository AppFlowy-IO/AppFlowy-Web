import { resolveCitationMarkdown } from '@/components/chat/components/chat-messages/citation-markdown';
import type { ResolvedMessageSource } from '@/components/chat/components/chat-messages/message-sources';

function source(citationId: string | undefined, label: string): ResolvedMessageSource {
  return {
    metadata: {
      citation_id: citationId,
      id: citationId || label,
      name: label,
      source: 'appflowy',
    },
    label,
  };
}

describe('citation markdown', () => {
  it('replaces single, adjacent, and doubled citation markers with source names', () => {
    const markdown = 'First claim [W1][A2].\n\n[[W1]]';

    expect(resolveCitationMarkdown(markdown, [source('W1', 'Kanban Guide'), source('A2', 'Workflow Policies')])).toBe(
      'First claim 【Kanban Guide】【Workflow Policies】.\n\n【Kanban Guide】'
    );
  });

  it('matches complete citation IDs and leaves unknown markers unchanged', () => {
    const markdown = '[W1] [W10] [W2]';

    expect(resolveCitationMarkdown(markdown, [source('W1', 'First source'), source('W10', 'Tenth source')])).toBe(
      '【First source】 【Tenth source】 [W2]'
    );
  });

  it('resolves the saved S: variant only for known citations and collapses adjacent repeats', () => {
    const sources = [source('M18', 'Delivery Control Room'), source('M1', 'Project plan')];
    const answer = 'An **at-risk initiative** [M18] **[Delivery Control Room]**.\n\nCitations: [M18][S:M18]';

    expect(resolveCitationMarkdown(answer, sources)).toBe(
      'An **at-risk initiative** 【Delivery Control Room】 **[Delivery Control Room]**.\n\nCitations: 【Delivery Control Room】'
    );
    expect(resolveCitationMarkdown('[S:M18][M18][S:M1] and [S:M18]', sources)).toBe(
      '【Delivery Control Room】【Project plan】 and 【Delivery Control Room】'
    );
    const literal = '[S:M180] [S:M2] [S: M18] [S:M1,M18] [s:M18] [Delivery Control Room]';

    expect(resolveCitationMarkdown(literal, sources)).toBe(literal);
    const unused = source('M18', 'Delivery Control Room');

    unused.metadata.cited = false;
    expect(resolveCitationMarkdown('[S:M18]', [unused])).toBe('[S:M18]');
  });

  it('preserves prefixed aliases in links, escaped text and code examples', () => {
    const literal = [
      '[S:M18](https://example.test) [link][S:M18] [S:M18][link]',
      '[S:M18]: https://example.test',
      '\\[S:M18] `[S:M18]`',
      '```text', '[M18][S:M18]', '```',
    ].join('\n');

    expect(resolveCitationMarkdown(literal, [source('M18', 'Delivery Control Room')])).toBe(literal);
  });

  it('labels grouped row citations once per database inside a Markdown table', () => {
    const row = (id: string, database: string, view: string, name: string) => ({
      ...source(id, `Row ${id}`),
      metadata: { ...source(id, name).metadata, database_id: database, database_view_id: view, database_row_id: id },
      viewName: name, containerId: database,
    });
    const rows = [
      row('R1', 'staff', 'grid', 'Employees'), row('R10', 'staff', 'linked-grid', 'Employees'),
      row('T1R2', 'vendors', 'view-b', 'Contractors'),
    ];
    const table = '| Status | Count |\n| --- | --- |\n| Active | 3 [R10, R1][T1R2] |';

    expect(resolveCitationMarkdown(table, rows)).toBe(table.replace('[R10, R1][T1R2]', '【Employees】【Contractors】'));
    expect(resolveCitationMarkdown('[R1][S:R1]', rows)).toBe('【Row R1】');
    const literal = '`[R1,R10]` and [R1,R10](https://example.com) and [R1,R99]';

    expect(resolveCitationMarkdown(literal, rows)).toBe(literal);
  });

  it('does not replace citation examples inside inline or block code', () => {
    const markdown = ['Use [A1].', '', '`[A1]` and ``[A1]``', '', '```text', '[A1]', '```', '', '    [A1]'].join('\n');

    expect(resolveCitationMarkdown(markdown, [source('A1', 'Getting Started')])).toBe(
      ['Use 【Getting Started】.', '', '`[A1]` and ``[A1]``', '', '```text', '[A1]', '```', '', '    [A1]'].join('\n')
    );
  });

  it('resolves citations after a Windows code fence and keeps the example and line endings intact', () => {
    const example = '~~~text\r\n[A1]\r\n~~~\r\n';

    expect(resolveCitationMarkdown(example + '[A1]', [source('A1', 'Guide')])).toBe(example + '【Guide】');
  });

  it('neutralizes markdown control characters in untrusted source titles', () => {
    const label = 'Guide [draft](url) *one* _two_ `code` {x}|y\\z';

    expect(resolveCitationMarkdown('[W1]', [source('W1', label)])).toBe(
      '【Guide ［draft］（url） ∗one∗ ＿two＿ ˋcodeˋ ｛x｝｜y＼z】'
    );
  });

  it('returns the original markdown when no citation metadata is available', () => {
    expect(resolveCitationMarkdown('Keep [W1].', [source(undefined, 'No citation')])).toBe('Keep [W1].');
    expect(resolveCitationMarkdown('Keep [W1].', [])).toBe('Keep [W1].');
  });
});
