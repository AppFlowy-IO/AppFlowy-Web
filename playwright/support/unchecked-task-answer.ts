// This is an English fixture. Check affirmative clauses separately so "completed, but not done" fails.
const incompleteStatements = [
  /\b(?:unchecked|incomplete|unfinished|pending|outstanding|in progress)\b/g,
  /\b(?:still|remains|is) open\b/g,
  /\bnot (?:yet )?(?:been )?(?:(?:marked|confirmed|recorded|shown|set) (?:as |to )?)?(?:done|complete(?:d)?|finished|checked|selected)\b/g,
  /\b(?:done|completed?|checked)(?: field| checkbox)?(?: is| remains)?\s*[:=]?\s*(?:false|no)\b/g,
];

const completeStatements = [
  /\b(?:marked|recorded|confirmed|shown|listed|set|is|was|been|already)\s+(?:as |to )?(?:done|complete(?:d)?|finished|checked)\b/,
  /\b(?:done|checked)(?: field| checkbox)?(?: is)?\s*[:=]?\s*(?:true|yes)\b/,
  /\bstatus\s*[:=]\s*(?:done|complete(?:d)?|finished)\b/,
];

export function reportsUncheckedTask(answer: string): boolean {
  const text = answer.toLowerCase().replace(/[’‘]/g, "'").replace(/n't\b/g, ' not').replace(/[*_"'“”]/g, '');
  const remainder = incompleteStatements.reduce((remaining, pattern) => remaining.replace(pattern, ' '), text);

  return remainder !== text && !completeStatements.some((pattern) => pattern.test(remainder));
}
