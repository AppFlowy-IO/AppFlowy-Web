import { useId, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSearchParams } from 'react-router-dom';
import { toast } from 'sonner';
import isEmail from 'validator/lib/isEmail';

import { AuthService } from '@/application/services/domains';
import { LOGIN_ACTION } from '@/components/login/const';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Progress } from '@/components/ui/progress';
import { getErrorMessage } from '@/utils/errors';
import { createHotkey, HOT_KEY_NAME } from '@/utils/hotkeys';

function EmailLogin({ redirectTo, samlEnabled }: { redirectTo: string; samlEnabled: boolean }) {
  const { t } = useTranslation();
  const [email, setEmail] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [requiredProvider, setRequiredProvider] = useState<AuthService.SamlLoginProvider>();
  const [, setSearch] = useSearchParams();
  const submittingRef = useRef(false);
  const emailId = useId();
  const inputRef = useRef<HTMLInputElement>(null);

  const submit = async (method: 'email' | 'password') => {
    if (submittingRef.current) return;
    if (!isEmail(email)) {
      setError(t('signIn.invalidEmail'));
      return;
    }

    setError('');
    submittingRef.current = true;
    setLoading(true);

    const domain = email.slice(email.lastIndexOf('@') + 1).toLowerCase();
    let redirecting = false;

    try {
      if (requiredProvider) {
        await AuthService.signInSaml({ redirectTo, domain, providerId: requiredProvider.id });
        redirecting = true;
        return;
      }

      if (samlEnabled) {
        // Check on submit, never on each keystroke. Show where the employee
        // will be sent before switching from an email or password flow to SSO.
        const options = await AuthService.getSamlLoginOptions(domain);

        if (!inputRef.current) return;
        if (options.requiredProvider) {
          setRequiredProvider(options.requiredProvider);
          return;
        }
      }

      if (method === 'email') {
        await AuthService.signInMagicLink({ email, redirectTo });
      }

      setSearch((prev) => {
        const next = new URLSearchParams(prev);

        next.set('email', email);
        next.set('action', method === 'email' ? LOGIN_ACTION.CHECK_EMAIL : LOGIN_ACTION.ENTER_PASSWORD);
        return next;
      });
    } catch (error) {
      const failure = error as { code?: number; response?: { status?: number } };

      if (failure?.code === 429 || failure?.response?.status === 429) {
        toast.error(t('tooManyRequests'));
      } else {
        toast.error(getErrorMessage(error));
      }
    } finally {
      if (!redirecting) {
        submittingRef.current = false;
        setLoading(false);
      }
    }
  };

  return (
    <div className='flex w-full flex-col items-center justify-center gap-3'>
      <div className='flex w-full flex-col gap-1'>
        <Label htmlFor={emailId}>{t('signIn.emailHint')}</Label>
        <Input
          ref={inputRef}
          id={emailId}
          aria-invalid={!!error}
          aria-describedby={error ? `${emailId}-error` : undefined}
          data-testid='login-email-input'
          autoFocus
          size='md'
          variant={error ? 'destructive' : 'default'}
          type='email'
          className='w-full'
          onChange={(e) => {
            setError('');
            setRequiredProvider(undefined);
            setEmail(e.target.value);
          }}
          value={email}
          placeholder={t('signIn.pleaseInputYourEmail')}
          disabled={loading}
          onKeyDown={(e) => {
            if (createHotkey(HOT_KEY_NAME.ENTER)(e.nativeEvent)) {
              void submit('email');
            }
          }}
        />
        {error && (
          <div id={`${emailId}-error`} role='alert' className='help-text text-xs text-text-error'>
            {error}
          </div>
        )}
      </div>

      {requiredProvider ? (
        <>
          <p className='w-full text-center text-sm text-text-secondary' role='status'>
            {t('web.organizationRequiresSso')}
          </p>
          <Button
            data-testid='login-required-sso-button'
            onClick={() => void submit('email')}
            size='lg'
            className='h-auto w-full whitespace-normal break-words'
            loading={loading}
          >
            {t('web.continueWithProvider', {
              provider: requiredProvider.label,
              interpolation: { escapeValue: false },
            })}
          </Button>
        </>
      ) : (
        <>
          <Button
            data-testid='login-magic-link-button'
            onClick={() => void submit('email')}
            size='lg'
            className='w-full'
            loading={loading}
          >
            {loading ? (
              <>
                <Progress />
                {t('loading')}
              </>
            ) : (
              t('signIn.signInWithEmail')
            )}
          </Button>
          <Button
            data-testid='login-password-button'
            variant='outline'
            onClick={() => void submit('password')}
            size='lg'
            className='w-full'
            disabled={loading}
          >
            {t('signIn.signInWithPassword')}
          </Button>
        </>
      )}
    </div>
  );
}

export default EmailLogin;
