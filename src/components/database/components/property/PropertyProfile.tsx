import { useTranslation } from 'react-i18next';

import { useFieldSelector } from '@/application/database-yjs';
import { useUpdatePropertyIconDispatch, useUpdatePropertyNameDispatch } from '@/application/database-yjs/dispatch';
import { YjsDatabaseKey } from '@/application/types';
import { CustomIconPopover } from '@/components/_shared/cutsom-icon';
import FieldCustomIcon from '@/components/database/components/field/FieldCustomIcon';
import { selectNameOnMount } from '@/components/database/components/property/focusMenuInput';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';
import { createHotkey, HOT_KEY_NAME } from '@/utils/hotkeys';
import { Log } from '@/utils/log';

import type { HTMLAttributes, ReactNode } from 'react';

function PropertyProfile({
  fieldId,
  onNext,
  onEnter,
  ...props
}: {
  fieldId: string;
  onNext?: () => void;
  onEnter?: () => void;
} & HTMLAttributes<HTMLDivElement>) {
  const { t } = useTranslation();
  const { field } = useFieldSelector(fieldId);
  const name = field?.get(YjsDatabaseKey.name);
  const updateDispatch = useUpdatePropertyNameDispatch(fieldId);
  const updateIcon = useUpdatePropertyIconDispatch(fieldId);

  if (!field) {
    return null;
  }

  return (
    <PropertyProfileContent
      {...props}
      name={name ?? ''}
      onNameChange={updateDispatch}
      onNext={onNext}
      onEnter={onEnter}
      icon={
        <CustomIconPopover
          tabs={['icon']}
          defaultActiveTab={'icon'}
          enableColor={false}
          removeIcon={() => {
            updateIcon('');
          }}
          onSelectIcon={(icon) => {
            Log.debug(icon);
            updateIcon(icon.value);
          }}
        >
          <Button variant={'outline'} className={'h-8 w-8 p-0'} aria-label={t('disclosureAction.changeIcon')}>
            <FieldCustomIcon fieldId={fieldId} className={'h-5 w-5 text-text-secondary'} />
          </Button>
        </CustomIconPopover>
      }
    />
  );
}

/** Shared name/icon header; immutable system properties omit the mutation callbacks. */
export function PropertyProfileContent({
  name,
  icon,
  onNameChange,
  onNext,
  onEnter,
  ...props
}: {
  name: string;
  icon: ReactNode;
  onNameChange?: (name: string) => void;
  onNext?: () => void;
  onEnter?: () => void;
} & HTMLAttributes<HTMLDivElement>) {
  const { t } = useTranslation();

  return (
    <div
      {...props}
      className={cn(
        'flex w-full items-center justify-center gap-[10px] !p-0 hover:!bg-transparent focus:!bg-transparent',
        props.className
      )}
    >
      {icon}
      <Input
        data-testid={'property-name-input'}
        aria-label={t('board.propertyName')}
        readOnly={!onNameChange}
        ref={selectNameOnMount}
        value={name}
        className={'flex-1'}
        onInput={(e) => {
          const target = e.target as HTMLInputElement;

          onNameChange?.(target.value);
        }}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (createHotkey(HOT_KEY_NAME.DOWN)(e.nativeEvent)) {
            e.preventDefault();
            e.currentTarget.blur();
            onNext?.();
            return;
          }

          if (createHotkey(HOT_KEY_NAME.ENTER)(e.nativeEvent)) {
            e.preventDefault();
            e.stopPropagation();
            const target = e.target as HTMLInputElement;

            onNameChange?.(target.value);
            onEnter?.();
            return;
          }
        }}
      />
    </div>
  );
}

export default PropertyProfile;
