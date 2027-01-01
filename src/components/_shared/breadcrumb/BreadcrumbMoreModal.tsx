import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';

import { UIVariant, View } from '@/application/types';
import BreadcrumbItem from '@/components/_shared/breadcrumb/BreadcrumbItem';
import { BreadcrumbMark } from '@/components/_shared/breadcrumb/BreadcrumbVerification';
import { NormalModal } from '@/components/_shared/modal';

function BreadcrumbMoreModal({
  open,
  onClose,
  crumbs,
  openPage,
  toView,
  variant,
}: {
  open: boolean;
  onClose: () => void;
  crumbs: View[];
  openPage: View;
  toView?: (viewId: string) => Promise<void>;
  variant?: UIVariant;
}) {
  const { t } = useTranslation();
  const title = useMemo(() => {
    return (
      <div className={'flex items-center gap-2'}>
        <div className={'flex-1 text-center font-semibold'}>{t('breadcrumbs.label')}</div>
      </div>
    );
  }, [t]);

  return (
    <NormalModal
      title={title}
      okButtonProps={{
        className: 'hidden',
      }}
      cancelButtonProps={{
        className: 'hidden',
      }}
      open={open}
      onClose={onClose}
    >
      <div className={'flex min-w-[350px] flex-col justify-start gap-2 max-sm:min-w-full'}>
        {crumbs.map((crumb, index) => (
          <div
            key={crumb.view_id}
            onClick={() => {
              if (crumb.extra?.is_space) return;
              onClose();
            }}
            className={`flex items-center gap-2 ${
              !crumb.extra?.is_space ? 'cursor-pointer hover:bg-fill-content-hover' : ''
            } rounded-[8px] py-1.5`}
            style={{
              paddingLeft: (index + 1) * 16,
            }}
          >
            {index !== 0 && <div className={'text-text-secondary'}> {'-'} </div>}
            <BreadcrumbItem
              crumb={crumb}
              toView={toView}
              variant={variant}
              disableClick={crumb === openPage}
            >
              <BreadcrumbMark crumbs={crumbs} crumb={crumb} variant={variant} />
            </BreadcrumbItem>
          </div>
        ))}
      </div>
    </NormalModal>
  );
}

export default BreadcrumbMoreModal;
