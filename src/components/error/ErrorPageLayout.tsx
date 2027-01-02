import { type ReactNode } from 'react';

import emptyImageSrc from '@/assets/images/empty.png';

function ErrorPageLayout({ children }: { children: ReactNode }) {
  // Only the illustration may shrink. Keep the start of a long message reachable.
  return (
    <div className='flex h-full w-full flex-col items-center overflow-auto px-4 [justify-content:safe_center]'>
      <div className='flex w-full shrink-0 flex-col items-center'>{children}</div>
      <img
        src={emptyImageSrc}
        alt=''
        className='min-h-0 object-contain'
        onError={(event) => {
          event.currentTarget.hidden = true;
        }}
      />
    </div>
  );
}

export default ErrorPageLayout;
