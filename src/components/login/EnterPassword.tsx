import { getErrorMessage } from '@/utils/errors';
import { useRef, useState } from 'react';
import { Trans, useTranslation } from 'react-i18next';

import { AuthService } from '@/application/services/domains';
import { buildLoginUrl } from '@/application/session/sign_in';
import { LOGIN_ACTION } from '@/components/login/const';
import { LoginStep } from '@/components/login/LoginStep';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { PasswordInput } from '@/components/ui/password-input';
import { Progress } from '@/components/ui/progress';
import { cn } from '@/lib/utils';
import { createHotkey, HOT_KEY_NAME } from '@/utils/hotkeys';

export function EnterPassword({ email, redirectTo }: { email: string; redirectTo: string }) {
  const { t } = useTranslation();
  const [loading, setLoading] = useState(false);
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const submittingRef = useRef(false);

  const handleSubmit = async (e: React.MouseEvent<HTMLButtonElement> | React.KeyboardEvent<HTMLInputElement>) => {
    e.preventDefault();
    if (submittingRef.current) return;

    submittingRef.current = true;
    setLoading(true);
    setError('');
    try {
      await AuthService.signInWithPassword({ email, password, redirectTo });
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
    } catch (error: any) {
      setError(getErrorMessage(error));
    } finally {
      submittingRef.current = false;
      setLoading(false);
    }
  };

  return (
    <LoginStep title={t('signIn.enterPassword')}>
      <div className={'w-full text-center text-sm'}>
        <Trans
          i18nKey='signIn.enterPasswordTip'
          components={{ email: <span className={'font-semibold'}>{email}</span> }}
        />
      </div>
      <div className={'flex w-full flex-col gap-2'}>
        <div className={'flex flex-col gap-1'}>
          <Label htmlFor='login-password'>{t('signIn.passwordHint')}</Label>
          <PasswordInput
            id='login-password'
            data-testid='password-input'
            autoFocus
            size={'md'}
            className={'w-full'}
            onChange={(e) => {
              setError('');
              setPassword(e.target.value);
            }}
            value={password}
            placeholder={t('signIn.enterPassword')}
            variant={error ? 'destructive' : 'default'}
            disabled={loading}
            onKeyDown={(e) => {
              if (createHotkey(HOT_KEY_NAME.ENTER)(e.nativeEvent)) {
                void handleSubmit(e);
              }
            }}
          />
          {error && <div className={cn('help-text text-xs text-text-error')}>{error}</div>}
        </div>
        <Button
          variant={'link'}
          onClick={() => {
            window.location.href = buildLoginUrl({
              action: LOGIN_ACTION.RESET_PASSWORD,
              email,
              redirectTo,
            });
          }}
          disabled={loading}
          className='self-end p-0 text-sm'
        >
          {t('signIn.forgotPassword')}
        </Button>
      </div>
      <Button
        data-testid='password-submit-button'
        loading={loading}
        size={'lg'}
        className={'w-full'}
        onClick={handleSubmit}
      >
        {loading ? (
          <>
            <Progress />
            {t('verifying')}
          </>
        ) : (
          t('signIn.continueToSignInWithPassword')
        )}
      </Button>
      <Button
        variant={'link'}
        onClick={() => {
          window.location.href = buildLoginUrl({ redirectTo });
        }}
        disabled={loading}
        className={'w-full'}
      >
        {t('backToLogin')}
      </Button>
    </LoginStep>
  );
}
