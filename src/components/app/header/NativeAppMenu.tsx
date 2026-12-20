import { Tooltip } from '@mui/material';
import { useTranslation } from 'react-i18next';
import { useSearchParams } from 'react-router-dom';

import { ReactComponent as Download } from '@/assets/icons/download.svg';
import { ReactComponent as Logo } from '@/assets/icons/logo.svg';
import { ReactComponent as Open } from '@/assets/icons/open.svg';
import { useAppViewId, useCurrentWorkspaceId } from '@/components/app/app.hooks';
import { useCurrentUserOptional, useIsAuthenticatedOptional } from '@/components/main/app.hooks';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { nativePageLink } from '@/utils/native-app-link';
import { openOrDownload } from '@/utils/open_schema';
import { downloadPage } from '@/utils/url';

/** An explicit click works even when the browser blocks automatic custom-scheme navigation. */
export function NativeAppMenu({ mobile = false }: { mobile?: boolean }) {
  const { t } = useTranslation();
  const workspaceId = useCurrentWorkspaceId();
  const viewId = useAppViewId();
  const email = useCurrentUserOptional()?.email;
  const [searchParams] = useSearchParams();
  const link = useIsAuthenticatedOptional() && nativePageLink({ workspaceId, viewId, email, searchParams });
  const logo = <Logo className={mobile ? 'h-5 w-5' : 'h-6 w-6'} />;

  if (!link) {
    return (
      <Tooltip title={t('publish.downloadApp')}>
        <button type='button' onClick={() => openOrDownload()}>{logo}</button>
      </Tooltip>
    );
  }

  return (
    <DropdownMenu>
      <Tooltip title={t('openInApp')}>
        <DropdownMenuTrigger aria-label={t('openInApp')}>{logo}</DropdownMenuTrigger>
      </Tooltip>
      <DropdownMenuContent align='end'>
        <DropdownMenuItem asChild>
          <a href={link} referrerPolicy='no-referrer'><Open />{t('openInApp')}</a>
        </DropdownMenuItem>
        <DropdownMenuItem asChild>
          <a href={downloadPage} target='_blank' rel='noopener noreferrer'><Download />{t('publish.downloadApp')}</a>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
