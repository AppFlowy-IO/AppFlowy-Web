import { act, render, screen } from '@testing-library/react';

import { FeaturePromptProvider, useFeaturePrompt } from '../FeaturePromptProvider';

// A deploy can remove the notice's chunk while the tab stays open.
jest.mock('../FeaturePromptNotice', () => {
  throw new Error('Failed to fetch dynamically imported module');
});

it('continues the action when the notice cannot be loaded', async () => {
  const reported = jest.spyOn(console, 'error').mockImplementation(() => undefined);
  const prompt = { id: 'offline', maxShows: 2, presentation: 'dialog', title: 'Update', description: '' } as const;
  let request!: ReturnType<typeof useFeaturePrompt>;
  const Page = () => {
    request = useFeaturePrompt();
    return <p>Page</p>;
  };

  try {
    render(<FeaturePromptProvider userId='alice'><Page /></FeaturePromptProvider>);

    // Twice: the failed notice does not hold up the next action either.
    for (let action = 0; action < 2; action++) {
      let decision!: ReturnType<typeof request>;

      await act(async () => { decision = request(prompt); });
      expect(await decision).toBe(true);
      expect(screen.getByText('Page')).toBeTruthy();
    }
  } finally {
    reported.mockRestore();
  }
});
