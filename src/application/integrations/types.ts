export const calendarProviders = ['google-calendar', 'outlook-calendar', 'icloud-calendar'] as const;
export const integrationProviders = ['google-drive', ...calendarProviders] as const;

export type IntegrationProvider = (typeof integrationProviders)[number];
export type CalendarProvider = (typeof calendarProviders)[number];
export type OAuthProvider = Exclude<IntegrationProvider, 'icloud-calendar'>;

export interface IntegrationConnection {
  id: string;
  provider: string;
  connected_at: string;
  status: string;
  account_identifier?: string;
  metadata?: { account_email?: string; calendar_events_v2?: boolean } | null;
}

export type CalendarConnection = IntegrationConnection & { provider: CalendarProvider };

export function isActiveCalendar(connection: IntegrationConnection): connection is CalendarConnection {
  return calendarProviders.some((provider) => connection.provider === provider) && connection.status === 'active';
}

export function accountLabel(connection: IntegrationConnection) {
  const email = connection.metadata?.account_email;

  return (typeof email === 'string' && email.trim()) || connection.account_identifier?.trim() || undefined;
}

export interface ConnectedCalendar {
  id: string;
  name: string;
  is_primary: boolean;
}

export interface CloudCalendarEvent {
  id: string;
  series_id?: string | null;
  title: string;
  start: string;
  end: string;
  meeting_url?: string | null;
  declined: boolean;
  attendees: { email: string; display_name?: string | null }[];
}

export function isIntegrationProvider(provider: string): provider is IntegrationProvider {
  return integrationProviders.some((value) => value === provider);
}
