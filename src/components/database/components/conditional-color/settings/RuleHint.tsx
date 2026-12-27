export function RuleHint({ children, testId }: { children: string; testId?: string }) {
  return (
    <p className='px-2 py-1 text-xs text-text-secondary' data-testid={testId}>
      {children}
    </p>
  );
}
