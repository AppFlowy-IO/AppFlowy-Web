import { parseRecordedPrompt } from './recorded-prompt';

interface Evidence {
  sources: { alias: string; text: string }[];
  mentions?: { ref: string; title?: string }[];
}

const evidence: Evidence = {
  sources: [{ alias: 'M1', text: 'The harbor radio code is Beacon-1.\nIt changes in May.' }],
  mentions: [{ ref: '@P1', title: 'Q3 Plan' }],
};

it('reads the evidence and the question that follows it', () => {
  const text = `Available workspace evidence:\n${JSON.stringify(evidence)}\n\nCurrent question:\n@U1 compare @P1?`;

  expect(parseRecordedPrompt<Evidence>(text)).toEqual({ evidence, question: '@U1 compare @P1?' });
});

it('keeps a question of several lines, and one that quotes the heading, as it was asked', () => {
  const question = 'Two things:\n\nCurrent question:\nwhat does @P1 say?';
  const text = `Available workspace evidence:\n${JSON.stringify(evidence)}\n\nCurrent question:\n${question}`;

  expect(parseRecordedPrompt<Evidence>(text)).toEqual({ evidence, question });
});

it('reads a prompt that holds the question and the evidence in one JSON object', () => {
  const text = JSON.stringify({ question: 'When?', evidence });

  expect(parseRecordedPrompt<Evidence>(text)).toEqual({ question: 'When?', evidence });
});

it('says so when the evidence has no question after it', () => {
  expect(() => parseRecordedPrompt(`Available workspace evidence:\n${JSON.stringify(evidence)}`)).toThrow(
    'no current question'
  );
});
