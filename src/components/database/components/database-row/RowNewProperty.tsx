import { useTranslation } from 'react-i18next';

import { FieldType, useDatabaseContext } from '@/application/database-yjs';
import { useNewPropertyDispatch } from '@/application/database-yjs/dispatch';
import { ReactComponent as PlusIcon } from '@/assets/icons/plus.svg';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

function RowNewProperty({
  setActivePropertyId,
  templateStyle = false,
}: {
  setActivePropertyId: (id: string) => void;
  templateStyle?: boolean;
}) {
  const { t } = useTranslation();
  const onNewProperty = useNewPropertyDispatch();
  const { canWrite, readOnly } = useDatabaseContext();

  if (readOnly || canWrite === false) return null;

  return (
    <Button
      type='button'
      variant='ghost'
      data-testid={templateStyle ? 'template-new-property' : 'row-new-property'}
      onClick={() => {
        const id = onNewProperty(FieldType.RichText);

        setActivePropertyId(id);
      }}
      className={cn(
        'mx-6 flex h-9 cursor-pointer justify-start gap-1.5 rounded-300 bg-fill-content px-1 py-2 text-sm font-medium text-text-secondary focus-visible:ring-2 focus-visible:ring-border-theme-thick',
        templateStyle && 'mx-1 h-8 w-fit rounded-200 bg-transparent py-1.5 font-normal max-sm:h-10 max-sm:rounded-300 max-sm:text-base'
      )}
    >
      <PlusIcon aria-hidden className='h-5 w-5 text-icon-secondary' />
      {t('grid.field.newProperty')}
    </Button>
  );
}

export default RowNewProperty;
