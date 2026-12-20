import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSearchParams } from 'react-router-dom';
import { toast } from 'sonner';

import { ReactComponent as NoAccessLogo } from '@/assets/icons/no_access.svg';
import { ReactComponent as SuccessLogo } from '@/assets/icons/success_logo.svg';
import { useAppViewId, useCurrentWorkspaceId } from '@/components/app/app.hooks';
import { RequestAccessError } from '@/components/app/hooks/useWorkspaceData';
import { AccessService } from '@/application/services/domains';
import { getLandingPageErrorContent, LandingPageError } from '@/components/_shared/landing-page/errorContent';
import { useCurrentUser } from '@/components/main/app.hooks';
import { useErrorCatalogRevision } from '@/components/main/hooks/useServerErrorCatalog';
import { Button } from '@/components/ui/button';
import { Progress } from '@/components/ui/progress';
import { nativePageLink } from '@/utils/native-app-link';

const REPEAT_REQUEST_CODE = 1043;

interface RequestAccessContentProps {
  viewId?: string;
  workspaceId?: string;
  error?: RequestAccessError;
}

export function RequestAccessContent({
  viewId: propViewId,
  workspaceId: propWorkspaceId,
  error: _error,
}: RequestAccessContentProps) {
  const { t } = useTranslation();

  useErrorCatalogRevision();

  const currentWorkspaceId = useCurrentWorkspaceId();
  const appViewId = useAppViewId();
  const [searchParams] = useSearchParams();
  const isGuest = searchParams.get('is_guest') === 'true';
  const [hasSend, setHasSend] = useState(false);
  const [loading, setLoading] = useState(false);
  const [isError, setIsError] = useState(false);
  const [error, setError] = useState<LandingPageError>();
  const currentUser = useCurrentUser();

  // Use props if provided, otherwise fall back to hooks
  const viewId = propViewId || appViewId;
  const workspaceId = propWorkspaceId || currentWorkspaceId;
  const guestLink = isGuest && nativePageLink({ workspaceId, viewId, email: currentUser?.email, searchParams });

  const handleSendRequest = async () => {
    try {
      if (!workspaceId || !viewId) {
        setError(undefined);
        setIsError(true);
        return;
      }

      setLoading(true);
      setError(undefined);
      await AccessService.sendRequestAccess(workspaceId, viewId);

      toast.success(t('landingPage.noAccess.requestAccessSuccess'));
      setHasSend(true);
      // eslint-disable-next-line
    } catch (e: any) {
      if (e.code === REPEAT_REQUEST_CODE) {
        toast.error(t('requestAccess.repeatRequestError'));
      } else {
        toast.error(e.message);
        setError(e);
        setIsError(true);
      }
    } finally {
      setLoading(false);
    }
  };

  const handleRetry = () => {
    setIsError(false);
    setError(undefined);
    void handleSendRequest();
  };

  const handleBackToHome = () => {
    window.open('/app', '_self');
  };

  useEffect(() => {
    if (guestLink) window.open(guestLink, '_self');
  }, [guestLink]);

  const description = isGuest
    ? `${t(
        'landingPage.noAccess.description'
      )}\n\n Guests invited to this page can access it via the desktop or mobile app.`
    : t('landingPage.noAccess.description');

  if (hasSend) {
    return (
      <div className='flex h-full w-full flex-col items-center justify-center px-4'>
        <div className='flex w-[400px] flex-col items-center justify-center gap-10'>
          <div className='flex w-full flex-col items-center justify-center gap-6'>
            <SuccessLogo className='h-16 w-16' />
            <div className='w-full whitespace-pre-wrap break-words text-center text-xl font-bold text-text-primary'>
              {t('landingPage.noAccess.requestAccessSuccess')}
            </div>
            <div className='w-[320px] whitespace-pre-wrap break-words text-center text-sm text-text-primary'>
              {t('landingPage.noAccess.requestAccessSuccessMessage')}
            </div>
            <div className='flex w-[320px] flex-col gap-[10px]'>
              <Button onClick={handleBackToHome} size='lg' className='w-full min-w-full' variant='outline'>
                {t('landingPage.backToHome')}
              </Button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  if (isError) {
    const errorContent = getLandingPageErrorContent(error, t);
    const errorDescription = !workspaceId || !viewId
      ? t(
          'landingPage.error.missingAccessRequestContext',
          'This access request is missing required page information. Please reopen the shared page and try again.'
        )
      : errorContent.description;

    return (
      <div className='flex h-full w-full flex-col items-center justify-center px-4'>
        <div className='flex w-[400px] flex-col items-center justify-center gap-10'>
          <div className='flex w-full flex-col items-center justify-center gap-6'>
            <div className='w-full whitespace-pre-wrap break-words text-center text-xl font-bold text-text-primary'>
              {errorContent.title}
            </div>
            <div className='w-[320px] whitespace-pre-wrap break-words text-center text-sm text-text-primary'>
              {errorDescription}
            </div>
            <div className='flex w-[320px] flex-col gap-[10px]'>
              <Button onClick={handleRetry} size='lg' className='w-full min-w-full' variant='default'>
                {t('landingPage.error.retry')}
              </Button>
              <Button onClick={handleBackToHome} size='lg' className='w-full min-w-full' variant='outline'>
                {t('landingPage.backToHome')}
              </Button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className='flex h-full w-full flex-col items-center justify-center px-4'>
      <div className='flex w-[400px] flex-col items-center justify-center gap-10'>
        <div className='flex w-full flex-col items-center justify-center gap-6'>
          <NoAccessLogo className='h-16 w-16' />
          <div className='w-full whitespace-pre-wrap break-words text-center text-xl font-bold text-text-primary'>
            {t('landingPage.noAccess.title')}
          </div>
          <div className='w-[320px] whitespace-pre-wrap break-words text-center text-sm text-text-primary'>
            {description}
          </div>
          <div className='flex w-[320px] flex-col gap-[10px]'>
            {guestLink && (
              <Button asChild size='lg' className='w-full min-w-full' variant='outline'>
                <a href={guestLink} referrerPolicy='no-referrer'>{t('openInApp')}</a>
              </Button>
            )}
            <Button
              onClick={handleSendRequest}
              disabled={loading}
              size='lg'
              className='w-full min-w-full'
              variant='default'
            >
              {loading ? (
                <span className='flex items-center gap-2'>
                  <Progress />
                  {t('landingPage.noAccess.requestAccess')}
                </span>
              ) : (
                t('landingPage.noAccess.requestAccess')
              )}
            </Button>
            <Button onClick={handleBackToHome} size='lg' className='w-full min-w-full' variant='outline'>
              {t('landingPage.backToHome')}
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}
