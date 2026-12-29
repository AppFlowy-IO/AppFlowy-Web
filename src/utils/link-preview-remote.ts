import type { LinkPreviewData, LinkPreviewProvider } from '@/utils/link-preview';

const REMOTE_PREVIEW_ENDPOINT = '/api/link-preview';

const REMOTE_PREVIEW_PRIORITY = 60;

export const appflowyLinkPreviewProvider: LinkPreviewProvider = {
  id: 'appflowy-unfurl',
  priority: REMOTE_PREVIEW_PRIORITY,
  canHandle: (context) => {
    const protocol = context.parsedUrl?.protocol;

    return protocol === 'http:' || protocol === 'https:';
  },
  async fetch(context) {
    const target = context.parsedUrl && new URL(context.parsedUrl.href);

    if (!target || !['http:', 'https:'].includes(target.protocol) || target.username || target.password) return undefined;
    // A fragment is client-side state and is never needed for an HTTP preview.
    target.hash = '';
    const endpoint = `${REMOTE_PREVIEW_ENDPOINT}?url=${encodeURIComponent(target.href)}`;
    const response = await fetch(endpoint, { signal: context.signal });

    if (!response.ok) return undefined;

    let data: Partial<LinkPreviewData> | null = null;

    try {
      data = (await response.json()) as Partial<LinkPreviewData>;
    } catch {
      return undefined;
    }

    if (!data || !data.title) return undefined;

    return {
      title: data.title,
      description: data.description ?? '',
      ...(data.siteName ? { siteName: data.siteName } : {}),
      ...(data.image?.url ? { image: { url: data.image.url } } : {}),
      ...(data.logo?.url ? { logo: { url: data.logo.url } } : {}),
      ...(data.logoDark?.url ? { logoDark: { url: data.logoDark.url } } : {}),
    };
  },
};
