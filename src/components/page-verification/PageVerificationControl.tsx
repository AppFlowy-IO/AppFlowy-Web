import { CSSProperties, useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { ClientValidationError } from '@/application/errors/client-validation-error';
import { useDatabaseVerification } from '@/application/page-verification/database';
import { PageVerification, VerificationExpiration, verificationTooltip } from '@/application/page-verification/types';
import { removePageVerification, verifyPage } from '@/application/services/js-services/http/page-verification-api';
import { ReactComponent as VerifyIcon } from '@/assets/icons/verify.svg';
import { wordInPath } from '@/components/_shared/breadcrumb/narrow-path';
import { notify } from '@/components/_shared/notify';
import { PropertyActionConfirm } from '@/components/database/components/property/PropertyActionConfirm';
import { Button } from '@/components/ui/button';
import { Popover, PopoverAnchor, PopoverTrigger } from '@/components/ui/popover';
import { preventTooltipOnFocus, Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import HeaderToolbarButton from '@/components/view-meta/HeaderToolbarButton';
import { cn } from '@/lib/utils';
import { getErrorMessage } from '@/utils/errors';

import { useDayFormat } from './useDayFormat';
import { useDoublePressGuard } from './useDoublePressGuard';
import { usePageVerification } from './usePageVerification';
import { VerificationPeriod } from './VerificationPanels';
import { VerificationAction, VerificationPopover } from './VerificationPopover';
import { VerificationStatusIcon } from './VerificationStatusIcon';
import { VerificationUpgrade } from './VerificationUpgrade';

/** A slow server does not hold back the message of a failed request for long. */
const MAX_REFRESH_MS = 2_000;
const wait = (ms: number) => new Promise<undefined>((resolve) => setTimeout(() => resolve(undefined), ms));

/** Stretches the button of a value over the cell around it. */
const wholeCell = "after:absolute after:inset-0 after:content-['']";

/** The status of a page or row with its details, or the button to verify it. Page headers and cells use it. */
export function PageVerificationControl({
  targetId,
  workspaceId: workspaceProp,
  showAction = true,
  readOnly = false,
  displayMode = 'all',
  wrap = false,
  placeholder,
  expectedPropertyId,
  style,
  editing,
  setEditing,
}: {
  /** Native cells must match the Cloud generation bound to their field. */
  expectedPropertyId?: string;
  targetId?: string;
  workspaceId?: string;
  showAction?: boolean;
  readOnly?: boolean;
  /** Split header actions from breadcrumb status; status also includes expired records. */
  displayMode?: 'all' | 'action' | 'status' | 'cell';
  wrap?: boolean;
  placeholder?: string;
  /** Set on cards: the text style of the values beside it. */
  style?: CSSProperties;
  /** Set by a cell that opens the popover from anywhere in it, like other cell editors. */
  editing?: boolean;
  setEditing?: (editing: boolean) => void;
}) {
  const { t } = useTranslation();
  const formatDay = useDayFormat();
  const { store, workspaceId, userId, data: loaded } = usePageVerification(targetId, workspaceProp);
  const databaseVerification = useDatabaseVerification();
  const [localOpen, setLocalOpen] = useState(false);
  const open = setEditing ? !!editing : localOpen;
  const setOpen = setEditing ?? setLocalOpen;
  const [tooltipOpen, setTooltipOpen] = useState(false);
  const [running, setRunning] = useState<VerificationAction>();
  const pending = running !== undefined;
  const [error, setError] = useState('');
  const [upgradeOpen, setUpgradeOpen] = useState(false);
  /** The verification that the person is asked about before it is removed. */
  const [questionedId, setQuestionedId] = useState<string>();
  const closeWithPointer = useRef(false);
  const guardClick = useDoublePressGuard();
  const trigger = useRef<HTMLButtonElement>(null);
  const focusTrigger = useCallback(() => trigger.current?.focus({ preventScroll: true }), []);
  // Read when an answer arrives: the popover may have been closed since the request started.
  const isOpen = useRef(open);

  isOpen.current = open;

  // Adding the property empties the store until the page is loaded again. The popover waits for it.
  const lastData = useRef(loaded);
  const data = loaded ?? (running === 'setup' ? lastData.current : undefined);

  lastData.current = data;

  // A response belongs to the mounted control and the authenticated scope that
  // started it. Returning to the same account/property must not revive an old action.
  const canEdit = !!data?.can_edit && !readOnly;
  const propertyId = data?.property?.id;
  /** The popover and the questions belong to the button, and close when the page has none any more. */
  const hasButtonFor = (page: PageVerification) =>
    (expectedPropertyId === undefined || (!!expectedPropertyId && page.property?.id === expectedPropertyId)) &&
    (page.verification ? displayMode !== 'action' : page.can_edit && !readOnly && displayMode !== 'status');
  const hasButton = !!data && hasButtonFor(data);
  const owner = useRef({
    store,
    userId,
    workspaceId,
    targetId,
    expectedPropertyId,
    propertyId,
    readOnly,
    canEdit,
    epoch: 0,
    active: true,
  });

  // The property that is being added belongs to the action which adds it.
  if (running === 'setup') owner.current.propertyId = propertyId;

  if (
    owner.current.store !== store ||
    owner.current.userId !== userId ||
    owner.current.workspaceId !== workspaceId ||
    owner.current.targetId !== targetId ||
    owner.current.expectedPropertyId !== expectedPropertyId ||
    owner.current.propertyId !== propertyId ||
    owner.current.readOnly !== readOnly ||
    owner.current.canEdit !== canEdit
  ) {
    owner.current = {
      store,
      userId,
      workspaceId,
      targetId,
      expectedPropertyId,
      propertyId,
      readOnly,
      canEdit,
      epoch: owner.current.epoch + 1,
      active: owner.current.active,
    };
  }

  const epoch = owner.current.epoch;

  useEffect(() => {
    owner.current.active = true;
    return () => {
      owner.current.active = false;
    };
  }, []);

  const loadedEpoch = data ? epoch : undefined;
  const lastEpoch = useRef(loadedEpoch);

  useEffect(() => {
    const previous = lastEpoch.current;

    lastEpoch.current = loadedEpoch;
    // A cell can ask for the popover before its value has arrived.
    const isChanged = previous !== undefined && previous !== loadedEpoch;
    // What belongs to a button that went away must not come back together with it.
    const isLeftOver = loadedEpoch !== undefined && !hasButton;

    if (!isChanged && !isLeftOver) return;
    setOpen(false);
    setTooltipOpen(false);
    setRunning(undefined);
    setUpgradeOpen(false);
    setQuestionedId(undefined);
  }, [hasButton, loadedEpoch, setOpen]);

  // A cell also opens and closes the popover from outside.
  useEffect(() => {
    if (!open) setError('');
  }, [open]);

  // It speaks of one verification, and closes when somebody else removes or replaces that one.
  const isQuestioned = canEdit && questionedId !== undefined && data?.verification?.id === questionedId;
  const owesFocus = useRef(false);

  // The question does not give the focus back itself, and the button cannot take it before the request is over.
  useEffect(() => {
    if (isQuestioned) {
      owesFocus.current = true;
    } else if (owesFocus.current && !pending) {
      owesFocus.current = false;
      focusTrigger();
    }
  }, [focusTrigger, isQuestioned, pending]);

  if (!data || !hasButton || !store || !workspaceId || !targetId) return null;
  const record = data.verification;

  const isHere = () => owner.current.active && owner.current.store === store && owner.current.targetId === targetId;
  const ownsAction = () => owner.current.active && owner.current.epoch === epoch;
  const isAllowed = (page: PageVerification | undefined) =>
    canEdit && !!page?.can_edit && page.property?.id === owner.current.propertyId;
  const assertCurrentAction = () => {
    if (!ownsAction() || !isAllowed(store.snapshot(targetId).data)) {
      throw new ClientValidationError('VERIFICATION_CHANGED');
    }
  };

  const messageOf = (e: unknown) => getErrorMessage(e, t('grid.verification.updateFailed'));
  const showError = (e: unknown) => {
    if (isOpen.current) setError(messageOf(e));
    else notify.error(messageOf(e));
  };

  const perform = async (name: VerificationAction, action: () => Promise<void>, onError = showError) => {
    if (!ownsAction() || !canEdit || pending) return;
    setRunning(name);
    setError('');
    try {
      assertCurrentAction();
      await action();
    } catch (e) {
      // Not refused, only overtaken: the page shows what has changed.
      if (!isHere() || (!ownsAction() && e instanceof ClientValidationError)) return;
      // Plans and permissions can change while a popover is open. Often that is the reason, and then the place
      // that would show the message closes together with it.
      const latest =
        (await Promise.race([store.refresh(targetId).catch(() => undefined), wait(MAX_REFRESH_MS)])) ??
        store.snapshot(targetId).data;

      if (!isHere()) return;
      if (latest && ownsAction() && isAllowed(latest) && hasButtonFor(latest)) onError(e);
      else notify.error(messageOf(e));
    } finally {
      if (ownsAction()) setRunning(undefined);
    }
  };

  const save = (period: VerificationPeriod, expiration: VerificationExpiration) =>
    perform(period, async () => {
      const version = store.claimVersion(targetId);
      const result = await verifyPage(workspaceId, targetId, expiration, data.property?.id);

      assertCurrentAction();
      if (!store.acceptMutation(result, targetId, version)) {
        void store.refresh(targetId).catch(() => undefined);
      }

      setOpen(false);
    });
  const remove = () =>
    perform(
      'remove',
      async () => {
        const current = store.snapshot(targetId).data;

        if (!current || current.property?.id !== data.property?.id || current.verification?.id !== questionedId) {
          throw new ClientValidationError('VERIFICATION_CHANGED');
        }

        const version = store.claimVersion(targetId);
        const result = await removePageVerification(workspaceId, targetId);

        assertCurrentAction();
        if (!store.acceptMutation(result, targetId, version)) {
          void store.refresh(targetId).catch(() => undefined);
        }
      },
      // The question stays open and shows it.
      (e) => {
        throw e;
      }
    );
  const addProperty = () =>
    perform('setup', async () => {
      await databaseVerification.create();
      // The periods need the page with its property. The news of it from Cloud can discard the first read.
      for (let read = 0; read < 2 && !store.snapshot(targetId).data?.property; read++) {
        await store.refresh(targetId).catch(() => undefined);
      }
    });

  const label = !record
    ? t('grid.verification.verify', { defaultValue: 'Verify' })
    : t(data.status === 'expired' ? 'grid.verification.statusExpired' : 'grid.verification.statusVerified');
  const cellLabel = record?.expires_at
    ? t(data.status === 'expired' ? 'grid.field.verificationExpired' : 'grid.field.verificationUntil', {
        date: formatDay(new Date(record.expires_at)),
        interpolation: { escapeValue: false },
      })
    : t('grid.field.verificationIndefinitely');
  const displayLabel = record && displayMode === 'cell' ? cellLabel : label;
  const tooltip = record ? verificationTooltip(record, t, formatDay) : '';
  const button =
    !record && displayMode === 'cell' ? (
      <Button
        variant='ghost'
        type='button'
        aria-label={placeholder || label}
        disabled={pending}
        className={cn(
          'w-full cursor-pointer justify-start rounded-none p-0 text-text-tertiary hover:bg-transparent',
          placeholder ? 'h-auto min-h-5 text-left' : 'h-full min-h-5',
          wholeCell
        )}
        onClick={(event) => event.stopPropagation()}
      >
        {placeholder}
      </Button>
    ) : !record ? (
      <HeaderToolbarButton
        aria-label={label}
        disabled={pending}
        className={cn(
          !showAction &&
            !open &&
            'opacity-0 focus-visible:opacity-100 max-sm:opacity-100 [@media(hover:none)]:opacity-100'
        )}
        onClick={(event) => event.stopPropagation()}
      >
        <VerifyIcon className={cn('h-5 w-5', pending ? 'text-icon-tertiary' : 'text-icon-primary')} />
        {label}
      </HeaderToolbarButton>
    ) : (
      <Button
        variant='ghost'
        type='button'
        // The icon beside the date is what says that the row is verified.
        aria-label={displayMode === 'cell' && data.status === 'verified' ? `${label}, ${cellLabel}` : displayLabel}
        disabled={pending}
        style={style}
        className={cn(
          'h-7 gap-1 px-1 py-0.5 font-normal text-text-secondary',
          displayMode !== 'cell' && 'text-xs',
          displayMode === 'cell' && [
            'h-auto min-h-5 max-w-full shrink justify-start rounded-none p-0 leading-5 text-text-primary hover:bg-transparent',
            wrap ? 'items-start whitespace-normal text-left' : 'overflow-hidden',
            style ? 'w-fit' : wholeCell,
          ]
        )}
        onClick={(event) => {
          event.stopPropagation();
        }}
      >
        <VerificationStatusIcon status={data.status} className={style && 'h-3.5 w-3.5'} />
        <span className={cn(displayMode === 'cell' && !wrap && 'truncate', displayMode === 'status' && wordInPath)}>
          {displayLabel}
        </span>
      </Button>
    );

  // A dialog around the button keeps the focus to itself, and its paper cuts off what does not fit in it.
  const dialogContainer = trigger.current?.closest<HTMLElement>('.MuiDialog-container');

  return (
    <>
      <Popover
        open={open}
        onOpenChange={(next) => {
          setOpen(next);
          setTooltipOpen(false);
        }}
      >
        <Tooltip
          delayDuration={500}
          disableHoverableContent
          open={Boolean(record) && !open && tooltipOpen}
          onOpenChange={(next) => setTooltipOpen(next && !open)}
        >
          <TooltipTrigger asChild onFocus={preventTooltipOnFocus}>
            <PopoverTrigger
              ref={trigger}
              asChild
              onClickCapture={guardClick('button')}
              onPointerDown={() => {
                closeWithPointer.current = true;
              }}
              onKeyDown={() => {
                closeWithPointer.current = false;
              }}
            >
              {button}
            </PopoverTrigger>
          </TooltipTrigger>
          <TooltipContent sideOffset={4} className='max-w-xs break-words'>
            {tooltip}
          </TooltipContent>
        </Tooltip>
        {/*
         * Like the other editors, it opens at the edge of the cell, not at the value in it.
         * It stands after the trigger, because Radix takes the anchor that registers last.
         */}
        {displayMode === 'cell' && !style && <PopoverAnchor className='pointer-events-none absolute inset-0' />}
        {open && (
          <VerificationPopover
            data={data}
            canEdit={canEdit}
            database={databaseVerification}
            running={running}
            error={error}
            container={dialogContainer}
            byPointer={closeWithPointer}
            guardClick={guardClick}
            onClose={() => setOpen(false)}
            focusTrigger={focusTrigger}
            onStepChange={() => setError('')}
            onSave={save}
            onRemove={() => {
              setOpen(false);
              setQuestionedId(record?.id);
            }}
            onAddProperty={addProperty}
            onUpgrade={() => {
              setOpen(false);
              setUpgradeOpen(true);
            }}
          />
        )}
      </Popover>
      {isQuestioned && (
        <span
          className='contents'
          // The cell or card around the button must not take them.
          onClick={(event) => event.stopPropagation()}
          onKeyDown={(event) => event.stopPropagation()}
        >
          <PropertyActionConfirm
            container={dialogContainer}
            title={t('grid.verification.removeTitle')}
            description={t('grid.verification.removeDescription')}
            confirmLabel={t('button.remove')}
            errorFallback={t('grid.verification.updateFailed')}
            onConfirm={remove}
            onClose={() => setQuestionedId(undefined)}
          />
        </span>
      )}
      {upgradeOpen && <VerificationUpgrade onDone={() => setUpgradeOpen(false)} />}
    </>
  );
}
