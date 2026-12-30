import { createContext, type MutableRefObject } from 'react';

import type { Path } from 'slate';

// A displayed property and its editor have separate Slate instances. Hand off the
// clicked run, including its date, so a different run cannot open on mount.
export type PendingDate = { path: Path; date: string };
export const CellMentionContext = createContext<{
  pending?: MutableRefObject<PendingDate | null>;
  edit?: () => void;
} | null>(null);
