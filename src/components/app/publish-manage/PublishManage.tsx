import { Button, CircularProgress, Divider, IconButton, Tooltip } from '@mui/material';
import React, { useCallback, useEffect, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { validate as uuidValidate } from 'uuid';

import { isLegacyPublicationOwner } from '@/application/publication-access';
import { PublishService } from '@/application/services/domains';
import { SubscriptionPlan, View } from '@/application/types';
import { ReactComponent as EditIcon } from '@/assets/icons/edit.svg';
import { notify } from '@/components/_shared/notify';
import { flattenViews } from '@/components/_shared/outline/utils';
import { usePublishing, useGetSubscriptions, useUserWorkspaceInfo } from '@/components/app/app.hooks';
import { useIsOfficialHosted } from '@/components/app/hooks/useServerInfo';
import { useSubscriptionPlan } from '@/components/app/hooks/useSubscriptionPlan';
import HomePageSetting from '@/components/app/publish-manage/HomePageSetting';
import PublishedPages from '@/components/app/publish-manage/PublishedPages';
import PublishPagesSkeleton from '@/components/app/publish-manage/PublishPagesSkeleton';
import UpdateNamespace from '@/components/app/publish-manage/UpdateNamespace';
import { useCurrentUser } from '@/components/main/app.hooks';
import { openUrl } from '@/utils/url';

export function PublishManage({ onClose }: { onClose?: () => void }) {
  const workspace = useUserWorkspaceInfo()?.selectedWorkspace;
  const uid = useCurrentUser()?.uid;

  // A workspace or account switch must discard all previously loaded controls and dialogs.
  if (!workspace || uid === undefined || uid === null) return null;
  return (
    <WorkspaceSites
      key={`${workspace.id}:${uid}`}
      workspaceId={workspace.id}
      legacyOwner={isLegacyPublicationOwner(workspace, uid)}
      onClose={onClose}
    />
  );
}

function WorkspaceSites({ workspaceId, legacyOwner, onClose }: {
  workspaceId: string;
  legacyOwner: boolean;
  onClose?: () => void;
}) {
  const { t } = useTranslation();
  const [loading, setLoading] = React.useState(false);
  const request = React.useRef(0);
  const [access, setAccess] = React.useState<Awaited<ReturnType<typeof PublishService.getAccess>>>();
  const canManageSite = access === null ? legacyOwner : access?.can_manage_site === true;
  const [namespace, setNamespace] = React.useState<string>('');
  const [homePageId, setHomePageId] = React.useState<string>('');
  const confirmedPages = React.useRef<View[]>([]);
  const [publishViews, setPublishViews] = React.useState<View[]>([]);
  const confirmPages = useCallback((pages: View[]) => {
    // An immediate refresh can finish before React commits the removal.
    confirmedPages.current = pages;
    setPublishViews(pages);
  }, []);
  const [updateOpen, setUpdateOpen] = React.useState<boolean>(false);
  const homePage = useMemo(() => {
    return publishViews.find((view) => view.view_id === homePageId);
  }, [homePageId, publishViews]);
  const loadPublishNamespace = useCallback(async () => {
    if (!workspaceId) return;
    try {
      const ns = await PublishService.getNamespace(workspaceId);

      setNamespace(ns);

      // eslint-disable-next-line
    } catch (e: any) {
      console.error(e);
    }
  }, [workspaceId]);

  const loadHomePageId = useCallback(async () => {
    if (!workspaceId) return;
    try {
      const { view_id } = await PublishService.getHomepage(workspaceId);

      setHomePageId(view_id);

      // eslint-disable-next-line
    } catch (e: any) {
      console.error(e);
    }
  }, [workspaceId]);

  const loadPublishPages = useCallback(async () => {
    if (!namespace) return;
    const generation = ++request.current;

    setLoading(true);
    setAccess(undefined);
    try {
      const outline = await PublishService.getOutline(namespace).catch(() => undefined);

      if (request.current !== generation) return;
      if (outline) {
        const pages = flattenViews(outline)
          .filter((item) => item.is_published)
          .sort((a, b) => {
            if (!a.publish_timestamp || !b.publish_timestamp) return 0;
            return new Date(b.publish_timestamp).getTime() - new Date(a.publish_timestamp).getTime();
          });

        confirmPages(pages);
      }

      // A failed read says nothing about the remaining pages. Still recheck
      // permissions for the last confirmed list, including on an empty site.
      const ids = confirmedPages.current.map((page) => page.view_id);
      const permissions = await PublishService.getAccess(workspaceId, ids);

      if (request.current === generation) setAccess(permissions);
    } catch {
      // Public links can still be visited when private controls are unavailable.
      if (request.current === generation) setAccess(undefined);
    } finally {
      if (request.current === generation) setLoading(false);
    }
  }, [confirmPages, namespace, workspaceId]);

  const handleUpdateNamespace = useCallback(
    async (newNamespace: string) => {
      if (!canManageSite) return;
      try {
        await PublishService.updateNamespace(workspaceId, {
          old_namespace: namespace,
          new_namespace: newNamespace,
        });

        setAccess(undefined);
        setNamespace(newNamespace);
        notify.success(t('settings.sites.success.namespaceUpdated'));
        // eslint-disable-next-line
      } catch (e: any) {
        notify.error(e.message);
        throw e;
      }
    },
    [canManageSite, namespace, t, workspaceId]
  );

  const handleUpdateHomePage = useCallback(
    async (newHomePageId: string) => {
      if (!workspaceId) return;
      if (!canManageSite) {
        return;
      }

      try {
        await PublishService.updateHomepage(workspaceId, newHomePageId);

        setHomePageId(newHomePageId);
        notify.success(t('settings.sites.success.setHomepageSuccess'));
        // eslint-disable-next-line
      } catch (e: any) {
        notify.error(e.message);
        throw e;
      }
    },
    [canManageSite, t, workspaceId]
  );

  const handleRemoveHomePage = useCallback(async () => {
    if (!workspaceId) return;
    if (!canManageSite) {
      notify.error(t('settings.sites.error.onlyWorkspaceOwnerCanRemoveHomepage'));
      return;
    }

    try {
      await PublishService.removeHomepage(workspaceId);

      setHomePageId('');
      notify.success(t('settings.sites.success.removeHomePageSuccess'));
      // eslint-disable-next-line
    } catch (e: any) {
      notify.error(e.message);
      throw e;
    }
  }, [canManageSite, t, workspaceId]);

  const { unpublish } = usePublishing();
  const getSubscriptions = useGetSubscriptions();
  const isHosted = useIsOfficialHosted();
  const handleUnpublish = useCallback(
    async (viewId: string) => {
      if (!unpublish) return;

      try {
        await unpublish(viewId);
        confirmPages(confirmedPages.current.filter((page) => page.view_id !== viewId));
        setHomePageId((id) => (id === viewId ? '' : id));
        void loadPublishPages();
        notify.success(t('publish.unpublishSuccessfully'));
        // eslint-disable-next-line
      } catch (e: any) {
        notify.error(e.message);
      }
    },
    [confirmPages, loadPublishPages, t, unpublish]
  );

  const { activeSubscriptionPlan: activeSubscription, isPro } = useSubscriptionPlan(getSubscriptions);

  useEffect(() => {
    void loadPublishNamespace();
  }, [loadPublishNamespace]);

  useEffect(() => {
    if (publishViews.length === 0) return;
    void loadHomePageId();
  }, [loadHomePageId, publishViews.length]);

  useEffect(() => {
    void loadPublishPages();
  }, [loadPublishPages]);
  const url = `${window.location.origin}/${namespace}`;

  return (
    <div className={'flex flex-col gap-2'} data-testid='publish-manage-panel'>
      <div className={'px-1  text-base font-medium'}>{t('namespace')}</div>
      <div className={'px-1  text-xs text-text-secondary'}>{t('manageNamespaceDescription')}</div>
      <Divider className={'mb-2'} />
      <div className={'flex w-full items-center gap-2 px-1 text-sm font-medium'}>
        <div className={'flex-1'}>{t('namespace')}</div>
        <div className={'flex-1'}>{t('homepage')}</div>
      </div>
      <Divider className={'mb-1'} />

      <div className={'flex w-full items-center gap-2 text-sm'}>
        <div className={'flex-1 overflow-hidden'}>
          <Tooltip
            title={
              <div>
                <div>{t('shareAction.visitSite')}</div>
                <div>{url}</div>
              </div>
            }
          >
            <Button
              onClick={() => {
                void openUrl(url, '_blank');
              }}
              className={'w-full justify-start overflow-hidden'}
              color={'inherit'}
              size={'small'}
            >
              <span className={'truncate'}>
                {window.location.host}/{namespace}
              </span>
            </Button>
          </Tooltip>
        </div>
        <div className={'flex flex-1 items-center justify-between'}>
          <HomePageSetting
            activePlan={activeSubscription}
            isOwner={canManageSite}
            homePage={homePage}
            publishViews={publishViews}
            onRemoveHomePage={handleRemoveHomePage}
            onUpdateHomePage={handleUpdateHomePage}
            canEdit={access === null ? !uuidValidate(namespace) : access?.has_custom_namespace === true}
          />
          <Tooltip
            title={
              !canManageSite
                ? t('settings.sites.error.onlyWorkspaceOwnerCanUpdateNamespace')
                : isHosted && (activeSubscription === null || activeSubscription === SubscriptionPlan.Free)
                ? t('settings.sites.error.onlyProCanUpdateNamespace')
                : undefined
            }
          >
            <span className="inline-flex">
              <IconButton
                size={'small'}
                data-testid='edit-namespace-button'
                disabled={!canManageSite || !isPro}
                onClick={(e) => {
                  if (!canManageSite || !isPro) {
                    return;
                  }

                  e.currentTarget.blur();
                  setUpdateOpen(true);
                }}
              >
                <EditIcon />
              </IconButton>
            </span>
          </Tooltip>
        </div>
      </div>

      <div className={'mt-4 flex items-center gap-2 px-1 text-base font-medium'}>
        {t('settings.sites.publishedPage.title')}
        {loading && <CircularProgress size={14} />}
      </div>
      <div className={'px-1  text-xs text-text-secondary'}>{t('settings.sites.publishedPage.description')}</div>
      <Divider className={'mb-2'} />
      <div className={'flex w-full items-center gap-4 px-1 text-sm font-medium'}>
        <div className={'flex-1'}>{t('settings.sites.publishedPage.page')}</div>
        <div className={'flex-1'}>
          <span className={'px-2'}>{t('settings.sites.publishedPage.pathName')}</span>
        </div>
        <div className={'flex-1'}>{t('settings.sites.publishedPage.date')}</div>
      </div>

      <Divider className={'mb-1'} />
      {loading && !publishViews.length ? (
        <PublishPagesSkeleton />
      ) : (
        <PublishedPages
          publishViews={publishViews}
          legacyOwner={legacyOwner}
          access={access === null ? null : access?.views}
          onClose={onClose}
          onUnPublish={handleUnpublish}
          namespace={namespace}
        />
      )}

      {updateOpen && canManageSite && isPro && (
        <UpdateNamespace
          namespace={namespace}
          open={updateOpen}
          onClose={() => setUpdateOpen(false)}
          onUpdateNamespace={handleUpdateNamespace}
        />
      )}
    </div>
  );
}

export default PublishManage;
