import { addDays, endOfDay } from 'date-fns';
import { MouseEvent, MutableRefObject, useCallback, useId, useLayoutEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { useDatabaseVerification } from '@/application/page-verification/database';
import { PageVerification, VerificationExpiration } from '@/application/page-verification/types';
import { getWorkspacePlanPolicy } from '@/application/workspace-plan-policy';
import { useMobileContext } from '@/components/_shared/hooks/useMobileContext';
import { useServerHostingMode } from '@/components/app/hooks/useServerInfo';
import MentionDatePicker from '@/components/editor/components/leaf/mention/MentionDatePicker';
import { Button } from '@/components/ui/button';
import { Progress } from '@/components/ui/progress';
import { cn } from '@/lib/utils';

import {
  VerificationDetails,
  VerificationError,
  VerificationNotice,
  VerificationPeriod,
  VerificationPeriodMenu,
  VerificationSheetContext,
} from './VerificationPanels';
import { VerificationSurface } from './VerificationSurface';
import { VerificationUpgradeAction } from './VerificationUpgrade';

type Step = 'details' | 'verify' | 'custom' | 'upgrade' | 'setup';

export type VerificationAction = VerificationPeriod | 'remove' | 'setup';

/** Mounted only while it is open, so every opening starts with the first step. */
export function VerificationPopover({
  data,
  canEdit,
  database,
  running,
  error,
  container,
  byPointer,
  guardClick,
  onClose,
  focusTrigger,
  onStepChange,
  onSave,
  onRemove,
  onAddProperty,
  onUpgrade,
}: {
  data: PageVerification;
  canEdit: boolean;
  /** The open database, which need not be the one of the page. */
  database: ReturnType<typeof useDatabaseVerification>;
  /** The action whose request runs. */
  running?: VerificationAction;
  error: string;
  container?: HTMLElement | null;
  /** Whether the last press on the button or in the popover came from a pointer. */
  byPointer: MutableRefObject<boolean>;
  /** Stops the second click of a double click that began in another step. */
  guardClick: (step: string) => (event: MouseEvent) => void;
  onClose: () => void;
  focusTrigger: () => void;
  onStepChange: () => void;
  onSave: (period: VerificationPeriod, expiration: VerificationExpiration) => void;
  onRemove: () => void;
  onAddProperty: () => void;
  onUpgrade: () => void;
}) {
  const { t } = useTranslation();
  const inSheet = useMobileContext();
  const record = data.verification;
  const hasDatabaseContext = !!data.database_id && database.databaseId === data.database_id;
  // The page has its property before the database has answered.
  const needsSetup =
    !!data.database_id && (!data.property || (hasDatabaseContext && !database.loading && !database.fieldId));
  const setupLocked = !database.loading && (!database.state?.can_edit || !!database.readOnly);
  const setupLockedId = useId();
  const requiresUpgrade = getWorkspacePlanPolicy(useServerHostingMode()).verificationRequiresUpgrade(data.eligible);
  const actionStep: Step = requiresUpgrade ? 'upgrade' : needsSetup ? 'setup' : 'verify';
  const pending = running !== undefined;
  const [chosenStep, setStep] = useState<Step>(record ? 'details' : actionStep);
  // While it is open, the property can be added, and the plan can end or begin.
  const keepsStep = pending || chosenStep === 'details' || (chosenStep === 'custom' && actionStep === 'verify');
  const step = keepsStep ? chosenStep : actionStep;
  const [customDate, setCustomDate] = useState(() => addDays(new Date(), 8));
  const [includeTime, setIncludeTime] = useState(false);
  // A date without a time stays verified through the selected local calendar day.
  const customExpiration = includeTime ? customDate : endOfDay(customDate);
  const [isDateRead, setIsDateRead] = useState(true);
  const isFutureDate = isDateRead && customExpiration.getTime() > Date.now();

  const isGone = step === 'details' && !record;

  // Somebody else can remove the verification whose details are open.
  useLayoutEffect(() => {
    if (isGone) onClose();
  }, [isGone, onClose]);

  const show = useCallback(
    (next: Step) => {
      onStepChange();
      setStep(next);
    },
    [onStepChange]
  );

  // The error belongs to the step that is gone.
  useLayoutEffect(() => {
    if (step !== chosenStep) show(step);
  }, [chosenStep, show, step]);

  const title = {
    details: t('grid.field.verificationFieldName'),
    verify: record
      ? t('grid.verification.renew', { defaultValue: 'Renew verification' })
      : t('grid.verification.verifyPage', { defaultValue: 'Verify page' }),
    custom: t('grid.verification.pickDate', { defaultValue: 'Pick a date' }),
    upgrade: t('grid.verification.upgradeTitle', { defaultValue: 'Verify any page with Pro' }),
    setup: t('grid.verification.addProperty', { defaultValue: 'Add Verification' }),
  }[step];
  // A record brought the person here from its details. A page without one starts at the action.
  const back = step === 'custom' ? 'verify' : step !== 'details' && record ? 'details' : undefined;

  // A header above the step has the title already.
  const stepTitle = back || inSheet ? undefined : title;
  const buttonSize = inSheet ? 'lg' : 'default';

  return (
    <VerificationSheetContext.Provider value={inSheet}>
      <VerificationSurface
        step={step}
        title={title}
        labelled={step === 'verify'}
        pending={pending}
        container={container}
        byPointer={byPointer}
        guardClick={guardClick(step)}
        onBack={back && (() => show(back))}
        onClose={onClose}
        focusTrigger={focusTrigger}
      >
        {step === 'upgrade' ? (
          <VerificationNotice
            title={stepTitle}
            description={t('grid.verification.upgradePageDescription', {
              defaultValue:
                'Mark important pages as verified so your team can easily identify trusted, up-to-date information. Upgrade to Pro to unlock Page Verification.',
            })}
            error={error}
          >
            <VerificationUpgradeAction onUpgrade={onUpgrade} />
          </VerificationNotice>
        ) : step === 'setup' ? (
          <VerificationNotice
            title={stepTitle}
            description={
              hasDatabaseContext
                ? t('grid.verification.setupDescription', {
                    defaultValue:
                      'Add the Verification property to this database before verifying a row page. The row and its page share one verification.',
                  })
                : t('grid.verification.openDatabaseToSetup', {
                    defaultValue: 'Open the database and add the Verification property before verifying this row.',
                  })
            }
            error={error}
          >
            {hasDatabaseContext && (
              <>
                {setupLocked && (
                  <p id={setupLockedId} className='text-sm text-text-primary'>
                    {t('grid.verification.editPermissionRequired')}
                  </p>
                )}
                <Button
                  size={buttonSize}
                  loading={pending || database.loading}
                  disabled={setupLocked}
                  aria-describedby={setupLocked ? setupLockedId : undefined}
                  onClick={onAddProperty}
                >
                  {(pending || database.loading) && <Progress variant='primary' />}
                  {title}
                </Button>
              </>
            )}
          </VerificationNotice>
        ) : step === 'verify' ? (
          <VerificationPeriodMenu
            title={title}
            running={running}
            error={error}
            onSelect={(period) => {
              if (period === 'custom') {
                show('custom');
              } else {
                // Seven days uses the existing custom-expiration API for older servers.
                onSave(
                  period,
                  period === 'seven_days'
                    ? { kind: 'custom', expires_at: new Date(Date.now() + 7 * 86400000).toISOString() }
                    : { kind: period }
                );
              }
            }}
          />
        ) : step === 'custom' ? (
          <fieldset disabled={pending} className={cn('flex flex-col', pending && 'pointer-events-none')}>
            <div className='mx-auto'>
              <MentionDatePicker
                date={customDate}
                includeTime={includeTime}
                reminderOption='none'
                onDateChange={setCustomDate}
                onIncludeTimeChange={setIncludeTime}
                onValidityChange={setIsDateRead}
                fixedWeeks
              />
            </div>
            {/* In a low window the calendar scrolls behind the button. */}
            <div className={cn('flex flex-col', !inSheet && 'sticky bottom-0 -mt-2 bg-surface-layer-03 pt-2')}>
              <VerificationError>
                {isFutureDate
                  ? error
                  : t('grid.verification.futureDateRequired', { defaultValue: 'Choose a future expiration date.' })}
              </VerificationError>
              <Button
                size={buttonSize}
                className={inSheet ? 'mt-2' : 'm-2 mt-0'}
                loading={pending}
                disabled={!isFutureDate}
                onClick={() => onSave('custom', { kind: 'custom', expires_at: customExpiration.toISOString() })}
              >
                {pending && <Progress variant='primary' />}
                {record
                  ? t('grid.verification.renew', { defaultValue: 'Renew verification' })
                  : t('grid.verification.verify', { defaultValue: 'Verify' })}
              </Button>
            </div>
          </fieldset>
        ) : (
          record && (
            <VerificationDetails
              record={record}
              status={data.status}
              canEdit={canEdit}
              onRenew={() => {
                setCustomDate(addDays(new Date(), 8));
                setIncludeTime(false);
                show(actionStep);
              }}
              onRemove={() => (requiresUpgrade ? show('upgrade') : onRemove())}
            />
          )
        )}
      </VerificationSurface>
    </VerificationSheetContext.Provider>
  );
}
