import { notify } from '@/components/_shared/notify';
import { i18nInstance } from '@/i18n/config';
import { copyTextToClipboard } from '@/utils/copy';

/** Use the document host, which may be a row page or a drawer, rather than the surrounding route. */
export function blockLinkURL(workspaceId: string, viewId: string, blockId: string, href = window.location.href) {
  const url = new URL(href);

  if (url.pathname.startsWith('/app/') && workspaceId && viewId) {
    url.pathname = `/app/${encodeURIComponent(workspaceId)}/${encodeURIComponent(viewId)}`;
    url.search = '';
  }

  // Published pages keep their public address; neither path carries an editor selection or fragment.
  url.hash = '';
  url.searchParams.set('blockId', blockId);
  return url.href;
}

export async function copyBlockLink(workspaceId: string, viewId: string, blockId: string) {
  try {
    await copyTextToClipboard(blockLinkURL(workspaceId, viewId, blockId));
    notify.success(i18nInstance.t('chat.success.copied'));
  } catch {
    notify.error(i18nInstance.t('shareAction.copyLinkToBlockFailed'));
  }
}
