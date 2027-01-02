import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import FileDropzone from '@/components/_shared/file-dropzone/FileDropzone';
import { ALLOWED_IMAGE_EXTENSIONS, UploadImage } from '@/components/_shared/image-upload/UploadImage';
import { notify } from '@/components/_shared/notify';
import { useCurrentWorkspaceIdOptional } from '@/components/app/app.hooks';
import { useAuthenticatedUserIdOptional } from '@/components/main/app.hooks';
import { displayDecodeBox } from '@/utils/display-size-image';
import { acquireDisplaySizeImage } from '@/utils/display-size-image-cache';

import { RecentIcon, recentIcons } from './recentIcons';

interface Props {
  onDone: (url: string) => void;
  uploadAction?: (file: File) => Promise<string>;
}

export function IconUpload({ uploadAction, onDone }: Props) {
  const userId = useAuthenticatedUserIdOptional();
  const workspaceId = useCurrentWorkspaceIdOptional();

  if (!userId || !workspaceId || !uploadAction) return <UploadImage uploadAction={uploadAction} onDone={onDone} />;
  const history = recentIcons(userId, workspaceId);

  return <ScopedUpload key={history.key} history={history} uploadAction={uploadAction} onDone={onDone} />;
}

function ScopedUpload({ history, uploadAction, onDone }: Required<Props> & { history: ReturnType<typeof recentIcons> }) {
  const { t } = useTranslation();
  const [items] = useState(history.list);
  const [busy, setBusy] = useState(false);
  const mounted = useRef(false);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  async function upload(source: File | RecentIcon) {
    if (busy) return;
    setBusy(true);
    try {
      // A private file belongs to its source view. Give the destination its own original.
      const file = source instanceof File ? source : await originalFile(source);

      if (!mounted.current) return;
      const url = await uploadAction(file);

      if (!url || !mounted.current) return;
      history.remember(source instanceof File ? { name: source.name, url } : source);
      onDone(url);
    } catch (error) {
      if (mounted.current) notify.error((error instanceof Error && error.message) || t('button.uploadFailed'));
    } finally {
      if (mounted.current) setBusy(false);
    }
  }

  return (
    <>
      <div className='min-h-0 flex-1'>
        <FileDropzone
          onChange={([file]) => file && void upload(file)}
          buttonClassName='!min-h-0'
          accept={ALLOWED_IMAGE_EXTENSIONS.join(',')}
          loading={busy}
        />
      </div>
      {items.length > 0 && (
        <div className='hidden pt-3 has-[img]:block'>
          <div className='mb-1 text-sm text-text-secondary'>{t('sideBar.recent')}</div>
          <div className='flex flex-wrap gap-1'>
            {items.map((item) => (
              <Preview key={item.url} item={item} disabled={busy} onClick={() => void upload(item)} />
            ))}
          </div>
        </div>
      )}
    </>
  );
}

function Preview({ item, disabled, onClick }: { item: RecentIcon; disabled: boolean; onClick: () => void }) {
  const [src, setSrc] = useState<string | null>(null);

  useEffect(() => {
    const preview = acquireDisplaySizeImage(item.url, displayDecodeBox(24, 24, window.devicePixelRatio), 'contain');

    void preview.url.then(setSrc);
    return preview.release;
  }, [item.url]);

  if (!src) return null;

  return (
    <button
      type='button'
      title={item.name}
      aria-label={item.name}
      disabled={disabled}
      className='h-8 w-8 rounded p-1 hover:bg-fill-list-hover'
      onClick={onClick}
    >
      <img src={src} alt='' className='h-6 w-6 object-contain' />
    </button>
  );
}

async function originalFile(item: RecentIcon) {
  const original = acquireDisplaySizeImage(item.url, { width: null, height: null }, 'contain');

  try {
    const url = await original.url;

    if (!url) throw new Error();
    const blob = await (await fetch(url)).blob();

    return new File([blob], item.name, { type: blob.type });
  } finally {
    original.release();
  }
}
