import React, { lazy, Suspense, useCallback, useContext, useEffect } from 'react';
import { useTranslation } from 'react-i18next';

import { getBreadcrumbVerificationTarget, isVerificationReadOnly } from '@/application/page-verification/breadcrumb';
import {
  CoverType,
  ViewComponentProps,
  ViewIconType,
  ViewLayout,
  ViewMetaCover,
  ViewMetaIcon,
  ViewMetaProps,
} from '@/application/types';
import { isDashboardOwnedView } from '@/application/view-utils';
import { CustomIconPopover } from '@/components/_shared/cutsom-icon';
import { useMobileContext } from '@/components/_shared/hooks/useMobileContext';
import { notify } from '@/components/_shared/notify';
import PageIcon from '@/components/_shared/view-icon/PageIcon';
import { useBreadcrumb } from '@/components/app/app.hooks';
import { PageVerificationControl } from '@/components/page-verification/PageVerificationControl';
import { VerificationHeader } from '@/components/page-verification/VerificationHeader';
import { TitleAutoFocusContext } from '@/components/view-meta/TitleAutoFocusContext';
import TitleEditable from '@/components/view-meta/TitleEditable';
import { useHeaderHover } from '@/components/view-meta/useHeaderHover';
import ViewCover from '@/components/view-meta/ViewCover';
import { ColorEnum } from '@/utils/color';
import { clampCoverOffset, resolveViewCover } from '@/utils/cover';

const DatabaseTitle = lazy(() => import('./DatabaseTitle'));
const AddIconCover = lazy(() => import('@/components/view-meta/AddIconCover'));

const normalizeCover = (cover?: ViewMetaCover | null): ViewMetaCover | null => {
  if (!cover) return null;

  return {
    ...cover,
    offset: clampCoverOffset(cover.offset),
  };
};

export function ViewMetaPreview({
  showVerification = true,
  icon: iconProp,
  cover: coverProp,
  name,
  extra,
  readOnly = true,
  viewId,
  workspaceId,
  updatePage,
  onEnter,
  maxWidth,
  uploadFile,
  layout,
  onFocus,
  updatePageIcon,
  updatePageName,
  databaseTitleContext,
}: ViewMetaProps & { databaseTitleContext?: ViewComponentProps }) {
  // The breadcrumb leaves out the view of a dashboard widget, and so shows no status for it.
  const crumbs = useBreadcrumb()?.filter((view) => !isDashboardOwnedView(view));
  const hasBreadcrumbStatus = !!viewId && getBreadcrumbVerificationTarget(crumbs)?.view_id === viewId;
  const [cover, setCover] = React.useState<ViewMetaCover | null>(normalizeCover(coverProp));
  const [icon, setIcon] = React.useState<ViewMetaIcon | null>(iconProp || null);
  const [focusedTitleViewId, setFocusedTitleViewId] = React.useState<string>();
  const autoFocusTitle = useContext(TitleAutoFocusContext);

  const handleTitleFocus = useCallback(() => {
    setFocusedTitleViewId(viewId);
    onFocus?.();
  }, [onFocus, viewId]);

  useEffect(() => {
    setCover(normalizeCover(coverProp));
  }, [coverProp]);

  useEffect(() => {
    setIcon(iconProp || null);
  }, [iconProp]);

  const resolvedCover = resolveViewCover(cover);
  const { t } = useTranslation();

  const { ref, isHover } = useHeaderHover();
  const inPhoneLayout = useMobileContext();
  const verification = {
    targetId: viewId,
    workspaceId,
    readOnly: isVerificationReadOnly(crumbs, viewId, readOnly),
  };

  const handleUpdateIcon = React.useCallback(
    async (icon: { ty: ViewIconType; value: string }) => {
      if (!updatePageIcon || !viewId) return;
      setIcon(icon);
      try {
        await updatePageIcon(viewId, icon);
        // eslint-disable-next-line
      } catch (e: any) {
        notify.error(e.message);
      }
    },
    [updatePageIcon, viewId]
  );

  const handleUpdateName = React.useCallback(
    async (newName: string) => {
      if (!updatePageName || !viewId) return;
      try {
        if (name === newName) return;
        await updatePageName(viewId, newName);
        // eslint-disable-next-line
      } catch (e: any) {
        notify.error(e.message);
      }
    },
    [name, updatePageName, viewId]
  );

  const handleUpdateCover = React.useCallback(
    async (newCover?: ViewMetaCover) => {
      if (!updatePage || !viewId) return;
      const normalizedCover = normalizeCover(newCover);

      setCover(normalizedCover);

      try {
        await updatePage(viewId, {
          icon: icon || {
            ty: ViewIconType.Emoji,
            value: '',
          },
          name: name || '',
          extra: {
            ...(extra || {}),
            cover: normalizedCover || undefined,
          },
        });
        // eslint-disable-next-line
      } catch (e: any) {
        notify.error(e.message);
      }
    },
    [extra, icon, name, updatePage, viewId]
  );

  const onUploadFile = useCallback(
    async (file: File) => {
      if (!uploadFile) return Promise.reject();
      return uploadFile(file);
    },
    [uploadFile]
  );

  return (
    <div data-view-meta-preview className={'flex w-full flex-col items-center'}>
      {cover && (
        <ViewCover
          onUpdateCover={handleUpdateCover}
          coverType={resolvedCover?.coverType}
          coverValue={resolvedCover?.coverValue}
          onRemoveCover={handleUpdateCover}
          readOnly={readOnly}
          layout={layout}
          coverOffset={cover?.offset}
        />
      )}
      <div ref={ref} data-testid='view-meta-hover-area' className={'relative flex w-full flex-col overflow-hidden'}>
        <div
          style={{
            height: layout === ViewLayout.Document ? '40px' : '32px',
          }}
          className={'relative flex w-full justify-center max-sm:h-[32px]'}
        >
          {(!readOnly || (showVerification && !inPhoneLayout)) && (
            <Suspense>
              <AddIconCover
                visible={isHover}
                hasIcon={!!icon?.value}
                hasCover={!!cover?.value}
                onUpdateIcon={handleUpdateIcon}
                onAddCover={() => {
                  void handleUpdateCover({
                    type: CoverType.NormalColor,
                    value: ColorEnum.Tint1,
                    offset: 0,
                  });
                }}
                maxWidth={maxWidth}
                onUploadFile={onUploadFile}
                readOnly={readOnly}
              >
                {showVerification && !inPhoneLayout && (
                  <PageVerificationControl
                    {...verification}
                    showAction={isHover}
                    displayMode={hasBreadcrumbStatus ? 'action' : 'all'}
                  />
                )}
              </AddIconCover>
            </Suspense>
          )}
        </div>
        <div
          style={{
            marginBottom: layout === ViewLayout.Document ? '24px' : '16px',
          }}
          className={`relative flex w-full flex-col items-center overflow-visible`}
        >
          <h1
            style={{
              width: maxWidth || '100%',
              fontSize: layout === ViewLayout.Document ? '2.5rem' : '26px',
            }}
            className={
              'flex min-w-0 max-w-full gap-4 overflow-hidden whitespace-pre-wrap break-words break-all px-24 font-bold max-md:text-[26px] max-sm:px-6'
            }
          >
            {icon?.value ? (
              <CustomIconPopover
                enable={!readOnly}
                removeIcon={() => {
                  void handleUpdateIcon({
                    ty: ViewIconType.Emoji,
                    value: '',
                  });
                }}
                onSelectIcon={(icon) => {
                  if (icon.ty === ViewIconType.Icon) {
                    void handleUpdateIcon({
                      ty: ViewIconType.Icon,
                      value: JSON.stringify({
                        color: icon.color,
                        groupName: icon.value.split('/')[0],
                        iconName: icon.value.split('/')[1],
                      }),
                    });
                    return;
                  }

                  void handleUpdateIcon(icon);
                }}
                onUploadFile={onUploadFile}
              >
                <div
                  className={`view-icon flex h-[1.25em] w-[1.25em] items-center justify-center px-1.5 ${
                    readOnly ? 'cursor-default' : 'cursor-pointer hover:bg-fill-content-hover '
                  }`}
                >
                  <PageIcon
                    view={{
                      icon,
                      layout: ViewLayout.Document,
                    }}
                    className={'flex h-[90%] w-[90%] min-w-[36px] items-center justify-center'}
                  />
                </div>
              </CustomIconPopover>
            ) : null}
            {databaseTitleContext && viewId && (updatePage || extra?.title_rich_text) ? (
              <Suspense fallback={<span>{name}</span>}>
                <DatabaseTitle
                  key={JSON.stringify([databaseTitleContext.workspaceId, viewId])}
                  context={databaseTitleContext}
                  viewId={viewId}
                  name={name || ''}
                  extra={extra}
                  icon={icon}
                  updatePage={updatePage}
                  updatePageName={updatePageName}
                  readOnly={readOnly || databaseTitleContext.canWrite === false || !updatePage}
                  autoFocus={autoFocusTitle && focusedTitleViewId !== viewId}
                  onFocus={handleTitleFocus}
                />
              </Suspense>
            ) : !readOnly && viewId ? (
              <>
                <TitleEditable
                  // Permission revalidation temporarily mounts the read-only
                  // title. Restoring edit access must not steal focus or scroll.
                  autoFocus={autoFocusTitle && focusedTitleViewId !== viewId}
                  onFocus={handleTitleFocus}
                  viewId={viewId}
                  name={name || ''}
                  onUpdateName={handleUpdateName}
                  onEnter={onEnter}
                />
              </>
            ) : (
              <>
                <div
                  style={{
                    wordBreak: 'break-word',
                  }}
                  className={
                    'relative flex-1 cursor-text whitespace-pre-wrap break-words empty:before:text-text-tertiary empty:before:content-[attr(data-placeholder)] focus:outline-none'
                  }
                  data-placeholder={t('menuAppHeader.defaultNewPageName')}
                  contentEditable={false}
                >
                  {name}
                </div>
              </>
            )}
          </h1>
          {showVerification && inPhoneLayout && (
            <VerificationHeader
              {...verification}
              style={{ width: maxWidth || '100%' }}
              className='px-24 pt-2 max-sm:px-6'
            />
          )}
        </div>
      </div>
    </div>
  );
}

export default ViewMetaPreview;
