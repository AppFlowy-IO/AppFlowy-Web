import { useEffect, useState } from 'react';

import { PublishService } from '@/application/services/domains';
import { normalizeAppRouteId } from '@/utils/url';

/** Template previews share the published page's current route, including after a rename. */
export function usePublishedTemplateUrl(viewId?: string) {
  const id = viewId && normalizeAppRouteId(viewId);
  const [result, setResult] = useState<{ id: string; url?: string }>();

  useEffect(() => {
    if (!id) return;
    let current = true;

    void PublishService.getViewInfo(id)
      .then(({ namespace, publishName }) => {
        if (!current) return;
        const valid = [namespace, publishName].every(
          (part) =>
            typeof part === 'string' &&
            part.length > 0 &&
            !part.includes('/') &&
            !part.includes('\\') &&
            part !== '.' &&
            part !== '..'
        );
        const url = valid
          ? new URL(`/${encodeURIComponent(namespace)}/${encodeURIComponent(publishName)}`, window.location.origin).href
          : undefined;

        setResult({ id, url });
      })
      .catch(() => {
        if (current) setResult({ id });
      });

    return () => {
      current = false;
    };
  }, [id]);

  return { loading: Boolean(id && result?.id !== id), url: id && result?.id === id ? result.url : undefined };
}

export function templatePreviewUrl(viewUrl: string, thumbnail = false): string | undefined {
  let url: URL;

  try {
    url = new URL(viewUrl);
  } catch {
    return;
  }

  if (
    !['https:', 'http:'].includes(url.protocol) ||
    url.origin !== window.location.origin ||
    url.username ||
    url.password ||
    !/^\/[^/]+\/[^/]+\/?$/.test(url.pathname)
  )
    return;

  url.searchParams.delete('v');
  url.searchParams.set('theme', 'light');
  url.searchParams.set('template', 'true');
  if (thumbnail) url.searchParams.set('thumbnail', 'true');
  return url.href;
}

export function openTemplateEditor(viewId: string, viewName: string) {
  const url = new URL('/as-template', window.location.origin);

  url.searchParams.set('viewId', viewId);
  url.searchParams.set('viewName', viewName);
  window.open(url.href, '_blank', 'noopener,noreferrer');
}
