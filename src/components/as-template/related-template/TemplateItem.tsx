import React from 'react';

import { TemplateSummary, TemplateCategory } from '@/application/template.type';
import { templatePreviewUrl, usePublishedTemplateUrl } from '@/components/as-template/usePublishedTemplateUrl';
import CreatorAvatar from '@/components/as-template/creator/CreatorAvatar';

function TemplateItem({ template, category }: { template: TemplateSummary; category: TemplateCategory }) {
  const { url } = usePublishedTemplateUrl(template.view_id);

  return (
    <>
      <div
        className={'relative rounded-[16px] pt-4 px-4 h-[230px] w-full overflow-hidden'}
        style={{
          backgroundColor: category?.bg_color,
        }}
      >
        {url && <iframe
          loading={'lazy'}
          className={'w-full h-full'}
          src={templatePreviewUrl(url, true)}
        />}
      </div>
      <div className={'template-info'}>
        <div className={'template-creator'}>
          <div className={'avatar'}>
            <CreatorAvatar
              size={40}
              src={template.creator.avatar_url}
              name={template.creator.name}
            />
          </div>
          <div className={'right-info'}>
            <div className={'template-name'}>{template.name}</div>
            <div className={'creator-name'}>by {template.creator.name}</div>
          </div>
        </div>
        <div className={'template-desc'}>{template.description}</div>
      </div>
    </>
  );
}

export default React.memo(TemplateItem);
