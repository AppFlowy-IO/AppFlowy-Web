import { Button, CircularProgress, IconButton, Tooltip } from '@mui/material';
import dayjs from 'dayjs';
import React, { useCallback, useEffect, useMemo } from 'react';
import { useTranslation } from 'react-i18next';

import { isMissingPublicationRoute } from '@/application/publication-access';
import { PublishService } from '@/application/services/domains';
import { View } from '@/application/types';
import { ReactComponent as CopyIcon } from '@/assets/icons/copy.svg';
import { ReactComponent as TrashIcon } from '@/assets/icons/delete.svg';
import { ReactComponent as GlobalIcon } from '@/assets/icons/earth.svg';
import { ReactComponent as MoreIcon } from '@/assets/icons/more.svg';
import { ReactComponent as SettingIcon } from '@/assets/icons/settings.svg';
import { notify } from '@/components/_shared/notify';
import { Popover } from '@/components/_shared/popover';
import PageIcon from '@/components/_shared/view-icon/PageIcon';
import { useToView, useUserWorkspaceInfo } from '@/components/app/app.hooks';
import { PublishNameSetting } from '@/components/app/publish-manage/PublishNameSetting';
import { copyTextToClipboard } from '@/utils/copy';
import { openUrl } from '@/utils/url';

function PublishedPageItem({ namespace, onClose, view, canManage: decision, legacyOwner, onUnPublish }: {
  view: View,
  onClose?: () => void;
  onUnPublish: (viewId: string) => Promise<void>;
  canManage: boolean | null;
  legacyOwner: boolean;
  namespace: string;
}) {
  const { t } = useTranslation();
  const [openSetting, setOpenSetting] = React.useState<boolean>(false);
  const [anchorEl, setAnchorEl] = React.useState<null | HTMLElement>(null);
  const [publishName, setPublishName] = React.useState<string>(view.publish_name || '');
  const toView = useToView();
  const [unPublishLoading, setUnPublishLoading] = React.useState<boolean>(false);
  const userWorkspaceInfo = useUserWorkspaceInfo();
  const workspaceId = userWorkspaceInfo?.selectedWorkspace?.id;
  // Both reads must report an absent route (null) to fall back to ownership.
  const [configAccess, setConfigAccess] = React.useState<boolean | null>(false);
  const canManage = decision ?? configAccess ?? legacyOwner;

  // Only older servers lack publish-access. Ask for authorized settings on menu
  // open so a site with many pages doesn't issue one request per row.
  useEffect(() => {
    if (decision !== null || !anchorEl || !workspaceId) return;
    let current = true;

    void PublishService.getConfig(workspaceId, view.view_id).then(
      () => { if (current) setConfigAccess(true); },
      (error) => { if (current) setConfigAccess(isMissingPublicationRoute(error) ? null : false); }
    );
    return () => { current = false; };
  }, [anchorEl, decision, view.view_id, workspaceId]);

  useEffect(() => {
    setPublishName(view.publish_name || '');
  }, [view.publish_name]);

  const url = useMemo(() => {
    return `${window.origin}/${namespace}/${publishName}`;
  }, [namespace, publishName]);

  const actions = useMemo(() => {
    return [
      {
        value: 'visit',
        label: t('shareAction.visitSite'),
        IconComponent: GlobalIcon,
        onClick: () => {
          void openUrl(url, '_blank');
        },
      },
      {
        value: 'copy',
        label: t('shareAction.copyLink'),
        IconComponent: CopyIcon,
        onClick: () => {
          void copyTextToClipboard(url);
          notify.success(t('shareAction.copyLinkSuccess'));
        },
      },
      {
        value: 'unpublish',
        disabled: !canManage || unPublishLoading,
        label: t('shareAction.unPublish'),
        tooltip: !canManage ? t('settings.sites.error.unPublishPermissionDenied') : undefined,
        IconComponent: unPublishLoading ? CircularProgress : TrashIcon,
        onClick: async () => {
          if (!canManage) {
            return;
          }

          setUnPublishLoading(true);
          try {
            await onUnPublish(view.view_id);
          } catch (e) {
            console.error(e);
          } finally {
            setUnPublishLoading(false);
          }
        },
      },
      {
        value: 'setting',
        disabled: !canManage,
        label: t('settings.title'),
        tooltip: !canManage ? t('settings.sites.error.publishPermissionDenied') : undefined,

        IconComponent: SettingIcon,
        onClick: () => {
          if (!canManage) return;
          setAnchorEl(null);
          setOpenSetting(true);
        },
      },

    ];
  }, [t, canManage, unPublishLoading, url, onUnPublish, view.view_id]);

  const updatePublishName = useCallback(async (newPublishName: string) => {
    if (!workspaceId || !canManage) return;
    try {
      await PublishService.updateConfig(workspaceId, {
        view_id: view.view_id,
        publish_name: newPublishName,
      });
      setPublishName(newPublishName);
      setOpenSetting(false);
      // eslint-disable-next-line
    } catch (e: any) {
      notify.error(e.message);
    }

  }, [canManage, view, workspaceId]);

  return (
    <div
      className={'w-full px-1 flex text-sm font-medium items-center gap-4'}
      data-testid={`published-item-row-${view.view_id}`}
    >
      <div className={'flex-1 overflow-hidden'}>
        <Tooltip
          disableInteractive={true}
          title={
            <div>
              Open {view.name || t('menuAppHeader.defaultNewPageName')}
            </div>
          }
        >
          <Button
            color={'inherit'}
            key={view.view_id}
            onClick={async () => {
              await toView(view.view_id);
              onClose?.();
            }}
            size={'small'}
            startIcon={<PageIcon
              iconSize={16}
              className={'text-sm w-5 h-5 flex items-center justify-center'}
              view={view}
            />}
            className={'w-full p-1 px-2 justify-start overflow-hidden'}
          >
            <span className={'truncate'}>
              {view.name || t('menuAppHeader.defaultNewPageName')}
            </span>

          </Button>
        </Tooltip>
      </div>
      <div className={'flex-1 overflow-hidden'}>
        <Tooltip
          disableInteractive={true}
          title={<div className={'whitespace-pre-wrap break-words'}>
            {`Open Page in New Tab \n${publishName || ''}`}
          </div>}
        >
          <Button
            color={'inherit'}
            key={view.view_id}
            onClick={() => {
              void openUrl(url, '_blank');
            }}
            size={'small'}
            className={'w-full p-1 px-2 justify-start overflow-hidden'}
            data-testid={'published-item-publish-name'}
          >
            <span className={'truncate'}>
              {publishName}
            </span>
          </Button>
        </Tooltip>
      </div>
      <div className={'flex-1  overflow-hidden flex gap-2 justify-between'}>
        {view?.publish_timestamp ? dayjs(view.publish_timestamp).format('MMM D, YYYY') : ''}
        <IconButton
          onClick={(e) => {
            setConfigAccess(false);
            setAnchorEl(e.currentTarget);
          }}
          size={'small'}
          data-testid={'published-item-actions'}
        >
          <MoreIcon />
        </IconButton>
      </div>
      <Popover
        open={Boolean(anchorEl)}
        anchorEl={anchorEl}
        onClose={() => {
          setAnchorEl(null);
        }}
      >
        <div className={'flex flex-col w-[200px] gap-2 p-2'}>
          {actions.map((action) => {
            return <Tooltip
              key={action.value}
              title={action.tooltip}
              disableInteractive={true}
            >
              <span className="flex">
                <Button
                  disabled={action.disabled}
                  onClick={action.onClick}
                  size={'small'}
                  className={'w-full justify-start'}
                  startIcon={<action.IconComponent />}
                  color={'inherit'}
                  data-testid={`published-item-action-${action.value}`}
                >{action.label}</Button>
              </span>
            </Tooltip>;
          })}
        </div>
      </Popover>
      {canManage && openSetting && <PublishNameSetting
        onUnPublish={() => {
          return onUnPublish(view.view_id);
        }}
        updatePublishName={updatePublishName}
        onClose={() => {
          setOpenSetting(false);
        }}
        url={url}
        open={openSetting}
        defaultName={publishName}
      />}
    </div>
  );
}

export default PublishedPageItem;
