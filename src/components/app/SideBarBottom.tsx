import { IconButton, Tooltip } from '@mui/material';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';

import { ReactComponent as TrashIcon } from '@/assets/icons/delete.svg';
import { ReactComponent as TemplateIcon } from '@/assets/icons/template.svg';
import { useIsOfficialHosted } from '@/components/app/hooks/useServerInfo';
import { QuickNote } from '@/components/quick-note';

function SideBarBottom() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const isOfficial = useIsOfficialHosted();

  return (
    <div className={'sticky bottom-0 bg-surface-container-layer-00 px-3'}>
      <div className={'flex items-center justify-around gap-1 border-t border-border-primary py-2.5 [&_button]:h-8 [&_button]:w-8 [&_button]:rounded-300'}>
        {isOfficial && (
          <Tooltip title={t('template.label')}>
            <IconButton
              size={'small'}
              onClick={() => {
                window.open('https://appflowy.com/templates', '_blank', 'noopener,noreferrer');
              }}
            >
              <TemplateIcon />
            </IconButton>
          </Tooltip>
        )}

        <Tooltip title={t('trash.text')}>
          <IconButton
            data-testid="sidebar-trash-button"
            size={'small'}
            onClick={() => {
              navigate('/app/trash');
            }}
          >
            <TrashIcon />
          </IconButton>
        </Tooltip>

        <QuickNote />
      </div>
    </div>
  );
}

export default SideBarBottom;
