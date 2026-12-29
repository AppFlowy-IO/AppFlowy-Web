import { Checkbox } from '@mui/material';
import { debounce } from 'lodash-es';
import React, { useMemo } from 'react';

import { TemplateSummary } from '@/application/template.type';
import { templatePreviewUrl, usePublishedTemplateUrl } from '@/components/as-template/usePublishedTemplateUrl';
import { RichTooltip } from '@/components/_shared/popover';

function CategoryTemplateItem ({
  onChange,
  isSelected,
  template,

}: {
  template: TemplateSummary;
  isSelected: boolean;
  onChange: (checked: boolean) => void;
}) {
  const [open, setOpen] = React.useState(false);
  const debounceOpen = useMemo(() => {
    return debounce(() => {
      setOpen(true);
    }, 1000);
  }, []);
  const debounceClose = useMemo(() => {
    return debounce(() => {
      debounceOpen.cancel();
      setOpen(false);
    }, 100);
  }, [debounceOpen]);

  const { url } = usePublishedTemplateUrl(open ? template.view_id : undefined);
  const iframePreview = useMemo(() => {
    if (!url) return <></>;
    return <iframe
      onMouseLeave={debounceClose}
      onMouseEnter={() => {
        debounceClose.cancel();
        debounceOpen();
      }}
      loading={'lazy'}
      src={templatePreviewUrl(url, true)}
      className={'aspect-video h-[230px]'}
    />;
  }, [url, debounceOpen, debounceClose]);

  return (
    <div
      key={template.view_id}
      className={`template-item ${isSelected ? 'selected' : ''}`}

    >
      <div className={'flex flex-col gap-1 overflow-hidden'}>
        <div className={'flex items-center overflow-hidden gap-2 w-full '}
        >
          <Checkbox checked={isSelected} onChange={(e) => onChange(e.target.checked)} />
          <RichTooltip placement={'bottom-start'} content={iframePreview} open={open && Boolean(url)} onClose={debounceClose}>
            <div
              onMouseEnter={() => {
                debounceClose.cancel();
                debounceOpen();
              }}
              onMouseLeave={debounceClose}
              className={'flex-1 hover:underline cursor-pointer whitespace-nowrap truncate font-medium '}
            >{template.name}</div>
          </RichTooltip>

        </div>
      </div>
    </div>
  );
}

export default React.memo(CategoryTemplateItem);