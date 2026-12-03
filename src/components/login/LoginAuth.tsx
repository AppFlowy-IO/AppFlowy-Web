import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';

import { AuthService } from '@/application/services/domains';
import { getRedirectTo } from '@/application/session/sign_in';
import { ReactComponent as ErrorIcon } from '@/assets/icons/error.svg';
import LoadingDots from '@/components/_shared/LoadingDots';
import { NormalModal } from '@/components/_shared/modal';
import { useOpenLoginModalOptional } from '@/components/main/app.hooks';
import { useErrorCatalogRevision } from '@/components/main/hooks/useServerErrorCatalog';
import { getErrorMessage } from '@/utils/errors';
import { Log } from '@/utils/log';

function LoginAuth () {
  const [loading, setLoading] = useState<boolean>(false);
  const [modalOpened, setModalOpened] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const { t } = useTranslation();
  const openLoginModal = useOpenLoginModalOptional();

  const started = useRef(false);

  useErrorCatalogRevision();

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    const callback = window.location.href;
    const cleanUrl = new URL(callback);

    cleanUrl.hash = '';
    cleanUrl.searchParams.delete('code');
    cleanUrl.searchParams.delete('loginAttempt');
    window.history.replaceState(window.history.state, '', cleanUrl);
    void (async () => {
      Log.info('[Auth] LoginAuth: processing callback URL');
      setLoading(true);
      setError(null);
      try {
        await AuthService.login(callback);
        Log.info('[Auth] LoginAuth: login completed successfully');
        // eslint-disable-next-line
      } catch (e: any) {
        Log.error('[Auth] LoginAuth: login failed', { code: e.code, message: e.message });
        setError(e);
        setModalOpened(true);
      } finally {
        setLoading(false);
      }
    })();
  }, []);
  const navigate = useNavigate();

  return (
    <>
      {loading ? (
        <div className={'flex h-screen w-screen items-center justify-center p-20'}>
          <LoadingDots className='flex items-center justify-center' />
        </div>
      ) : null}
      <NormalModal
        PaperProps={{
          sx: {
            minWidth: 400,
          },
        }}
        onCancel={() => {
          setModalOpened(false);
          void navigate('/');
        }}
        closable={false}
        cancelText={t('button.backToHome')}
        onOk={() => {
          openLoginModal?.(getRedirectTo() || `${window.location.origin}/app`);
        }}
        okText={t('button.tryAgain')}
        title={
          <div className={'flex items-center gap-2 text-left font-bold'}>
            <ErrorIcon className={'h-5 w-5 text-function-error'} />
            Login failed
          </div>
        }
        open={modalOpened}
      >
        <div className={'flex flex-col gap-1 whitespace-pre-wrap break-words text-sm text-text-primary'}>
          {error === null ? null : getErrorMessage(error)}
        </div>
      </NormalModal>
    </>
  );
}

export default LoginAuth;
