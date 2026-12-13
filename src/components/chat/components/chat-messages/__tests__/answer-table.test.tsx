import { act, render } from '@testing-library/react';

import { AnswerMd } from '../answer-md';
import { normalizeAnswerTables } from '../answer-tables';

const header = ['| Initiative / Task | Status | Start Date | Key Label |', '| --- | --- | --- | --- |'];
const first = '| INIT-006 · *Simplify database permissions* | **In Progress** | 2026-09-30 | - |';
const tasks = [
  '│ &nbsp;&nbsp;TASK-0100 — Prototype core workflow │ Done │ 2026-09-27 │ $100/hr |',
  '│ &nbsp;&nbsp;TASK-0103 — Build client interface │ **Done** │ 2026-09-21 │ $100/hour |',
  '│ &nbsp;&nbsp;TASK-0113 — Run release checklist │ **In Progress** │ 2026-10-13 │ $100/hr |',
];

function cells(container: HTMLElement) {
  return Array.from(container.querySelectorAll('tr'), (row) => Array.from(row.cells, (cell) => cell.textContent));
}

describe('tables in chat answers', () => {
  it('keeps the mixed separators in one table and the last initiative and its details readable', async () => {
    const answer = [
      ...header,
      first,
      ...tasks,
      '',
      '| INIT-010 · *Refresh the design system*    |',
      '└─────⋯— Prototype core workflow & Build client interface —       └────── Done ⋅ 2026-09-15 – $85/hr',
      '',
      '> Summary:  ',
      '- Work items in total: 1,000.',
    ].join('\n');
    const { container } = render(<AnswerMd mdContent={answer} />);

    await act(async () => undefined);
    expect(cells(container)).toEqual([
      ['Initiative / Task', 'Status', 'Start Date', 'Key Label'],
      ['INIT-006 · Simplify database permissions', 'In Progress', '2026-09-30', '-'],
      ['TASK-0100 — Prototype core workflow', 'Done', '2026-09-27', '$100/hr'],
      ['TASK-0103 — Build client interface', 'Done', '2026-09-21', '$100/hour'],
      ['TASK-0113 — Run release checklist', 'In Progress', '2026-10-13', '$100/hr'],
    ]);
    expect(container.textContent).toContain('INIT-010 · Refresh the design system');
    expect(container.textContent).toContain(
      'Prototype core workflow & Build client interface — Done ⋅ 2026-09-15 – $85/hr'
    );
    expect(container.textContent).toContain('Work items in total: 1,000.');
    expect(container.textContent).not.toMatch(/&nbsp;|[│└─]/);
  });

  it('rebuilds a row split across streaming updates and keeps later citations in the right cell', async () => {
    const start = [...header, first, ''].join('\n') + '\n';
    const { container, rerender } = render(<AnswerMd mdContent={start + '│ &nb'} />);

    await act(async () => undefined);
    const answer = start + '│ &nbsp;Build [R3] │  │ 2026-09-21 │ $100/hr |';

    rerender(<AnswerMd mdContent={answer} />);
    await act(async () => undefined);
    expect(cells(container)[2]).toEqual(['Build [R3]', '—', '2026-09-21', '$100/hr']);
    const source = { metadata: { citation_id: 'R3', id: 'row', name: 'row', source: 'appflowy' }, label: 'Delivery' };

    rerender(<AnswerMd mdContent={answer} sources={[source]} />);
    await act(async () => undefined);
    expect(cells(container)[2]).toEqual(['Build 【Delivery】', '—', '2026-09-21', '$100/hr']);
  });

  it.each(['```', '~~~'])('resumes table repair after a %s code fence with Windows line endings', async (fence) => {
    const example = [fence + 'js', 'const separator = "│";', fence + '  '].join('\r\n');
    const answer = [example, '', ...header, first, ...tasks].join('\r\n');

    expect(normalizeAnswerTables(answer).startsWith(example)).toBe(true);
    const { container } = render(<AnswerMd mdContent={answer} />);

    await act(async () => undefined);
    expect(cells(container)).toHaveLength(5);
    expect(cells(container)[4][0]).toContain('TASK-0113');
  });

  it('preserves code samples, ambiguous text and rows that are still being streamed', () => {
    const example = [...header, first, ...tasks].join('\n');

    for (const original of [
      ['```markdown', example, '```'].join('\n'),
      ['~~~md', example, '~~~'].join('\r\n'),
      example
        .split('\n')
        .map((line) => '    ' + line)
        .join('\n'),
      ['│ &nbsp;not a table │ 2 │ 3 │ 4 │', '└───── tree'].join('\n'),
      [...header, first, '│ &nbsp;still streaming │ Done │'].join('\n'),
      [...header, first, '│ `&nbsp;` │ a │ b │ c │'].join('\n'),
      [...header, first, '| a \\| b | c │ d | e | f |'].join('\n'),
      [...header, first, '| A │ B | Done | Today | $100 |'].join('\n'),
      [...header, first, '', 'Other text', ...tasks].join('\n'),
    ]) {
      expect(normalizeAnswerTables(original)).toBe(original);
    }
  });

  it('leaves two tables apart and only removes padding inside the broken row', () => {
    const start = [...header, first, '', ...header].join('\n');
    const answer = start + '\n| &nbsp;Ship | Done | Today | $100 |\n\nOutside &nbsp;';
    const repaired = normalizeAnswerTables(answer);

    expect(repaired).toBe(answer.replace('&nbsp;Ship', 'Ship'));
    expect(normalizeAnswerTables(repaired)).toBe(repaired);
  });
});
