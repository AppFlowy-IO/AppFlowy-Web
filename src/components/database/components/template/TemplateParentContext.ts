import { createContext } from 'react';
import type { TemplateDraft } from '@/application/database-yjs/template/draft';

import type { TemplateParent } from '@/application/database-yjs/template/schedule';

export const TemplateParentContext = createContext<
  (TemplateParent & { changed: () => void; draft?: TemplateDraft }) | null
>(null);
