import { Alert } from '@mui/material';
import i18n from 'i18next';

import { ReactComponent as WarningIcon } from '@/assets/icons/close.svg';
import emptyImageSrc from '@/assets/images/empty.png';
import { useErrorCatalogRevision } from '@/components/main/hooks/useServerErrorCatalog';
import { getErrorMessage } from '@/utils/errors';

import { RenderErrorDetails } from './RenderErrorDetails';

function SomethingError({ error }: { error: Error }) {
  useErrorCatalogRevision();

  return (
    <div className={'flex h-full w-full flex-col items-center justify-center'}>
      <h1 className={'flex items-center gap-4 text-2xl font-bold text-text-primary opacity-70'}>
        <WarningIcon className={'h-12 w-12'} />
        {i18n.isInitialized ? i18n.t('landingPage.error.title') : 'Something went wrong'}
      </h1>
      <Alert className={'max-w-[90%] whitespace-pre-wrap break-words px-6 '} severity={'error'}>
        {getErrorMessage(error)}
        <RenderErrorDetails error={error} />
      </Alert>
      <div className={'mt-4 whitespace-pre text-center text-lg text-text-primary opacity-50'}>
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
      <img src={emptyImageSrc} alt={'AppFlowy'} />
    </div>
  );
}

export default SomethingError;
