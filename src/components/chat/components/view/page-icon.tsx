import DOMPurify from 'dompurify';
import { useEffect, useMemo, useState } from 'react';

import ViewIcon from '@/components/_shared/view-icon/ViewIcon';
import { getIcon, renderColor } from '@/components/chat/lib/utils';
import { View, ViewIconType } from '@/components/chat/types';
import { cn } from '@/lib/utils';

function PageIcon({ view }: { view: View }) {
  const icon = view.icon;

  const [iconSvg, setIconSvg] = useState<string | null>(null);
  const [iconColor, setIconColor] = useState<string | null>(null);
  const isEmoji = icon?.ty === ViewIconType.Emoji;

  useEffect(() => {
    if (isEmoji || !icon) return;
    void (async () => {
      const iconValue = icon.value;

      const iconJson = iconValue ? JSON.parse(iconValue) : null;

      if (iconJson) {
        const svg = await getIcon(`${iconJson.groupName}/${iconJson.iconName}`);

        if (svg) {
          setIconSvg(svg);
        }

        setIconColor(iconJson.color);
      }
    })();
  }, [icon, isEmoji, view.extra]);

  const customIcon = useMemo(() => {
    const cleanSvg = iconSvg
      ? DOMPurify.sanitize(
          iconSvg
            .replace('black', iconColor ? renderColor(iconColor) : 'black')
            .replace('<svg', '<svg width="100%" height="100%"'),
          {
            USE_PROFILES: { svg: true, svgFilters: true },
          }
        )
      : '';

    return (
      <span className={cn('flex h-5 w-5 items-center justify-center rounded-md')}>
        <span
          dangerouslySetInnerHTML={{
            __html: cleanSvg,
          }}
        />
      </span>
    );
  }, [iconColor, iconSvg]);

  if (!icon || !icon.value) {
    return <ViewIcon layout={Number(view.layout)} size='small' />;
  }

  if (isEmoji) {
    return (
      <span
        className={'flex items-center justify-center'}
        style={{
          width: 20,
          height: 20,
        }}
      >
        {icon.value}
      </span>
    );
  }

  return customIcon;
}

export default PageIcon;
