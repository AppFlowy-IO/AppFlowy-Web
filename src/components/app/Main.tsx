import { memo } from 'react';
import { Outlet } from 'react-router-dom';

import { MeetingsProvider } from '@/components/app/meetings/Meetings';

function Main() {
  return (
    <main className={'flex-1'}>
      <MeetingsProvider>
        <Outlet />
      </MeetingsProvider>
    </main>
  );
}

export default memo(Main);
