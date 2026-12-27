// eslint-disable-next-line import/no-unresolved
import '@testing-library/jest-dom';
import { act, screen, within } from '@testing-library/react';

import { forgetServer, narrowWindow, openColorRules, openSettingsMenu, showView } from './SettingsMenu';

const mockLoad = jest.fn();

jest.mock('lodash-es', () => jest.requireActual('lodash'));
// If the page itself needs the code, this runs before `mockLoad` is there, and all cases fail.
jest.mock('../ColorRulesPanel', () => {
  const Pages = () => <div data-testid='color-rules-panel' />;

  mockLoad();
  return { ColorRulesPanel: Pages, ColorRulesSheetPages: Pages };
});

const settled = () => act(async () => void (await new Promise((resolve) => setTimeout(resolve, 0))));

const setOnline = (isOnline: boolean) => {
  jest.spyOn(navigator, 'onLine', 'get').mockReturnValue(isOnline);
  act(() => void window.dispatchEvent(new Event(isOnline ? 'online' : 'offline')));
};

describe('the code of the color settings', () => {
  beforeEach(() => {
    // The next import loads the code again.
    jest.resetModules();
    mockLoad.mockReset();
    setOnline(true);
  });

  afterEach(() => {
    act(forgetServer);
    jest.restoreAllMocks();
  });

  // This one comes first: a component that is there once stays there for the other cases.
  it('waits for a connection, as the browser would not load it again after a failure', async () => {
    setOnline(false);
    await showView();
    await openSettingsMenu();
    await openColorRules();
    await settled();
    expect(screen.getByTestId('color-rules-offline')).toHaveTextContent("Available when you're back online");
    expect(mockLoad).not.toHaveBeenCalled();
    setOnline(true);
    expect(await screen.findByTestId('color-rules-panel')).toBeInTheDocument();
    // It stays when the connection is lost. The settings say themselves what is not possible then.
    setOnline(false);
    expect(screen.getByTestId('color-rules-panel')).toBeInTheDocument();
  });

  it('loads when somebody opens the settings menu, ahead of the click that needs it', async () => {
    await showView();
    await settled();
    expect(mockLoad).not.toHaveBeenCalled();
    await openSettingsMenu();
    await settled();
    expect(mockLoad).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('color-rules-panel')).toBeNull();
    await openColorRules();
    expect(await screen.findByTestId('color-rules-panel')).toBeInTheDocument();
    expect(mockLoad).toHaveBeenCalledTimes(1);
  });

  it('does not load for people who cannot change the view', async () => {
    await showView({ readOnly: true });
    await openSettingsMenu();
    await settled();
    expect(screen.getByText('Other setting')).toBeInTheDocument();
    expect(mockLoad).not.toHaveBeenCalled();
  });

  it('shows in the sheet of a narrow window', async () => {
    const widen = narrowWindow();

    await showView();
    await openSettingsMenu();
    await openColorRules();
    const sheet = await screen.findByTestId('mobile-sheet');

    expect(within(sheet).getByTestId('mobile-sheet-title')).toHaveTextContent('Conditional color');
    expect(await within(sheet).findByTestId('color-rules-panel')).toBeInTheDocument();
    act(widen);
  });
});
