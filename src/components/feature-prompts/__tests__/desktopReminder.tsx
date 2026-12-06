import { screen, within } from '@testing-library/react';
import type { ReactNode } from 'react';

import { FeaturePromptProvider } from '../FeaturePromptProvider';

/** Each test gets its own signed-in account and starts with both displays available. */
export function FreshDesktopReminder({ children }: { children: ReactNode }) {
  return <FeaturePromptProvider userId={expect.getState().currentTestName}>{children}</FeaturePromptProvider>;
}

export async function desktopReminderButton(choice: 'cancel' | 'continue') {
  // Some component suites use the English catalog and others echo translation keys.
  const dialog = await screen.findByRole('dialog', { name: /^(?:featurePrompts\.anchoredViews\.title|Update AppFlowy Desktop to see all rows)$/ });
  const name = choice === 'cancel' ? /^(?:button\.cancel|Cancel)$/i : /^(?:web\.continue|Continue)$/i;

  return within(dialog).getByRole('button', { name });
}
