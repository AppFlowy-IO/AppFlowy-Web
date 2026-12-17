import { Divider } from '@mui/material';
import React from 'react';

import { View } from '@/application/types';
import PublishedPageItem from '@/components/app/publish-manage/PublishedPageItem';


function PublishedPages ({
  publishViews,
  onUnPublish,
  access,
  legacyOwner,
  onClose,
  namespace,
}: {
  publishViews: View[];
  onUnPublish: (viewId: string) => Promise<void>;
  access?: Record<string, { can_manage: boolean }> | null;
  legacyOwner: boolean;
  onClose?: () => void;
  namespace: string;
}) {

  return (
    <div className={'flex flex-col gap-2'}>

      {publishViews.map((view, index) => {
        return <React.StrictMode key={view.view_id}>
          <PublishedPageItem
            namespace={namespace}
            onClose={onClose}
            view={view}
            onUnPublish={onUnPublish}
            legacyOwner={legacyOwner}
            canManage={access === null ? null : access?.[view.view_id]?.can_manage === true}
          />
          {index !== publishViews.length - 1 && <Divider />}

        </React.StrictMode>;
      })}

    </div>
  );
}

export default PublishedPages;
