import { Button, CircularProgress, InputBase } from '@mui/material';
import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { NormalModal } from '@/components/_shared/modal';
import { getErrorMessage } from '@/utils/errors';
import { openUrl } from '@/utils/url';

export function PublishNameSetting({
  defaultName,
  onClose,
  open,
  onUnPublish,
  updatePublishName,
  url,
}: {
  onClose: () => void;
  open: boolean;
  defaultName: string;
  onUnPublish: () => Promise<void>;
  updatePublishName: (newPublishName: string) => Promise<void>;
  url: string;
}) {
  const [value, setValue] = useState(defaultName);
  const { t } = useTranslation();
  const [publishLoading, setPublishLoading] = useState<boolean>(false);
  const [unPublishLoading, setUnPublishLoading] = useState<boolean>(false);
  const inputId = useId();
  const [saveError, setSaveError] = useState('');
  const failure = t('settings.sites.error.updatePathNameFailed');
  const error = value === '' && defaultName !== '' ? failure : saveError;
  const canSave = value !== '' && value !== defaultName && !publishLoading && !unPublishLoading;

  const handlePublish = async () => {
    if (!canSave) return;

    setSaveError('');
    setPublishLoading(true);

    try {
      await updatePublishName(value);
    } catch (cause) {
      setSaveError(getErrorMessage(cause, failure));
    } finally {
      setPublishLoading(false);
    }
  };

  const handleUnPublish = async () => {
    setUnPublishLoading(true);
    try {
      await onUnPublish();
    } finally {
      setUnPublishLoading(false);
    }
  };

  return (
    <NormalModal
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          onClose?.();
        }

        if (e.key === 'Enter' && e.target instanceof HTMLInputElement && !e.nativeEvent.isComposing) {
          void handlePublish();
        }
      }}
      cancelText={unPublishLoading ? <CircularProgress size={14} /> : t('shareAction.unPublish')}
      okText={t('shareAction.visitSite')}
      cancelButtonProps={{
        disabled: unPublishLoading || publishLoading,
      }}
      onCancel={handleUnPublish}
      onOk={() => {
        void openUrl(url, '_blank');
      }}
      title={<div className={'flex items-center justify-start'}>{t('settings.sites.publishedPage.settings')}</div>}
      open={open}
      onClose={onClose}
    >
      <div className={'flex flex-col gap-1'}>
        <label htmlFor={inputId} className='text-sm text-text-secondary'>
          {t('settings.sites.publishedPage.pathName')}
        </label>
        <div className={'flex items-center gap-2'}>
          <div className={'flex min-w-[300px] items-center rounded-[8px] border border-border-primary px-2 py-1'}>
            <InputBase
              id={inputId}
              size={'small'}
              error={Boolean(error)}
              readOnly={publishLoading || unPublishLoading}
              fullWidth
              value={value}
              inputProps={{
                className: 'pb-0',
                'aria-describedby': error ? inputId + '-error' : undefined,
              }}
              onChange={(e) => {
                setValue(e.target.value);
                setSaveError('');
              }}
            />
          </div>

          <Button
            onClick={handlePublish}
            variant={'outlined'}
            disabled={!canSave}
            color={'inherit'}
            className={'h-[33px]'}
          >
            {publishLoading ? <CircularProgress size={14} /> : t('button.save')}
          </Button>
        </div>
        {error && (
          <div id={inputId + '-error'} role='alert' className='w-0 min-w-full break-words text-sm text-text-error'>
            <div>{failure}</div>
            {error !== failure && <div>{error}</div>}
          </div>
        )}
      </div>
    </NormalModal>
  );
}
