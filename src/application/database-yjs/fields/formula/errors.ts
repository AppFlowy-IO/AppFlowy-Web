/** Source position of a token or node, 1-based like Notion's `[line, column]` hint. */
export interface SourcePosition {
  offset: number;
  line: number;
  column: number;
}

// Compiled formulas can outlive a language switch. Carry the original error
// and its arguments to the UI, without translating or parsing cached text.
export interface FormulaIssue {
  key: string;
  message: string;
  args?: Record<string, string | number>;
  position?: SourcePosition;
  cause?: FormulaIssue;
}

function withPosition(text: string, position?: SourcePosition): string {
  return position ? `${text} [${position.line},${position.column}]` : text;
}

type Translate = (key: string, options: Record<string, unknown>) => string;

export function formatFormulaIssue(issue: FormulaIssue, t: Translate): string {
  const text = t(issue.key, {
    defaultValue: issue.message,
    ...issue.args,
    ...(issue.cause && { reason: formatFormulaIssue(issue.cause, t) }),
    interpolation: { escapeValue: false },
  });

  return withPosition(text, issue.position);
}

export class FormulaError extends Error {
  readonly position?: SourcePosition;
  readonly issue?: FormulaIssue;
  /** Unresolved prop() argument, preserved through dependent formula errors. */
  readonly missingPropertyRef?: string;

  constructor(message: string | FormulaIssue, position?: SourcePosition, missingPropertyRef?: string) {
    super(typeof message === 'string' ? message : message.message);
    if (typeof message !== 'string') this.issue = { ...message, position };
    this.name = 'FormulaError';
    this.position = position;
    this.missingPropertyRef = missingPropertyRef;
  }

  /** "Unknown function foo. [1,4]" */
  get displayMessage(): string {
    return withPosition(this.message, this.position);
  }
}

export function unknownRelatedProperty(ref: string, position: SourcePosition) {
  return new FormulaError(
    {
      key: 'grid.formula.related.unknownProperty',
      message: `Unknown property "${ref}" on the related page`,
      args: { ref },
    },
    position
  );
}

export function isFormulaError(error: unknown): error is FormulaError {
  return error instanceof FormulaError;
}
