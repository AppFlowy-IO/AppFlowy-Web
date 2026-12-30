import { type ComponentType, createContext, type KeyboardEvent, type ReactNode, type SVGProps, useContext } from 'react';
import { useTranslation } from 'react-i18next';

import { VerificationRecord, VerificationStatus } from '@/application/page-verification/types';
import { TimeFormat } from '@/application/types';
import { MetadataKey } from '@/application/user-metadata';
import { ReactComponent as BackIcon } from '@/assets/icons/alt_arrow_left.svg';
import { ReactComponent as StepIcon } from '@/assets/icons/alt_arrow_right.svg';
import { ReactComponent as ClockIcon } from '@/assets/icons/clock_alarm.svg';
import { ReactComponent as CalendarIcon } from '@/assets/icons/date.svg';
import { ReactComponent as RemoveIcon } from '@/assets/icons/delete.svg';
import { ReactComponent as RenewIcon } from '@/assets/icons/regenerate.svg';
import { ReactComponent as VerifyIcon } from '@/assets/icons/verify.svg';
import { MobileSheetItem } from '@/components/_shared/mobile-drawer/MobileSheet';
import { useMentionableUsersWithAutoFetch } from '@/components/database/components/cell/person/useMentionableUsers';
import { useCurrentUserOptional } from '@/components/main/app.hooks';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import { Button } from '@/components/ui/button';
import { dropdownMenuItemVariants } from '@/components/ui/dropdown-menu';
import { Progress } from '@/components/ui/progress';
import { Separator } from '@/components/ui/separator';
import { cn } from '@/lib/utils';
import { getTimeFormat, renderDate } from '@/utils/time';

import { useDayFormat } from './useDayFormat';
import { VerificationStatusIcon } from './VerificationStatusIcon';

/** The frame of every verification popover. Its rows and texts keep their own inner spacing. */
export const verificationPopoverClassName = 'border border-border-primary p-2 text-sm text-text-primary shadow-menu';

/** Whether the steps stand in the bottom sheet of a phone instead of the popover. */
export const VerificationSheetContext = createContext(false);

/** From edge to edge of the popover or the sheet. */
function Divider() {
  return <Separator className={cn('!w-auto', useContext(VerificationSheetContext) ? '-mx-4' : '-mx-2 my-2')} />;
}

const DAY = 24 * 60 * 60 * 1000;

const periods = [
  { kind: 'ninety_days', label: 'grid.verification.for90Days', days: 90, Icon: ClockIcon },
  { kind: 'thirty_days', label: 'grid.verification.for30Days', days: 30, Icon: ClockIcon },
  { kind: 'seven_days', label: 'grid.verification.for7Days', days: 7, Icon: ClockIcon },
  { kind: 'indefinitely', label: 'grid.field.verificationIndefinitely', days: null, Icon: VerifyIcon },
  { kind: 'custom', label: 'grid.verification.pickDate', days: null, Icon: CalendarIcon },
] as const;

export type VerificationPeriod = (typeof periods)[number]['kind'];

/** The arrow keys, Home and End move between the rows, as in the other menus of the app. */
function moveFocus(event: KeyboardEvent<HTMLElement>) {
  if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
  event.preventDefault();
  const rows = Array.from(event.currentTarget.querySelectorAll<HTMLElement>('[role="menuitem"]'));
  const current = rows.indexOf(document.activeElement as HTMLElement);
  const last = rows.length - 1;
  const next =
    event.key === 'Home'
      ? 0
      : event.key === 'End'
      ? last
      : event.key === 'ArrowDown'
      ? current === last
        ? 0
        : current + 1
      : current <= 0
      ? last
      : current - 1;

  rows[next]?.focus();
}

function Menu({ label, children }: { label: string; children: ReactNode }) {
  // The rows of a sheet are plain buttons.
  if (useContext(VerificationSheetContext)) return <>{children}</>;

  return (
    <div role='menu' aria-label={label} tabIndex={-1} className='outline-none' onKeyDown={moveFocus}>
      {children}
    </div>
  );
}

/** A row stays focusable while a request runs, so that the keyboard keeps its place. */
function Row({
  id,
  Icon,
  label,
  hint,
  running = false,
  disabled = false,
  destructive = false,
  opensStep = false,
  onSelect,
}: {
  id: string;
  Icon: ComponentType<SVGProps<SVGSVGElement>>;
  label: string;
  hint?: string;
  running?: boolean;
  disabled?: boolean;
  destructive?: boolean;
  /** Leads to a further step instead of doing something. */
  opensStep?: boolean;
  onSelect: () => void;
}) {
  const inSheet = useContext(VerificationSheetContext);
  const dimmed = disabled && !running;
  const select = () => {
    if (!disabled && !running) onSelect();
  };

  const end = running ? (
    <Progress variant='primary' />
  ) : (
    opensStep && <StepIcon aria-hidden='true' className='h-5 w-5 shrink-0 text-icon-tertiary' />
  );

  if (inSheet) {
    return (
      <MobileSheetItem
        id={id}
        icon={
          <Icon
            aria-hidden='true'
            className={dimmed ? 'text-icon-tertiary' : destructive ? 'text-icon-error-thick' : undefined}
          />
        }
        label={destructive && !dimmed ? <span className='text-text-error'>{label}</span> : label}
        disabled={dimmed}
        trailing={end || (hint && <span className={cn('text-sm', !dimmed && 'text-text-secondary')}>{hint}</span>)}
        onSelect={select}
      />
    );
  }

  return (
    <button
      type='button'
      role='menuitem'
      aria-busy={running || undefined}
      aria-disabled={disabled || running || undefined}
      data-disabled={dimmed ? '' : undefined}
      className={cn(
        dropdownMenuItemVariants(),
        'w-full text-left',
        destructive && 'hover:text-text-error focus:text-text-error'
      )}
      onMouseMove={(event) => event.currentTarget.focus()}
      onMouseLeave={(event) => event.currentTarget.closest<HTMLElement>('[role="menu"]')?.focus({ preventScroll: true })}
      onClick={select}
    >
      <Icon aria-hidden='true' />
      <span className='flex min-w-0 flex-1 flex-col'>
        <span className='truncate'>{label}</span>
        {hint && (
          <span className={cn('truncate text-xs', dimmed ? 'text-text-tertiary' : 'text-text-secondary')}>{hint}</span>
        )}
      </span>
      {end}
    </button>
  );
}

const showWhole = (element: HTMLElement | null) => element?.scrollIntoView?.({ block: 'nearest' });

/** Why the last action failed, at the place where it was started. */
export function VerificationError({ children, className }: { children?: string; className?: string }) {
  const inSheet = useContext(VerificationSheetContext);

  if (!children) return null;

  return (
    <p
      ref={showWhole}
      role='alert'
      className={cn(
        'text-text-error [overflow-wrap:anywhere]',
        inSheet ? 'py-2 text-sm' : 'px-2 py-1.5 text-xs',
        className
      )}
    >
      {children}
    </p>
  );
}

export function VerificationPeriodMenu({
  title,
  running,
  error,
  onSelect,
}: {
  title: string;
  /** The period being saved. */
  running?: string;
  error: string;
  onSelect: (period: VerificationPeriod) => void;
}) {
  const { t } = useTranslation();
  const inSheet = useContext(VerificationSheetContext);
  const formatDay = useDayFormat();
  const until = (days: number) =>
    t('grid.field.verificationUntil', {
      date: formatDay(new Date(Date.now() + days * DAY)),
      interpolation: { escapeValue: false },
    });

  return (
    <div className='flex flex-col'>
      <Menu label={title}>
        {periods.map(({ kind, label, days, Icon }) => (
          <Row
            key={kind}
            id={kind}
            Icon={Icon}
            label={t(label)}
            hint={days === null ? undefined : until(days)}
            running={running === kind}
            disabled={!!running}
            opensStep={kind === 'custom'}
            onSelect={() => onSelect(kind)}
          />
        ))}
      </Menu>
      {/* On the side to which the panel grows, so that the rows stay where they are for another try. */}
      <VerificationError
        className={
          inSheet
            ? // On a phone held sideways the sheet cannot grow: there the message covers the lower edge.
              'order-first [@media(max-height:420px)]:sticky [@media(max-height:420px)]:bottom-0 [@media(max-height:420px)]:order-none [@media(max-height:420px)]:bg-surface-layer-01'
            : '[[data-side=top]_&]:order-first'
        }
      >
        {error}
      </VerificationError>
    </div>
  );
}

/** The header of a page that was opened from another one in the same popover. */
export function VerificationBackHeader({
  title,
  disabled,
  onBack,
}: {
  title: string;
  disabled?: boolean;
  onBack: () => void;
}) {
  const { t } = useTranslation();

  return (
    <div className='flex min-h-8 items-center gap-1 px-1'>
      <Button
        variant='ghost'
        size='icon-sm'
        aria-label={t('button.back', { defaultValue: 'Back' })}
        disabled={disabled}
        onClick={onBack}
      >
        <BackIcon aria-hidden='true' className='h-5 w-5' />
      </Button>
      <h3 className='min-w-0 truncate text-sm font-medium'>{title}</h3>
    </div>
  );
}

/**
 * A short explanation with at most one action: an upgrade, or the setup of the property.
 * It has no title of its own below a header with the way back.
 */
export function VerificationNotice({
  title,
  description,
  error,
  children,
}: {
  title?: string;
  description: string;
  error?: string;
  children?: ReactNode;
}) {
  const inSheet = useContext(VerificationSheetContext);

  return (
    <div className={cn('flex flex-col', inSheet ? 'gap-4 pt-2' : 'gap-3 p-2', !title && 'pt-1')}>
      <div className='flex flex-col gap-1'>
        {title && <h3 className='text-sm font-medium'>{title}</h3>}
        <p className='text-sm text-text-secondary'>{description}</p>
      </div>
      <VerificationError className='p-0'>{error}</VerificationError>
      {children}
    </div>
  );
}

function Verifier({ record }: { record: VerificationRecord }) {
  const { t } = useTranslation();
  const uid = String(record.verified_by.uid);
  const { usersByUid } = useMentionableUsersWithAutoFetch(true, uid);
  const name = record.verified_by.name || t('grid.person.unknownUser');

  return (
    <span className='flex min-w-0 items-center gap-1.5'>
      <Avatar size='xs'>
        <AvatarImage src={usersByUid.get(uid)?.avatar_url || undefined} alt='' />
        <AvatarFallback name={name}>{name}</AvatarFallback>
      </Avatar>
      <span className='min-w-0 [overflow-wrap:anywhere]'>{name}</span>
    </span>
  );
}

export function VerificationDetails({
  record,
  status,
  canEdit,
  onRenew,
  onRemove,
}: {
  record: VerificationRecord;
  status: VerificationStatus;
  canEdit: boolean;
  onRenew: () => void;
  onRemove: () => void;
}) {
  const { t } = useTranslation();
  const inSheet = useContext(VerificationSheetContext);
  const metadata = useCurrentUserOptional()?.metadata;
  const formatDay = useDayFormat();
  const timeFormat = getTimeFormat((metadata?.[MetadataKey.TimeFormat] as TimeFormat) ?? TimeFormat.TwelveHour);
  const date = (value: string) => `${formatDay(new Date(value))} ${renderDate(value, timeFormat)}`;
  const rows: [string, ReactNode][] = [
    [t('grid.verification.verifiedBy', { defaultValue: 'Verified by' }), <Verifier key='verifier' record={record} />],
    [t('grid.verification.verifiedOn', { defaultValue: 'Verified on' }), date(record.verified_at)],
    [
      status === 'expired'
        ? t('grid.verification.expiredOn', { defaultValue: 'Expired on' })
        : t('grid.verification.expiresOn', { defaultValue: 'Expires on' }),
      record.expires_at ? date(record.expires_at) : t('grid.verification.expiresNever'),
    ],
  ];

  return (
    <>
      <div className={cn('flex flex-col gap-2', inSheet ? 'pb-4 pt-2' : 'p-2')}>
        <h3 className={cn('flex items-center gap-2', inSheet ? 'font-semibold' : 'text-sm font-medium')}>
          <VerificationStatusIcon status={status} />
          {t(status === 'expired' ? 'grid.verification.statusExpired' : 'grid.verification.statusVerified')}
        </h3>
        <dl className='grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-2'>
          {rows.map(([label, value]) => (
            <div key={label} className='contents'>
              <dt className='text-text-secondary'>{label}</dt>
              <dd className='min-w-0'>{value}</dd>
            </div>
          ))}
        </dl>
      </div>
      {canEdit && (
        <>
          <Divider />
          <Menu label={t('grid.verification.actions', { defaultValue: 'Verification actions' })}>
            <Row
              id='renew'
              Icon={RenewIcon}
              label={t('grid.verification.renew', { defaultValue: 'Renew verification' })}
              opensStep
              onSelect={onRenew}
            />
            <Divider />
            <Row
              id='remove'
              Icon={RemoveIcon}
              label={t('grid.verification.remove', { defaultValue: 'Remove verification' })}
              destructive
              onSelect={onRemove}
            />
          </Menu>
        </>
      )}
    </>
  );
}
