import { createContext } from 'react';

// Scope the action to this block. Nested databases and row peeks can render
// their own Add view menu below the same provider.
export const LinkDatabaseContext = createContext<{ viewId: string; open: () => void } | undefined>(undefined);
