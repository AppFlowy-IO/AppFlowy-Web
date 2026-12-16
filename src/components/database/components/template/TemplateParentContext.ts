import { createContext, useContext, type ContextType } from 'react';

import type { TemplateDraft } from '@/application/database-yjs/template/draft';
import type { TemplateParent } from '@/application/database-yjs/template/schedule';
import { templatePage } from '@/application/database-yjs/template/variables';
import { CollabOrigin, YjsEditorKey } from '@/application/types';

import type { Doc } from 'yjs';

export const TemplateParentContext = createContext<
  (TemplateParent & { changed: () => void; draft?: TemplateDraft }) | null
>(null);

export function useIsTemplateDocument(doc?: Doc | null) {
  const draft = useContext(TemplateParentContext)?.draft;

  return Boolean(doc && doc === draft?.doc);
}

export function changeTemplateData(
  parent: NonNullable<ContextType<typeof TemplateParentContext>>,
  key: string,
  value: unknown
) {
  const doc = parent.draft?.doc;

  if (!doc) return;
  const { page, data } = templatePage(doc);

  if (value === data[key]) return;
  if (value === undefined) delete data[key];
  else data[key] = value;
  doc.transact(() => page.set(YjsEditorKey.block_data, JSON.stringify(data)), CollabOrigin.LocalManual);
  parent.changed();
}
