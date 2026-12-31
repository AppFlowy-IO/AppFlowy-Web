import { createContext, type RefObject } from 'react';

// Workspace controls can sit above the layout which owns the active row.
type GuardRef = RefObject<() => Promise<boolean>> | null;
export const RowPeekGuardRefContext = createContext<GuardRef>(null);

export async function canLeaveRowPeek(guard: GuardRef) {
  const prepare = guard?.current;

  return !prepare || ((await prepare()) && guard?.current === prepare);
}

// An aggregate may filter out the source while one of its editors is open.
// A temporary access check hides its portal without destroying the draft.
export const RowPeekHostContext = createContext<{
  retain: () => () => void;
  suspended: boolean;
} | null>(null);
