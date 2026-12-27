// eslint-disable-next-line import/no-unresolved
import '@testing-library/jest-dom';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';

import { forgetServer, narrowWindow, openColorRules, openSettingsMenu, showView } from './SettingsMenu';

jest.mock('lodash-es', () => jest.requireActual('lodash'));
jest.mock('../ColorRulesPanel', () => {
  throw new Error('Failed to fetch dynamically imported module');
});

const FAILURE = 'Something went wrong. Refresh the page and try again.';

describe('color settings whose code cannot be loaded', () => {
  beforeEach(() => {
    // React reports what the boundary around the settings catches.
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
  });

  afterEach(() => {
    act(forgetServer);
    jest.restoreAllMocks();
  });

  it('say so beside the menu, whose other settings keep working', async () => {
    const onOtherSetting = jest.fn();

    await showView({ onOtherSetting });
    await openSettingsMenu();
    await openColorRules();
    expect(await screen.findByText(FAILURE)).toBeInTheDocument();
    fireEvent.click(screen.getByText('Other setting'));
    expect(onOtherSetting).toHaveBeenCalledTimes(1);
    // The menu opens as before after that.
    await waitFor(() => expect(screen.queryByText('Other setting')).toBeNull());
    await openSettingsMenu();
    await openColorRules();
    expect(await screen.findByText(FAILURE)).toBeInTheDocument();
  });

  it('say so in the sheet of a narrow window, which can be closed', async () => {
    const widen = narrowWindow();

    await showView();
    await openSettingsMenu();
    await openColorRules();
    const sheet = await screen.findByTestId('mobile-sheet');

    expect(await within(sheet).findByText(FAILURE)).toBeInTheDocument();
    fireEvent.click(within(sheet).getByTestId('mobile-sheet-close'));
    await waitFor(() => expect(screen.queryByTestId('mobile-sheet')).toBeNull());
    expect(screen.getByText('Settings')).toBeInTheDocument();
    act(widen);
  });
});
