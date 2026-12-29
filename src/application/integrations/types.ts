export const integrationProviders = ['google-drive', 'google-calendar'] as const;

export type IntegrationProvider = (typeof integrationProviders)[number];

export interface IntegrationConnection {
  id: string;
  provider: string;
  connected_at: string;
  status: string;
  account_identifier?: string;
  metadata?: { team_name?: string | null; account_name?: string | null };
}

/**
 * The name that people see for a connected account. Slack's identifier is only a code, but Google's is the
 * address, and two accounts of one person have the same name.
 */
export function connectionName({ account_identifier, metadata }: IntegrationConnection) {
  return metadata?.team_name || account_identifier || metadata?.account_name;
}

export function isAutomationProvider(provider: string): provider is 'slack' | 'gmail' {
  return provider === 'slack' || provider === 'gmail';
}

export function isIntegrationProvider(provider: string): provider is IntegrationProvider {
  return integrationProviders.some((value) => value === provider);
}
