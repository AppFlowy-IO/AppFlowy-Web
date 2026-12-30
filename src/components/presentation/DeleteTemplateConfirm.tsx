import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';

import DeleteConfirm from './DeleteConfirm';
import { deleteTemplate, deletionProblem } from './deletion';

import type { PresentationScope } from './server-contract';
import type { PresentationStyle } from './types';

interface Props {
  scope: Pick<PresentationScope, 'workspaceId'>;
  template: PresentationStyle;
  /** The dialog around the button that asks. */
  container?: Element | null;
  /** The template is gone now, or it was already. */
  onDeleted: () => void;
  onClose: () => void;
  onCloseAutoFocus: () => void;
}

/** Asks before a saved template is deleted for the whole workspace. */
export default function DeleteTemplateConfirm({ scope, template, onDeleted, ...question }: Props) {
  const { t } = useTranslation();
  const asking = useRef(true);

  useEffect(() => {
    asking.current = true;
    return () => {
      asking.current = false;
    };
  }, []);

  return (
    <DeleteConfirm
      {...question}
      title={t('presentation.template.deleteTitle')}
      text={t('presentation.template.deleteText', { name: template.name, interpolation: { escapeValue: false } })}
      problemOf={(error) => deletionProblem(error, 'template')}
      onDelete={async () => {
        // Only templates of the server can be asked about.
        await deleteTemplate(scope, template.serverStyle!.reference);
        // Another page or workspace can be open by now. It has read its own templates.
        if (asking.current) onDeleted();
      }}
    />
  );
}
