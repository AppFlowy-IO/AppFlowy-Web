import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { getStyleAsset } from './presentation-client';
import { isScenePicture } from './server-scene';

import type { TemplateLook, TemplatePicture, VersionedId } from './server-contract';

const PAGES = ['opening', 'content', 'closing'] as const;
const pictureKey = ({ assetId, revision }: TemplatePicture) => `${assetId}:${revision}`;

/**
 * The pages of a template on which new slides are designed. Give it the id of the template as `key`: the next version of
 * a template has the same pictures, so its analysis and its review do not read them again.
 */
export default function TemplatePages({ workspaceId, reference, look }: {
  workspaceId: string;
  reference: VersionedId;
  look: TemplateLook;
}) {
  const { t } = useTranslation();
  const [first] = useState({ workspaceId, reference, look });
  const [urls, setUrls] = useState<Record<string, string>>({});

  useEffect(() => {
    const controller = new AbortController();
    const loaded: string[] = [];
    // The opening and the closing page often share a picture.
    const pictures = new Map(PAGES.flatMap((page) => first.look[page].art ?? []).map((art) => [pictureKey(art), art]));

    pictures.forEach(async (picture, key) => {
      try {
        const blob = await getStyleAsset(first, first.reference, picture, controller.signal);

        if (controller.signal.aborted || !isScenePicture(blob)) return;
        const url = URL.createObjectURL(blob);

        loaded.push(url);
        setUrls((current) => ({ ...current, [key]: url }));
      } catch {
        // An older server cannot send it. The page then has its plain color, which is no reason to stop.
      }
    });

    return () => {
      controller.abort();
      loaded.forEach((url) => URL.revokeObjectURL(url));
    };
  }, [first]);

  return (
    <div className='grid grid-cols-3 gap-3'>
      {PAGES.map((page) => {
        const { art, direction } = look[page];
        const url = art && urls[pictureKey(art)];

        return (
          <figure key={page} className='min-w-0'>
            <div
              className='aspect-video overflow-hidden rounded-200 border border-border-primary'
              style={{ backgroundColor: direction.paper }}
            >
              {url && <img alt='' draggable={false} src={url} className='h-full w-full' />}
            </div>
            <figcaption className='mt-1 text-center text-xs text-text-secondary'>
              {t(`presentation.template.${page}`)}
            </figcaption>
          </figure>
        );
      })}
    </div>
  );
}
