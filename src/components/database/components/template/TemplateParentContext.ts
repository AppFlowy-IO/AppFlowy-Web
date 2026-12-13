import { createContext } from 'react';
import type { Doc } from 'yjs';

import type { TemplateParent } from '@/application/database-yjs/template/schedule';

export const TemplateParentContext = createContext<
  (TemplateParent & { changed: () => void; loaded: (doc: Doc) => void }) | null
>(null);
