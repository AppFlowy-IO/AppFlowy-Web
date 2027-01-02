import { ReactComponent as TrashIcon } from '@/assets/icons/delete.svg';

import ErrorPageLayout from './ErrorPageLayout';

const DeletedPageComponent = () => {
  return (
    <ErrorPageLayout>
      <div className={'flex items-center gap-4  text-2xl font-bold text-function-error'}>
        <TrashIcon className={'h-12 w-12 opacity-70'} />
        Page Deleted
      </div>
      <div className={'mb-8 mt-4 whitespace-pre-wrap break-words text-center text-base text-text-primary opacity-80'}>
        You can restore it from the trash or create a new page
      </div>
    </ErrorPageLayout>
  );
};

export default DeletedPageComponent;
