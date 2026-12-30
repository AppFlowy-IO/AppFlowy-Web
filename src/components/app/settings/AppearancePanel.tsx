import { useContext } from 'react';
import { useTranslation } from 'react-i18next';

import { ReactComponent as MoonIcon } from '@/assets/icons/moon.svg';
import { ReactComponent as SunIcon } from '@/assets/icons/sun.svg';
import { ThemeModeContext } from '@/components/main/useAppThemeMode';
import { Button } from '@/components/ui/button';

export function AppearancePanel() {
  const { t } = useTranslation();
  const themeMode = useContext(ThemeModeContext);
  const isDark = themeMode?.isDark ?? false;

  return (
    <div data-testid='appearance-panel' className='flex h-full min-h-0 flex-1 flex-col overflow-hidden'>
      <div className='border-b border-border-primary px-8 py-5'>
        <h2 className='text-xl font-semibold text-text-primary'>{t('settings.menu.appearance')}</h2>
        <p className='mt-1 text-sm text-text-secondary'>{t('settings.appearancePage.description')}</p>
      </div>

      <div className='appflowy-scroller flex-1 overflow-y-auto px-8 py-6'>
        <section className='flex flex-wrap items-center justify-between gap-4 py-4'>
          <div className='min-w-0'>
            <h3 className='text-base font-semibold text-text-primary'>{t('settings.appearancePage.theme.title')}</h3>
            <p className='mt-1 text-sm text-text-secondary'>{t('settings.appearancePage.theme.description')}</p>
          </div>
          <div role='group' aria-label={t('settings.appearancePage.theme.title')} className='flex shrink-0 gap-2'>
            <Button
              type='button'
              variant={isDark ? 'outline' : 'default'}
              aria-pressed={!isDark}
              data-testid='appearance-theme-light'
              onClick={() => themeMode?.setDark(false)}
            >
              <SunIcon className='h-4 w-4' />
              {t('settings.appearance.themeMode.light')}
            </Button>
            <Button
              type='button'
              variant={isDark ? 'default' : 'outline'}
              aria-pressed={isDark}
              data-testid='appearance-theme-dark'
              onClick={() => themeMode?.setDark(true)}
            >
              <MoonIcon className='h-4 w-4' />
              {t('settings.appearance.themeMode.dark')}
            </Button>
          </div>
        </section>
      </div>
    </div>
  );
}

export default AppearancePanel;
