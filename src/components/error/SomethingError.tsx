import { Alert } from '@mui/material';
import i18next, { t } from 'i18next';

import { ReactComponent as WarningIcon } from '@/assets/icons/close.svg';
import { useErrorCatalogRevision } from '@/components/main/hooks/useServerErrorCatalog';
import { getErrorMessage } from '@/utils/errors';

import ErrorPageLayout from './ErrorPageLayout';
import { RenderErrorDetails } from './RenderErrorDetails';

function SomethingError({ error }: { error: Error }) {
  useErrorCatalogRevision();

  return (
    <ErrorPageLayout>
      <h1 className={'flex items-center gap-4 text-2xl font-bold text-text-primary opacity-70'}>
        <WarningIcon className={'h-12 w-12'} />
        {i18next.isInitialized ? t('landingPage.error.title') : 'Something went wrong'}
      </h1>
      <Alert className={'max-w-[90%] whitespace-pre-wrap break-words px-6 '} severity={'error'}>
        {getErrorMessage(error)}
        <RenderErrorDetails error={error} />
      </Alert>
      <div className={'mt-4 whitespace-pre-wrap break-words text-center text-lg text-text-primary opacity-50'}>
        {`We're sorry for inconvenience\n`}
        Submit an issue on our{' '}
        <a
          className={'text-text-action underline'}
          href={'https://github.com/AppFlowy-IO/AppFlowy/issues/new?template=bug_report.yaml'}
        >
          Github
        </a>{' '}
        page that describes your error
      </div>
    </ErrorPageLayout>
  );
}

export default SomethingError;
