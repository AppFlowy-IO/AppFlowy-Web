import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';

import { SettingMenuItem } from '@/application/types';
import { ReactComponent as AiAppsIcon } from '@/assets/icons/ai.svg';
import { ReactComponent as MeetingIcon } from '@/assets/icons/ai_meeting.svg';
import { ReactComponent as ManageDataIcon } from '@/assets/icons/database.svg';
import { ReactComponent as SitesIcon } from '@/assets/icons/earth.svg';
import { ReactComponent as ConnectionsIcon } from '@/assets/icons/link.svg';
import { ReactComponent as ProfileIcon } from '@/assets/icons/person.svg';
import { ReactComponent as BillingIcon } from '@/assets/icons/settings_credit_card.svg';
import { ReactComponent as PlanIcon } from '@/assets/icons/settings_plan.svg';
import { ReactComponent as PersonIcon } from '@/assets/icons/user.svg';
import { ReactComponent as MembersIcon } from '@/assets/icons/users.svg';
import { Button } from '@/components/ui/button';

interface SettingMenuProps {
  selectedItem: SettingMenuItem;
  onSelectItem: (item: SettingMenuItem) => void;
  /** Plan and Billing exist only for workspace owners on the official AppFlowy cloud. */
  showBilling?: boolean;
  /** Server-info status and endpoint discovery determine whether the MCP tab is available. */
  showAiApps?: boolean;
  showMeetings?: boolean;
  showSites?: boolean;
  /** Pending AI app approval requests an owner can answer; a count badge on the MCP tab when above 0. */
  aiAppsPendingRequests?: number;
}

function SettingMenu({
  selectedItem,
  onSelectItem,
  showBilling = false,
  showAiApps = false,
  showMeetings = false,
  showSites = false,
  aiAppsPendingRequests,
}: SettingMenuProps) {
  const { t } = useTranslation();
  const aiAppsBadge = aiAppsPendingRequests && aiAppsPendingRequests > 0 ? aiAppsPendingRequests : undefined;

  const options = useMemo(() => {
    return [
      {
        value: SettingMenuItem.ACCOUNT,
        label: t('settings.accountPage.menuLabelAccountApp'),
        IconComponent: PersonIcon,
      },
      {
        value: SettingMenuItem.PROFILE,
        label: t('settings.accountPage.menuLabelProfile'),
        IconComponent: ProfileIcon,
      },
      {
        value: SettingMenuItem.MEMBERS,
        label: t('settings.appearance.people.label'),
        IconComponent: MembersIcon,
      },
      {
        value: SettingMenuItem.MANAGE_DATA,
        label: t('settings.manageData.menuLabel'),
        IconComponent: ManageDataIcon,
      },
      {
        value: SettingMenuItem.CONNECTIONS,
        label: t('settings.connections.menuLabel'),
        IconComponent: ConnectionsIcon,
      },
      ...(showSites
        ? [
            {
              value: SettingMenuItem.SITES,
              label: t('settings.sites.title'),
              IconComponent: SitesIcon,
            },
          ]
        : []),
      ...(showMeetings
        ? [
            {
              value: SettingMenuItem.MEETING_NOTES,
              label: t('settings.meetingNotes.title'),
              IconComponent: MeetingIcon,
            },
          ]
        : []),
      ...(showAiApps
        ? [
            {
              value: SettingMenuItem.AI_APPS,
              label: t('settings.mcp.menuLabel'),
              IconComponent: AiAppsIcon,
            },
          ]
        : []),
      ...(showBilling
        ? [
            {
              value: SettingMenuItem.PLAN,
              label: t('settings.planPage.menuLabel'),
              IconComponent: PlanIcon,
            },
            {
              value: SettingMenuItem.BILLING,
              label: t('settings.billingPage.menuLabel'),
              IconComponent: BillingIcon,
            },
          ]
        : []),
    ];
  }, [showAiApps, showBilling, showMeetings, showSites, t]);

  return (
    <div
      className={
        'flex h-full w-[228px] flex-col gap-1 overflow-y-auto overflow-x-hidden bg-surface-container-layer-01 px-2 py-4'
      }
    >
      {options.map((option) => (
        <Button
          key={option.value}
          type='button'
          variant='ghost'
          aria-current={option.value === selectedItem ? 'page' : undefined}
          data-testid={`settings-menu-${option.value.toLowerCase()}`}
          onClick={() => onSelectItem(option.value)}
          className={`justify-start gap-3 whitespace-normal rounded-300 px-3 py-2 text-left focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-border-theme-thick ${
            option.value === selectedItem ? 'bg-fill-content-hover' : ''
          }`}
        >
          <option.IconComponent className={'h-5 w-5'} />
          <span className={'text-sm font-medium'}>{option.label}</span>
          {option.value === SettingMenuItem.AI_APPS && aiAppsBadge !== undefined && (
            <span
              className={
                'ml-auto inline-flex h-5 min-w-[20px] shrink-0 items-center justify-center rounded-full bg-fill-theme-thick px-1.5 text-xs font-medium text-text-on-fill'
              }
              title={t('settings.mcp.pendingRequestsBadge', { count: aiAppsBadge })}
              aria-label={t('settings.mcp.pendingRequestsBadge', { count: aiAppsBadge })}
              data-testid={'settings-menu-ai_apps-badge'}
            >
              {aiAppsBadge > 99 ? '99+' : aiAppsBadge}
            </span>
          )}
        </Button>
      ))}
    </div>
  );
}

export default SettingMenu;
