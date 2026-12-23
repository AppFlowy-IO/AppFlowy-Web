import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { memo, StrictMode } from 'react';

import { FeaturePrompt, FeaturePromptProvider, useFeaturePrompt } from '../FeaturePromptProvider';

jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));

const definition: FeaturePrompt = {
  id: 'test-feature',
  revision: 'first',
  maxShows: 2,
  presentation: 'dialog',
  title: 'Desktop update',
  description: 'Update to see your rows.',
  rememberLabel: 'Already updated',
};

function renderActions(prompt = definition) {
  const create = jest.fn();
  const Actions = () => {
    const request = useFeaturePrompt();

    return <button onClick={async (event) => {
      if (await request(prompt, event.currentTarget)) create();
    }}>Create view</button>;
  };

  const app = (user: string, scope: string) => (
    <StrictMode>
      <FeaturePromptProvider userId={user} scope={scope}><Actions /></FeaturePromptProvider>
    </StrictMode>
  );
  const { rerender } = render(app('alice', 'first'));

  return {
    create,
    click: () => fireEvent.click(screen.getByText('Create view')),
    navigate: (user: string, scope: string) => rerender(app(user, scope)),
  };
}

beforeEach(() => localStorage.clear());

it.each(['dialog', 'tooltip'] as const)('counts two displays and resumes each confirmed %s action once', async (presentation) => {
  const actions = renderActions({ ...definition, presentation });

  actions.click();
  actions.click();
  const notice = await screen.findByRole('dialog', { name: definition.title });

  expect(notice.getAttribute('data-slot')).toBe(presentation === 'dialog' ? 'dialog-content' : 'popover-content');
  expect(actions.create).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText('button.cancel'));
  expect(actions.create).not.toHaveBeenCalled();
  actions.click();
  fireEvent.click(await screen.findByText('web.continue'));
  await waitFor(() => expect(actions.create).toHaveBeenCalledTimes(1));
  actions.navigate('alice', 'second');
  actions.click();
  await waitFor(() => expect(actions.create).toHaveBeenCalledTimes(2));
  expect(screen.queryByRole('dialog')).toBeNull();
});

it('remembers an explicit acknowledgement for the same account and revision', async () => {
  const actions = renderActions();

  actions.click();
  fireEvent.click(await screen.findByLabelText('Already updated'));
  fireEvent.click(screen.getByText('web.continue'));
  await waitFor(() => expect(actions.create).toHaveBeenCalledTimes(1));
  actions.navigate('bob', 'second');
  actions.click();
  expect(await screen.findByRole('dialog')).toBeTruthy();
  actions.navigate('alice', 'third');
  expect(screen.queryByRole('dialog')).toBeNull();
  actions.click();
  await waitFor(() => expect(actions.create).toHaveBeenCalledTimes(2));
});

it('cancels pending creation on navigation and gives a different revision a fresh limit', async () => {
  const actions = renderActions({ ...definition, maxShows: 1 });

  actions.click();
  await screen.findByRole('dialog');
  actions.navigate('alice', 'another-page');
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(actions.create).not.toHaveBeenCalled();
  const other = renderActions({ ...definition, maxShows: 1, revision: 'second' });

  fireEvent.click(screen.getAllByText('Create view')[1]);
  await screen.findByRole('dialog');
  fireEvent.click(screen.getByText('web.continue'));
  await waitFor(() => expect(other.create).toHaveBeenCalledTimes(1));
});

it('allows an immediate action with a zero limit and supports unlimited reminders', async () => {
  const disabled = renderActions({ ...definition, maxShows: 0 });

  disabled.click();
  await waitFor(() => expect(disabled.create).toHaveBeenCalledTimes(1));
  expect(screen.queryByRole('dialog')).toBeNull();
  const always = renderActions({ ...definition, maxShows: 'always' });

  for (let index = 0; index < 3; index++) {
    fireEvent.click(screen.getAllByText('Create view')[1]);
    fireEvent.click(await screen.findByText('button.cancel'));
  }

  expect(always.create).not.toHaveBeenCalled();
});

it('keeps the limit for this tab when persistent storage is blocked', async () => {
  const denied = jest.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('blocked'); });

  try {
    const actions = renderActions({ ...definition, id: 'private-browser', maxShows: 1 });

    actions.click();
    fireEvent.click(await screen.findByText('button.cancel'));
    await act(async () => { actions.click(); });
    expect(actions.create).toHaveBeenCalledTimes(1);
  } finally {
    denied.mockRestore();
  }
});

describe('an action that reaches the check after the page changed', () => {
  // Such an action reads its source over the network first, as a page copy or a template row does.
  function startOn(prompt: FeaturePrompt) {
    let request!: ReturnType<typeof useFeaturePrompt>;
    const Action = () => {
      request = useFeaturePrompt();
      return null;
    };

    const app = (user: string, scope: string) => (
      <FeaturePromptProvider userId={user} scope={scope}><Action /></FeaturePromptProvider>
    );
    const { rerender } = render(app('alice', 'first'));
    const started = request;

    return { check: () => started(prompt), navigate: (user: string, scope: string) => rerender(app(user, scope)) };
  }

  it('continues when no notice is due', async () => {
    const action = startOn({ ...definition, maxShows: 0 });

    action.navigate('alice', 'second');
    expect(await action.check()).toBe(true);
  });

  it('still asks when a notice is due', async () => {
    const action = startOn(definition);

    action.navigate('alice', 'second');
    const decision = action.check();

    fireEvent.click(await screen.findByText('web.continue'));
    expect(await decision).toBe(true);
  });

  it('stops when the account changed', async () => {
    const action = startOn(definition);

    action.navigate('bob', 'first');
    expect(await action.check()).toBe(false);
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});

it('does not render what asks for notices again when the page changes', () => {
  const rendered = jest.fn();
  const Asks = memo(function Asks() {
    useFeaturePrompt();
    rendered();
    return null;
  });
  const app = (scope: string) => <FeaturePromptProvider userId='alice' scope={scope}><Asks /></FeaturePromptProvider>;
  const { rerender } = render(app('first'));

  rendered.mockClear();
  rerender(app('second'));
  expect(rendered).not.toHaveBeenCalled();
});
