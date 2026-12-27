import { useState, useEffect } from 'react';
import { useTranslation } from 'react-i18next';

import { AuthService } from '@/application/services/domains';
import { buildLoginUrl } from '@/application/session/sign_in';
import { AuthProvider, LoginProviderId, LoginProviders } from '@/application/types';
import { ReactComponent as ArrowRight } from '@/assets/icons/arrow_right.svg';
import { LOGIN_ACTION } from '@/components/login/const';
import EmailLogin from '@/components/login/EmailLogin';
import LoginProvider from '@/components/login/LoginProvider';
import { readCachedLoginProviders, writeCachedLoginProviders } from '@/components/login/loginProvidersCache';
import { LoginStep } from '@/components/login/LoginStep';
import { Button } from '@/components/ui/button';
import { Separator } from '@/components/ui/separator';

/** Providers the email form already covers, so they do not imply an SSO block. */
const EMAIL_FIRST_PROVIDERS: LoginProviderId[] = [AuthProvider.EMAIL, AuthProvider.PASSWORD, AuthProvider.MAGIC_LINK];

/** One server response, so one piece of state — the halves cannot diverge. */
const NO_LOGIN_PROVIDERS: LoginProviders = {
  providers: [],
  customProviders: [],
  ldapProviders: [],
};

export function Login({ redirectTo }: { redirectTo: string }) {
  const { t } = useTranslation();
  const [loginProviders, setLoginProviders] = useState<LoginProviders>(
    () => readCachedLoginProviders() ?? NO_LOGIN_PROVIDERS
  );

  // Render the last server-confirmed configuration immediately, then
  // revalidate it so deployment changes still become authoritative.
  useEffect(() => {
    let active = true;

    const fetchProviders = async () => {
      try {
        const response = await AuthService.getAuthProviders();
        const providers = {
          providers: response.providers || [],
          customProviders: response.customProviders || [],
          ldapProviders: response.ldapProviders || [],
        };

        writeCachedLoginProviders(providers);
        if (active) setLoginProviders(providers);
      } catch (error) {
        console.error('Failed to fetch auth providers:', error);
        // Keep the cached first paint on transient errors. Provider login is
        // still accepted or rejected by the server when a button is used.
      }
    };

    void fetchProviders();

    return () => {
      active = false;
    };
  }, []);

  // Filter to check if there are any OAuth providers (not EMAIL or PASSWORD)
  const hasOAuthProviders = loginProviders.providers.some((provider) => !EMAIL_FIRST_PROVIDERS.includes(provider));

  return (
    <LoginStep title={`${t('welcomeTo')} AppFlowy`}>
      <EmailLogin redirectTo={redirectTo} samlEnabled={loginProviders.providers.includes(AuthProvider.SAML)} />
      <p className='text-center text-xs leading-relaxed text-text-secondary'>
        {t('web.signInAgreement')}{' '}
        <a href='https://appflowy.com/terms' target='_blank' className='underline underline-offset-2' rel='noreferrer'>
          {t('web.termOfUse')}
        </a>{' '}
        {t('web.and')}{' '}
        <a href='https://appflowy.com/privacy' target='_blank' className='underline underline-offset-2' rel='noreferrer'>
          {t('web.privacyPolicy')}
        </a>
        .
      </p>
      {hasOAuthProviders && (
        <div className='flex w-full items-center justify-center gap-3 text-xs text-text-secondary'>
          <Separator className='flex-1' />
          {t('web.or')}
          <Separator className='flex-1' />
        </div>
      )}
      <LoginProvider
        redirectTo={redirectTo}
        availableProviders={loginProviders.providers}
        customProviders={loginProviders.customProviders}
        ldapProviders={loginProviders.ldapProviders}
      />
      <div className='flex flex-wrap items-center justify-center gap-x-1 text-center text-sm text-text-secondary'>
        <span>{t('signIn.dontHaveAnAccount')}</span>
        <Button
          variant='link'
          onClick={() => {
            window.location.href = buildLoginUrl({
              action: LOGIN_ACTION.SIGN_UP_PASSWORD,
              redirectTo,
            });
          }}
          className='p-0 font-medium'
          data-testid='login-create-account-button'
        >
          {t('signIn.createAccount')}
        </Button>
      </div>
      <Separator />
      <a href='https://appflowy.com' className='flex items-center gap-1 text-xs font-medium text-text-secondary'>
        {t('web.visitOurWebsite')}
        <ArrowRight aria-hidden className='h-5 w-5 shrink-0' />
      </a>
    </LoginStep>
  );
}

export default Login;
