import { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

import { ViewIconType } from '@/application/types';
import { ReactComponent as AddIcon } from '@/assets/icons/emoji.svg';
import { ReactComponent as AddCover } from '@/assets/icons/image.svg';
import { ReactComponent as SmileIcon } from '@/assets/icons/smile.svg';
import { CustomIconPopover } from '@/components/_shared/cutsom-icon';
import { cn } from '@/lib/utils';

import HeaderToolbarButton from './HeaderToolbarButton';

function AddIconCover({
  hasIcon,
  hasCover,
  onUpdateIcon,
  onAddCover,
  maxWidth,
  visible,
  onUploadFile,
  iconTabs,
  defaultIconTab,
  contentClassName,
  variant = 'default',
  readOnly = false,
  children,
}: {
  visible: boolean;
  hasIcon: boolean;
  hasCover: boolean;
  onUpdateIcon?: (icon: { ty: ViewIconType; value: string }) => void;
  onAddCover?: () => void;
  maxWidth?: number;
  onUploadFile: (file: File) => Promise<string>;
  iconTabs?: ['emoji' | 'icon' | 'upload'];
  defaultIconTab?: 'emoji' | 'icon' | 'upload';
  contentClassName?: string;
  variant?: 'default' | 'peek';
  readOnly?: boolean;
  children?: ReactNode;
}) {
  const { t } = useTranslation();
  const buttonClassName = cn('max-sm:!hidden', !visible && 'invisible');
  const addCover =
    !readOnly && !hasCover ? (
      <HeaderToolbarButton className={buttonClassName} onClick={onAddCover}>
        <AddCover className='h-5 w-5 text-icon-primary' />
        {t('document.plugins.cover.addCover')}
      </HeaderToolbarButton>
    ) : null;

  return (
    <div
      style={{
        width: maxWidth ? `${maxWidth}px` : '100%',
      }}
      className={cn(
        'flex h-full min-w-0 max-w-full items-end justify-start gap-2 px-24 max-sm:px-6',
        !children && 'max-sm:hidden',
        variant === 'peek' && 'row-peek-banner-controls',
        contentClassName
      )}
    >
      {variant === 'peek' ? addCover : null}
      {!readOnly && !hasIcon && (
        <CustomIconPopover
          tabs={iconTabs}
          defaultActiveTab={defaultIconTab}
          onSelectIcon={(icon) => {
            if (icon.ty === ViewIconType.Icon) {
              onUpdateIcon?.({
                ty: ViewIconType.Icon,
                value: JSON.stringify({
                  color: icon.color,
                  groupName: icon.value.split('/')[0],
                  iconName: icon.value.split('/')[1],
                }),
              });
              return;
            }

            onUpdateIcon?.(icon);
          }}
          removeIcon={() => {
            onUpdateIcon?.({ ty: ViewIconType.Emoji, value: '' });
          }}
          onUploadFile={onUploadFile}
        >
          <HeaderToolbarButton className={buttonClassName} data-testid='add-icon-button'>
            {variant === 'peek' ? (
              <SmileIcon className='h-5 w-5 text-icon-primary' />
            ) : (
              <AddIcon className='h-5 w-5 text-icon-primary' />
            )}
            {t('document.plugins.cover.addIcon')}
          </HeaderToolbarButton>
        </CustomIconPopover>
      )}
      {variant === 'default' ? addCover : null}
      {/* On a touch screen it is shown before the others, which would leave a gap in front of it. */}
      {children && <div className='flex items-center [@media(hover:none)]:order-first'>{children}</div>}
    </div>
  );
}

export default AddIconCover;
