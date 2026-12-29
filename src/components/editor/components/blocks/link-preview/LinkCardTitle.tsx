import { useRef, useState } from 'react';

import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';

export function LinkCardTitle({ title }: { title: string }) {
  const label = useRef<HTMLDivElement>(null);
  const [shown, setShown] = useState<string>();

  return (
    <Tooltip
      delayDuration={500}
      disableHoverableContent
      open={shown === title}
      onOpenChange={open => {
        const el = label.current;

        setShown(open && el && el.scrollWidth > el.clientWidth ? title : undefined);
      }}
    >
      <TooltipTrigger asChild>
        <div ref={label} className='bookmark-title'>{title}</div>
      </TooltipTrigger>
      <TooltipContent
        className='link-card-title-tooltip break-normal [overflow-wrap:anywhere]'
        side='bottom'
        sideOffset={4}
        contentEditable={false}
      >
        {title}
      </TooltipContent>
    </Tooltip>
  );
}
