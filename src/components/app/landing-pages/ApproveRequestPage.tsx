import { HTMLAttributes, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Trans, useTranslation } from 'react-i18next';
import { useSearchParams } from 'react-router-dom';
import { toast } from 'sonner';

import { ERROR_CODE } from '@/application/constants';
import {
  GetRequestAccessInfoResponse,
  RequestAccessInfoStatus,
  SubscriptionInterval,
  SubscriptionPlan,
} from '@/application/types';
import { ReactComponent as SuccessLogo } from '@/assets/icons/success_logo.svg';
import { ReactComponent as WarningIcon } from '@/assets/icons/warning.svg';
import { AccessService, BillingService } from '@/application/services/domains';
import { ErrorPage } from '@/components/_shared/landing-page/ErrorPage';
import { LandingPageError } from '@/components/_shared/landing-page/errorContent';
import LandingPage from '@/components/_shared/landing-page/LandingPage';
import { NotInvitationAccount } from '@/components/_shared/landing-page/NotInvitationAccount';
import { NormalModal } from '@/components/_shared/modal';
import { useIsOfficialHosted, useServerInfo } from '@/components/app/hooks/useServerInfo';
import { defaultConfig } from '@/components/main/app.hooks';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import { cn } from '@/lib/utils';
import { hasProAccessFromPlans } from '@/utils/subscription';

function ApproveRequestPage() {
  const [searchParams] = useSearchParams();
  const serverInfo = useServerInfo(true, defaultConfig.baseURL);
  const isHostingLoading = serverInfo.status === 'loading';

  const [requestInfo, setRequestInfo] = useState<GetRequestAccessInfoResponse | null>(null);
  const [currentPlans, setCurrentPlans] = useState<SubscriptionPlan[]>([]);
  const isPro = useMemo(() => hasProAccessFromPlans(currentPlans), [currentPlans]);
  const requestId = searchParams.get('request_id');
  const { t } = useTranslation();
  const isHosted = useIsOfficialHosted();
  const [upgradeModalOpen, setUpgradeModalOpen] = useState(false);
  const [alreadyProModalOpen, setAlreadyProModalOpen] = useState(false);
  const [hasSend, setHasSend] = useState(false);
  const [isError, setIsError] = useState(false);
  const [error, setError] = useState<LandingPageError>();
  const [notInvitee, setNotInvitee] = useState(false);

  const loadRequestInfo = useCallback(async () => {
    if (!requestId || isHostingLoading) return;
    try {
      setError(undefined);
      const requestInfo = await AccessService.getRequestAccessInfo(requestId);

      setIsError(false);
      setRequestInfo(requestInfo);

      if (requestInfo.status === RequestAccessInfoStatus.Accepted) {
        setHasSend(true);
        return;
      }

      if (!isHosted) {
        setCurrentPlans([]);
        return;
      }

      const plans = await BillingService.getActiveSubscription(requestInfo.workspace.id);

      setCurrentPlans(plans);
      if (plans.length === 0) {
        setUpgradeModalOpen(true);
      }
      // eslint-disable-next-line
    } catch (e: any) {
      if (e.code === ERROR_CODE.NOT_INVITEE_OF_INVITATION || e.code === ERROR_CODE.NOT_HAS_PERMISSION) {
        setNotInvitee(true);
        return;
      }

      if (e.code === ERROR_CODE.INVALID_LINK) {
        setError(e);
        setIsError(true);
        return;
      }

      setError(e);
      setIsError(true);
    }
  }, [requestId, isHosted, isHostingLoading]);

  const handleApprove = useCallback(async () => {
    if (!requestId || isHostingLoading) return;
    try {
      setError(undefined);
      await AccessService.approveRequestAccess(requestId);
      setIsError(false);
      toast.success(t('approveAccess.approveSuccess'));

      void loadRequestInfo();
      setHasSend(true);
      // eslint-disable-next-line
    } catch (e: any) {
      if (e.code === ERROR_CODE.FREE_PLAN_GUEST_LIMIT_EXCEEDED || e.code === ERROR_CODE.PAID_PLAN_GUEST_LIMIT_EXCEEDED) {
        if (isHosted) {
          setUpgradeModalOpen(true);
        } else {
          toast.error(e.message);
          setError(e);
          setIsError(true);
        }

        return;
      }

      if (e.code === ERROR_CODE.ACCESS_REQUEST_ALREADY_APPROVED) {
        toast.error(t('approveAccess.repeatApproveError'));
        return;
      }

      setError(e);
      setIsError(true);
    }
  }, [requestId, t, loadRequestInfo, isHosted, isHostingLoading]);

  const handleUpgrade = useCallback(async () => {
    if (!isHosted || !requestInfo) return;
    const workspaceId = requestInfo.workspace.id;

    if (!workspaceId) return;

    if (isPro) {
      setAlreadyProModalOpen(true);
      return;
    }

    const plan = SubscriptionPlan.Pro;

    try {
      const link = await BillingService.getSubscriptionLink(workspaceId, plan, SubscriptionInterval.Month);

      window.open(link, '_blank', 'noopener,noreferrer');
      // eslint-disable-next-line
    } catch (e: any) {
      toast.error(e.message);
    }
  }, [requestInfo, isPro, isHosted]);

  useEffect(() => {
    void loadRequestInfo();
  }, [loadRequestInfo]);

  const AvatarLogo = useCallback(
    (props: HTMLAttributes<HTMLDivElement>) => {
      return (
        <Avatar className={cn(props.className)} variant='default' shape={'circle'}>
          <AvatarImage src={requestInfo?.requester?.avatarUrl || ''} alt={''} />
          <AvatarFallback className='text-2xl'>{requestInfo?.requester?.name}</AvatarFallback>
        </Avatar>
      );
    },
    [requestInfo]
  );

  const autoApprovedRequestId = useRef<string | null>(null);

  useLayoutEffect(() => {
    if (isHostingLoading || !requestId || autoApprovedRequestId.current === requestId) return;
    autoApprovedRequestId.current = requestId;
    void handleApprove();
  }, [handleApprove, requestId, isHostingLoading]);

  if (isError) {
    return <ErrorPage onRetry={handleApprove} error={error} />;
  }

  if (notInvitee) {
    return <NotInvitationAccount />;
  }

  if (hasSend) {
    return (
      <LandingPage
        Logo={SuccessLogo}
        workspace={requestInfo?.workspace}
        title={
          <div className='font-normal'>
            <Trans
              i18nKey={'landingPage.approve.alreadyApproved'}
              components={{
                user: (
                  <span className='font-bold text-text-primary'>
                    {requestInfo?.requester?.name || requestInfo?.requester?.email}
                  </span>
                ),
                view: <span className='font-bold text-text-primary underline'>{requestInfo?.view?.name}</span>,
              }}
            />
          </div>
        }
        primaryAction={{
          onClick: () => {
            if (!requestInfo?.workspace.id || !requestInfo?.view?.view_id) return;
            window.open(`/app/${requestInfo?.workspace.id}/${requestInfo?.view?.view_id}`, '_self');
          },
          label: t('landingPage.asGuest.viewPage'),
        }}
      />
    );
  }

  return (
    <>
      <LandingPage
        Logo={AvatarLogo}
        workspace={requestInfo?.workspace}
        title={
          <div className='font-normal'>
            <Trans
              i18nKey={'landingPage.asGuest.requestAccess'}
              components={{
                user: (
                  <span className='font-bold text-text-primary'>
                    {requestInfo?.requester?.name || requestInfo?.requester?.email}
                  </span>
                ),
                view: <span className='font-bold text-text-primary underline'>{`\n${requestInfo?.view?.name}`}</span>,
              }}
            />
          </div>
        }
        primaryAction={{
          onClick: handleApprove,
          label: t('landingPage.approve.requestApprove'),
          disabled: isHostingLoading,
        }}
        secondaryAction={{
          onClick: () => window.open('/app', '_self'),
          label: t('landingPage.backToHome'),
        }}
      />

      <NormalModal
        keepMounted={false}
        title={<div className={'text-left font-semibold'}>{t('upgradePlanModal.title')}</div>}
        okText={t('upgradePlanModal.actionButton')}
        cancelText={t('upgradePlanModal.laterButton')}
        open={isHosted && upgradeModalOpen}
        onClose={() => setUpgradeModalOpen(false)}
        onOk={handleUpgrade}
      >
        <div className='py-3'>
          <p className='text-base text-text-secondary'>
            {t('upgradePlanModal.message', {
              name: requestInfo?.workspace.name,
            })}
          </p>
        </div>
      </NormalModal>

      <NormalModal
        onOk={() => setAlreadyProModalOpen(false)}
        keepMounted={false}
        title={
          <div className={'flex items-center gap-2 text-left font-semibold'}>
            <WarningIcon className={'h-6 w-6 text-function-info'} />
            {t('approveAccess.alreadyProTitle')}
          </div>
        }
        open={isHosted && alreadyProModalOpen}
        onClose={() => setAlreadyProModalOpen(false)}
      >
        <div className={'flex flex-col'}>
          <span>
            <Trans
              i18nKey={'approveAccess.alreadyProMessage'}
              components={{
                email: (
                  <span
                    onClick={() => window.open(`mailto:support@appflowy.io`, '_blank', 'noopener,noreferrer')}
                    className={'cursor-pointer text-text-action underline'}
                  >
                    support@appflowy.io
                  </span>
                ),
              }}
            />
          </span>
        </div>
      </NormalModal>
    </>
  );
}

export default ApproveRequestPage;
