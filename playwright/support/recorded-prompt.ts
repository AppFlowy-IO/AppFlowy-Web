/**
 * The question and the workspace evidence of a prompt that the AI service sent a model, as the
 * model recorder keeps it.
 *
 * The service puts the evidence first and the question after it, so that the question is the last
 * thing the model reads:
 *
 *   Available workspace evidence:
 *   {"sources":[...],...}
 *
 *   Current question:
 *   @U1 compare @P1 with @P2?
 *
 * A service from before that change sent both in one JSON object, `{"question":…,"evidence":…}`.
 */
const EVIDENCE_HEADING = 'Available workspace evidence:\n';
const QUESTION_HEADING = '\n\nCurrent question:\n';

export interface RecordedPrompt<Evidence> {
  question: string;
  evidence: Evidence;
}

/** Reads the text of the prompt's last user message, in either form. */
export function parseRecordedPrompt<Evidence>(text: string): RecordedPrompt<Evidence> {
  if (!text.startsWith(EVIDENCE_HEADING)) return JSON.parse(text || '{}') as RecordedPrompt<Evidence>;
  const framed = text.slice(EVIDENCE_HEADING.length);
  // The evidence is one line of JSON, which writes a line break inside a string as "\n". So the
  // first heading is the one after it, even when the question quotes the heading itself.
  const end = framed.indexOf(QUESTION_HEADING);

  if (end < 0) throw new Error('The prompt gives workspace evidence, and no current question after it');
  return {
    evidence: JSON.parse(framed.slice(0, end)) as Evidence,
    question: framed.slice(end + QUESTION_HEADING.length),
  };
}
