import { Button } from '@mui/material';
import { useCallback } from 'react';
import { useTranslation } from 'react-i18next';

import { ReactComponent as TemplateIcon } from '@/assets/icons/template.svg';
import { useAppView } from '@/components/app/app.hooks';
import { openTemplateEditor } from '@/components/as-template/usePublishedTemplateUrl';
import { useCurrentUser } from '@/components/main/app.hooks';

function AsTemplateButton ({ viewId }: { viewId: string }) {
  const { t } = useTranslation();

  const view = useAppView(viewId);

  const handleClick = useCallback(() => {
    if (view?.view_id) openTemplateEditor(view.view_id, view.name || '');
  }, [view]);

  const currentUser = useCurrentUser();

  if (!currentUser) return null;

  const isAppFlowyUser = currentUser.email?.endsWith('@appflowy.io');

  if (!isAppFlowyUser) return null;

  if (!view?.is_published) return null;
  return (
    <>
      <Button
        onClick={handleClick}
        className={'text-left justify-start w-full'}
        variant={'contained'}
        startIcon={<TemplateIcon />}
      >
        {t('template.asTemplate')}
      </Button>
    </>
  );
}

export default AsTemplateButton;