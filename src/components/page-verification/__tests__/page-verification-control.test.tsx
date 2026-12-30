import { Dialog } from '@mui/material';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { toast } from 'sonner';

import { invalidateActiveVerifications, verificationStore } from '@/application/page-verification/store';
import { PageVerification } from '@/application/page-verification/types';
import * as api from '@/application/services/js-services/http/page-verification-api';
import { Role } from '@/application/types';
import { Popover, PopoverAnchor, PopoverContent } from '@/components/ui/popover';

import { PageVerificationControl } from '../PageVerificationControl';

jest.mock('sonner', () => ({ toast: { error: jest.fn() } }));
jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: jest.requireActual('@/components/ai-chat/mentions/__tests__/english').inEnglish,
    i18n: { language: 'en' },
  }),
}));
jest.mock('@/application/page-verification/database', () => ({ useDatabaseVerification: () => mockDatabase }));
jest.mock('@/application/publish', () => ({ usePublishContext: () => undefined }));
jest.mock('@/application/services/js-services/http/page-verification-api');
jest.mock('@/components/app/app.hooks', () => ({
  useCurrentWorkspaceIdOptional: () => 'workspace',
  useUserWorkspaceInfoOptional: () => ({ selectedWorkspace: { id: 'workspace', role: mockRole } }),
}));
jest.mock('@/components/app/hooks/useServerInfo', () => ({
  useIsOfficialHosted: () => true,
  useServerHostingMode: () => 'cloud',
}));
jest.mock('@/components/main/app.hooks', () => ({
  useAuthenticatedUserIdOptional: () => 'user',
  useCurrentUser: () => undefined,
  useCurrentUserOptional: () => undefined,
}));
jest.mock('@/components/database/components/cell/person/useMentionableUsers', () => ({
  useMentionableUsersWithAutoFetch: () => ({ usersByUid: new Map() }),
}));

let mockRole: Role;
let mockDatabase: Record<string, unknown>;

/** How `executeAPIRequest` rejects: a plain object with the code of the server. */
const failure = { code: 1012, message: 'You do not have permission to perform this action.' };
const failureText = "You don't have permission to do this.";

const unverified: PageVerification = {
  target_id: 'page',
  database_id: null,
  property: null,
  verification: null,
  status: 'unverified',
  can_edit: true,
  eligible: true,
};
const verified: PageVerification = {
  ...unverified,
  status: 'verified',
  verification: {
    id: 'record',
    verified_by: { uid: 42, name: 'Reviewer' },
    verified_at: '2026-10-15T00:00:00Z',
    expires_at: null,
  },
};

/** What Cloud answers for the page. The real store reads it. */
let page: PageVerification;

beforeAll(() => {
  window.PointerEvent = MouseEvent as typeof PointerEvent;
  Element.prototype.scrollIntoView = () => undefined;
  global.ResizeObserver = class {
    observe() {
      return undefined;
    }
    unobserve() {
      return undefined;
    }
    disconnect() {
      return undefined;
    }
  } as unknown as typeof ResizeObserver;
});

beforeEach(() => {
  jest.resetAllMocks();
  page = unverified;
  mockDatabase = {};
  jest.mocked(api.batchPageVerification).mockImplementation(async (_workspace, ids) => ({
    items: [page],
    targets: Object.fromEntries(ids.map((id) => [id, page.target_id])),
  }));
  jest.mocked(api.getPageVerification).mockImplementation(async () => page);
});

/** Answers the request that is started next when the test says so. */
function pending<T>(request: jest.MockedFunction<(...args: never[]) => Promise<T>>) {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const answer = new Promise<T>((onResolve, onReject) => {
    resolve = onResolve;
    reject = onReject;
  });

  request.mockReturnValueOnce(answer);
  return {
    resolve: (value: T) => act(async () => resolve(value)),
    reject: (reason: unknown) => act(async () => reject(reason)),
  };
}

let places = 0;

/** Presses like a pointer that has moved since the last press, or like Enter on the focused element. */
const press = {
  pointer: (element: HTMLElement, clientX = (places += 100)) => {
    fireEvent.pointerDown(element);
    fireEvent.click(element, { detail: 1, clientX });
  },
  keyboard: (element: HTMLElement) => {
    act(() => element.focus());
    fireEvent.keyDown(element, { key: 'Enter' });
    fireEvent.click(element);
  },
};

describe('an error', () => {
  it('shows in the popover it was started from', async () => {
    const request = pending(jest.mocked(api.verifyPage));

    render(<PageVerificationControl targetId='page' />);
    fireEvent.click(await screen.findByRole('button', { name: 'Verify' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Indefinitely' }));
    await request.reject(failure);

    expect(screen.getByRole('alert').textContent).toBe(failureText);
    expect(toast.error).not.toHaveBeenCalled();
  });

  it('moves to a toast when it means that the person may not verify any more', async () => {
    render(<PageVerificationControl targetId='page' />);
    press.pointer(await screen.findByRole('button', { name: 'Verify' }));
    jest.mocked(api.verifyPage).mockRejectedValueOnce(failure);
    page = { ...unverified, can_edit: false };
    press.pointer(await screen.findByRole('menuitem', { name: 'Indefinitely' }));

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(toast.error).toHaveBeenCalledTimes(1);
    expect(jest.mocked(toast.error).mock.calls[0][0]).toBe(failureText);
  });

  it('shows as a toast when the news of that came first', async () => {
    const request = pending(jest.mocked(api.verifyPage));

    render(<PageVerificationControl targetId='page' />);
    press.pointer(await screen.findByRole('button', { name: 'Verify' }));
    press.pointer(await screen.findByRole('menuitem', { name: 'Indefinitely' }));
    page = { ...unverified, can_edit: false };
    await act(async () => invalidateActiveVerifications(true));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await request.reject(failure);

    expect(toast.error).toHaveBeenCalledTimes(1);
    expect(toast.error).toHaveBeenCalledWith(failureText);
  });

  it('moves to a toast when the question about the verification closes', async () => {
    page = verified;
    render(<PageVerificationControl targetId='page' />);
    press.pointer(await screen.findByRole('button', { name: 'Verified' }));
    press.pointer(await screen.findByRole('menuitem', { name: 'Remove verification' }));
    jest.mocked(api.removePageVerification).mockRejectedValueOnce(failure);
    page = { ...verified, can_edit: false };
    press.pointer(await screen.findByRole('button', { name: 'Remove' }));

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(toast.error).toHaveBeenCalledTimes(1);
    expect(toast.error).toHaveBeenCalledWith(failureText);
  });

  it('moves to a toast when somebody has deleted the property', async () => {
    page = { ...unverified, database_id: 'database', property: { id: 'property', database_id: 'database' } };
    render(<PageVerificationControl targetId='page' displayMode='action' />);
    press.pointer(await screen.findByRole('button', { name: 'Verify' }));
    jest.mocked(api.verifyPage).mockRejectedValueOnce(failure);
    page = { ...page, property: null };
    press.pointer(await screen.findByRole('menuitem', { name: 'Indefinitely' }));

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(toast.error).toHaveBeenCalledTimes(1);
    expect(toast.error).toHaveBeenCalledWith(failureText);
  });

  it('does not wait long when the page cannot be read again', async () => {
    render(<PageVerificationControl targetId='page' />);
    press.pointer(await screen.findByRole('button', { name: 'Verify' }));
    const request = pending(jest.mocked(api.verifyPage));

    pending(jest.mocked(api.getPageVerification));
    press.pointer(await screen.findByRole('menuitem', { name: 'Indefinitely' }));
    jest.useFakeTimers();
    try {
      await request.reject(failure);
      expect(screen.queryByRole('alert')).toBeNull();
      await act(() => jest.advanceTimersByTimeAsync(2_000));
      expect(screen.getByRole('alert').textContent).toBe(failureText);
    } finally {
      jest.useRealTimers();
    }
  });

  it('is no news any more when the person has left the page', async () => {
    const request = pending(jest.mocked(api.verifyPage));
    const { unmount } = render(<PageVerificationControl targetId='page' />);

    press.pointer(await screen.findByRole('button', { name: 'Verify' }));
    press.pointer(await screen.findByRole('menuitem', { name: 'Indefinitely' }));
    unmount();
    await request.reject(failure);

    expect(api.getPageVerification).not.toHaveBeenCalled();
    expect(toast.error).not.toHaveBeenCalled();
  });

  it('is nothing that Cloud has saved while the person lost the right to edit', async () => {
    const request = pending(jest.mocked(api.verifyPage));

    render(<PageVerificationControl targetId='page' />);
    press.pointer(await screen.findByRole('button', { name: 'Verify' }));
    press.pointer(await screen.findByRole('menuitem', { name: 'Indefinitely' }));
    page = { ...verified, can_edit: false };
    await act(async () => invalidateActiveVerifications(true));
    await screen.findByRole('button', { name: 'Verified' });
    await request.resolve(page);

    expect(screen.queryByRole('dialog')).toBeNull();
    expect(toast.error).not.toHaveBeenCalled();
  });

  it('shows as a toast when the popover was closed while the request ran', async () => {
    const request = pending(jest.mocked(api.verifyPage));

    render(<PageVerificationControl targetId='page' />);
    fireEvent.click(await screen.findByRole('button', { name: 'Verify' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Indefinitely' }));
    fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
    await request.reject(failure);

    expect(toast.error).toHaveBeenCalledWith(failureText);
  });
});

describe('a popover whose button went away', () => {
  /** Somebody else changed the page. */
  const change = async (next: PageVerification) => {
    page = next;
    await act(async () => invalidateActiveVerifications(false));
  };

  it('stays closed when the page is verified again for somebody who can only read', async () => {
    page = { ...verified, can_edit: false };
    render(<PageVerificationControl targetId='page' />);
    press.pointer(await screen.findByRole('button', { name: 'Verified' }));
    await screen.findByRole('dialog');

    await change({ ...unverified, can_edit: false });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await change({ ...verified, can_edit: false });
    await screen.findByRole('button', { name: 'Verified' });
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('stays closed when "Verify" comes back after somebody else verified the page', async () => {
    render(<PageVerificationControl targetId='page' displayMode='action' />);
    press.pointer(await screen.findByRole('button', { name: 'Verify' }));
    await screen.findByRole('dialog');

    await change(verified);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await change(unverified);
    await screen.findByRole('button', { name: 'Verify' });
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});

describe('what is around it', () => {
  const around = { onClick: jest.fn(), onKeyDown: jest.fn() };

  /** A cell or card has its own clicks and keys. */
  async function openDetails() {
    page = verified;
    render(
      <div {...around}>
        <PageVerificationControl targetId='page' />
      </div>
    );
    press.pointer(await screen.findByRole('button', { name: 'Verified' }));
    return screen.findByRole('menu');
  }

  afterEach(() => {
    expect(around.onClick).not.toHaveBeenCalled();
    expect(around.onKeyDown).not.toHaveBeenCalled();
  });

  it('gets no clicks and keys from the popover', async () => {
    const menu = await openDetails();

    fireEvent.click(menu);
    fireEvent.keyDown(menu, { key: 'Enter' });
    // Left to the browser.
    expect(fireEvent.keyDown(menu, { key: 'Tab' })).toBe(true);
  });

  it('gets no clicks and keys from the question', async () => {
    fireEvent.click(within(await openDetails()).getByRole('menuitem', { name: 'Remove verification' }));
    const cancel = screen.getByRole('button', { name: 'Cancel' });

    fireEvent.keyDown(cancel, { key: 'Enter' });
    fireEvent.click(cancel);
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});

describe('the question before a verification is removed', () => {
  const question = () => screen.queryByRole('dialog', { name: 'Remove verification?' });
  const removeButton = () => screen.getByRole<HTMLButtonElement>('button', { name: 'Remove' });

  async function ask() {
    press.keyboard(await screen.findByRole('button', { name: 'Verified' }));
    press.keyboard(await screen.findByRole('menuitem', { name: 'Remove verification' }));
    expect(question()).toBeTruthy();
    expect(screen.queryByRole('menu')).toBeNull();
    // The popover gives the focus back a moment after it has closed, and a dialog around it takes a lost one.
    await act(() => new Promise((resolve) => setTimeout(resolve, 60)));
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Cancel' }));
  }

  beforeEach(() => {
    page = verified;
  });

  it('keeps it with Cancel, which is chosen first, and gives the focus back', async () => {
    render(<PageVerificationControl targetId='page' />);
    await ask();
    press.keyboard(screen.getByRole('button', { name: 'Cancel' }));

    expect(question()).toBeNull();
    expect(api.removePageVerification).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Verified' }));
  });

  it('removes it, and the focus goes on to the button that takes its place', async () => {
    const request = pending(jest.mocked(api.removePageVerification));

    render(<PageVerificationControl targetId='page' />);
    await ask();
    press.keyboard(removeButton());
    expect(removeButton().getAttribute('aria-busy')).toBe('true');
    await request.resolve(unverified);

    expect(question()).toBeNull();
    expect(api.removePageVerification).toHaveBeenCalledWith('workspace', 'page');
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Verify' }));
  });

  it('stays open with the reason when that fails, and can be answered again', async () => {
    const request = pending(jest.mocked(api.removePageVerification));

    render(<PageVerificationControl targetId='page' />);
    await ask();
    fireEvent.click(removeButton());
    await request.reject(failure);

    expect(within(question()!).getByRole('alert').textContent).toBe(failureText);
    jest.mocked(api.removePageVerification).mockResolvedValue(unverified);
    fireEvent.click(removeButton());
    await waitFor(() => expect(question()).toBeNull());
    expect(toast.error).not.toHaveBeenCalled();
  });

  it.each([
    ['removes', unverified],
    ['renews', { ...verified, verification: { ...verified.verification!, id: 'newer' } }],
  ])('closes when somebody else %s the verification', async (_name, answer) => {
    render(<PageVerificationControl targetId='page' />);
    await ask();
    act(() => verificationStore('workspace', 'user').accept(answer));

    expect(question()).toBeNull();
    expect(api.removePageVerification).not.toHaveBeenCalled();
  });

  it('can be asked in a dialog that keeps the focus to itself', async () => {
    render(
      <Dialog open>
        <PageVerificationControl targetId='page' />
      </Dialog>
    );
    await ask();
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    expect(question()).toBeNull();
    expect(screen.getByRole('button', { name: 'Verified' })).toBeTruthy();
  });
});

it('closes when somebody else removes the verification it shows', async () => {
  page = verified;
  render(<PageVerificationControl targetId='page' />);
  fireEvent.click(await screen.findByRole('button', { name: 'Verified' }));
  await screen.findByRole('dialog', { name: 'Verification' });
  act(() => verificationStore('workspace', 'user').accept(unverified));

  expect(screen.getByRole('button', { name: 'Verify' })).toBeTruthy();
  expect(screen.queryByRole('dialog')).toBeNull();
});

describe('a double click', () => {
  let time: jest.SpyInstance;

  beforeEach(() => {
    page = verified;
    time = jest.spyOn(Event.prototype, 'timeStamp', 'get').mockReturnValue(1000);
  });
  afterEach(() => {
    time.mockRestore();
  });

  it('does not choose the period that takes the place of "Renew verification"', async () => {
    render(<PageVerificationControl targetId='page' />);
    press.pointer(await screen.findByRole('button', { name: 'Verified' }), 10);
    press.pointer(await screen.findByRole('menuitem', { name: 'Renew verification' }), 200);
    const period = screen.getByRole('menuitem', { name: /^For 7 days/ });

    time.mockReturnValue(1200);
    press.pointer(period, 203);
    time.mockReturnValue(1400);
    press.pointer(period, 203);
    expect(api.verifyPage).not.toHaveBeenCalled();
    time.mockReturnValue(1600);
    press.pointer(period, 203);
    expect(api.verifyPage).toHaveBeenCalledTimes(1);
  });

  it('is not what a quick click on another row is', async () => {
    render(<PageVerificationControl targetId='page' />);
    press.pointer(await screen.findByRole('button', { name: 'Verified' }), 10);
    press.pointer(await screen.findByRole('menuitem', { name: 'Renew verification' }), 200);
    press.pointer(screen.getByRole('menuitem', { name: /^For 7 days/ }), 260);
    expect(api.verifyPage).toHaveBeenCalledTimes(1);
  });

  it('does not answer the question whether to remove the verification', async () => {
    render(<PageVerificationControl targetId='page' />);
    press.pointer(await screen.findByRole('button', { name: 'Verified' }), 10);
    press.pointer(await screen.findByRole('menuitem', { name: 'Remove verification' }), 200);
    press.pointer(screen.getByRole('button', { name: 'Remove' }), 200);
    expect(api.removePageVerification).not.toHaveBeenCalled();
    expect(screen.getByRole('dialog', { name: 'Remove verification?' })).toBeTruthy();
  });

  it('is nothing else than Enter that is held', async () => {
    render(<PageVerificationControl targetId='page' />);
    press.keyboard(await screen.findByRole('button', { name: 'Verified' }));
    const renew = await screen.findByRole('menuitem', { name: 'Renew verification' });

    // A key press that is not prevented would click.
    expect(fireEvent.keyDown(renew, { key: 'Enter', repeat: true })).toBe(false);
    expect(fireEvent.keyDown(renew, { key: 'Enter' })).toBe(true);
  });
});

describe('a day that somebody types', () => {
  const open = async () => {
    render(<PageVerificationControl targetId='page' />);
    press.pointer(await screen.findByRole('button', { name: 'Verify' }));
    press.pointer(await screen.findByRole('menuitem', { name: 'Pick a date' }));
    const date = screen.getByTestId<HTMLInputElement>('datetime-date-input');
    const verify = within(screen.getByRole('dialog')).getByRole<HTMLButtonElement>('button', { name: 'Verify' });

    return {
      verify,
      type: (value: string) => {
        fireEvent.change(date, { target: { value } });
        fireEvent.blur(date);
      },
    };
  };

  it('is saved as it was typed', async () => {
    const { type, verify } = await open();

    type('3/1/2099');
    press.pointer(verify);
    expect(api.verifyPage).toHaveBeenCalledWith(
      'workspace',
      'page',
      { kind: 'custom', expires_at: new Date(2099, 2, 1, 23, 59, 59, 999).toISOString() },
      undefined
    );
  });

  it('is not replaced by another one when nobody can read it', async () => {
    const { type, verify } = await open();

    type('1 March 2099');
    expect(screen.getByRole('alert').textContent).toBe('Choose a future expiration date.');
    expect(verify.disabled).toBe(true);
    type('03/01/2099');
    expect(screen.queryByRole('alert')).toBeNull();
    expect(verify.disabled).toBe(false);
  });
});

describe('the focus', () => {
  const focused = () => document.activeElement as HTMLElement;

  beforeEach(() => {
    page = verified;
  });

  it('moves to the first control of every step with the keyboard', async () => {
    render(<PageVerificationControl targetId='page' />);
    press.keyboard(await screen.findByRole('button', { name: 'Verified' }));
    const renew = await screen.findByRole('menuitem', { name: 'Renew verification' });

    expect(focused()).toBe(renew);
    press.keyboard(renew);
    expect(focused()).toBe(screen.getByRole('menuitem', { name: /^For 90 days/ }));
    press.keyboard(screen.getByRole('menuitem', { name: 'Pick a date' }));
    const date = screen.getByTestId<HTMLInputElement>('datetime-date-input');

    expect(focused()).toBe(date);
    expect(date.selectionEnd).toBe(date.value.length);
    press.keyboard(screen.getByRole('button', { name: 'Back' }));
    expect(focused()).toBe(screen.getByRole('menuitem', { name: /^For 90 days/ }));
  });

  it('moves to the menu and not to a row with a pointer', async () => {
    render(<PageVerificationControl targetId='page' />);
    press.pointer(await screen.findByRole('button', { name: 'Verified' }));
    const renew = await screen.findByRole('menuitem', { name: 'Renew verification' });

    expect(focused()).toBe(screen.getByRole('menu', { name: 'Verification actions' }));
    press.pointer(renew);
    expect(focused()).toBe(screen.getByRole('menu', { name: 'Renew verification' }));
    fireEvent.keyDown(focused(), { key: 'ArrowDown' });
    expect(focused()).toBe(screen.getByRole('menuitem', { name: /^For 90 days/ }));
  });

  it('follows the pointer to a row and leaves it with the pointer', async () => {
    render(<PageVerificationControl targetId='page' />);
    press.pointer(await screen.findByRole('button', { name: 'Verified' }));
    const remove = await screen.findByRole('menuitem', { name: 'Remove verification' });

    fireEvent.mouseMove(remove);
    expect(focused()).toBe(remove);
    fireEvent.mouseLeave(remove);
    expect(focused()).toBe(screen.getByRole('menu'));
  });

  // The window of a calendar event is a modal popover.
  it('moves to the menu with a pointer in a modal popover, which holds it', async () => {
    render(
      <Popover modal open>
        <PopoverAnchor />
        <PopoverContent>
          <PageVerificationControl targetId='page' />
        </PopoverContent>
      </Popover>
    );
    press.pointer(await screen.findByRole('button', { name: 'Verified' }));

    expect(document.activeElement).toBe(await screen.findByRole('menu'));
  });

  it('can move to the popover of a dialog, which holds it', async () => {
    render(
      <Dialog open>
        <PageVerificationControl targetId='page' />
      </Dialog>
    );
    press.keyboard(await screen.findByRole('button', { name: 'Verified' }));
    const popover = await screen.findByRole('dialog', { name: 'Verification' });

    expect(popover.closest('.MuiDialog-container')).toBeTruthy();
    expect(popover.closest('.MuiDialog-paper')).toBeNull();
  });

  it('stays in the popover when Enter confirms a typed date in a dialog', async () => {
    // jsdom takes a page without a focused element for a page in the background.
    jest.spyOn(document, 'hasFocus').mockReturnValue(true);
    render(
      <Dialog open>
        <PageVerificationControl targetId='page' />
      </Dialog>
    );
    press.keyboard(await screen.findByRole('button', { name: 'Verified' }));
    press.keyboard(await screen.findByRole('menuitem', { name: 'Renew verification' }));
    press.keyboard(screen.getByRole('menuitem', { name: 'Pick a date' }));
    const date = screen.getByTestId('datetime-date-input');

    act(() => date.focus());
    fireEvent.change(date, { target: { value: '02/03/2099' } });
    fireEvent.keyDown(date, { key: 'Enter' });
    // The dialog looks for a lost focus every 50 ms.
    await act(() => new Promise((resolve) => setTimeout(resolve, 120)));

    expect(screen.getByText('February 2099')).toBeTruthy();
  });
});

describe('the sheet of a phone', () => {
  const width = window.innerWidth;
  const title = () => screen.getByTestId('mobile-sheet-title').textContent;

  beforeEach(() => {
    page = verified;
    window.innerWidth = 390;
  });
  afterEach(() => {
    window.innerWidth = width;
  });

  it('shows every step below its title, with the way back', async () => {
    render(<PageVerificationControl targetId='page' />);
    press.pointer(await screen.findByRole('button', { name: 'Verified' }));
    expect(title()).toBe('Verification');
    expect(screen.queryByRole('button', { name: 'Back' })).toBeNull();
    press.pointer(screen.getByRole('button', { name: 'Renew verification' }));
    expect(title()).toBe('Renew verification');
    press.pointer(screen.getByRole('button', { name: 'Pick a date' }));
    expect(title()).toBe('Pick a date');
    // The focus would open the keyboard of the phone.
    expect(document.activeElement).not.toBe(screen.getByTestId('datetime-date-input'));
    press.pointer(screen.getByRole('button', { name: 'Back' }));
    expect(title()).toBe('Renew verification');
  });

  it('closes with a tap beside it and leaves the card behind it alone', async () => {
    const openCard = jest.fn();

    render(
      <div onClick={openCard}>
        <PageVerificationControl targetId='page' />
      </div>
    );
    press.pointer(await screen.findByRole('button', { name: 'Verified' }));
    fireEvent.click(screen.getByText('Reviewer', { selector: 'dd *' }));
    expect(screen.getByTestId('mobile-sheet')).toBeTruthy();
    // The rest of the tap that Radix waits for.
    fireEvent.click(document.querySelector('[data-slot="dialog-overlay"]') as Element);

    expect(screen.queryByTestId('mobile-sheet')).toBeNull();
    expect(openCard).not.toHaveBeenCalled();
  });

  it('makes room for the question before a verification is removed', async () => {
    render(<PageVerificationControl targetId='page' />);
    press.pointer(await screen.findByRole('button', { name: 'Verified' }));
    press.pointer(screen.getByRole('button', { name: 'Remove verification' }));

    expect(screen.queryByTestId('mobile-sheet')).toBeNull();
    expect(screen.getByRole('dialog', { name: 'Remove verification?' })).toBeTruthy();
  });

  it('gives the focus back to the button it was opened from with the keyboard', async () => {
    render(<PageVerificationControl targetId='page' />);
    const badge = await screen.findByRole('button', { name: 'Verified' });

    press.keyboard(badge);
    fireEvent.keyDown(screen.getByRole('button', { name: 'Renew verification' }), { key: 'Escape' });

    expect(screen.queryByTestId('mobile-sheet')).toBeNull();
    expect(document.activeElement).toBe(badge);
  });
});

describe('a workspace without Pro', () => {
  const Address = () => <output>{useLocation().search}</output>;
  const openControl = async (role: Role) => {
    page = { ...unverified, eligible: false };
    mockRole = role;
    render(
      <MemoryRouter>
        <PageVerificationControl targetId='page' />
        <Address />
      </MemoryRouter>
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Verify' }));
    await screen.findByRole('dialog', { name: 'Verify any page with Pro' });
  };

  it('offers the upgrade to its owner', async () => {
    await openControl(Role.Owner);
    fireEvent.click(screen.getByRole('button', { name: 'Upgrade to Pro' }));

    expect(screen.getByRole('status').textContent).toBe('?action=change_plan');
  });

  it('takes the place of the periods when the plan ends while they are open', async () => {
    mockRole = Role.Owner;
    page = unverified;
    const request = pending(jest.mocked(api.verifyPage));

    render(<PageVerificationControl targetId='page' />, { wrapper: MemoryRouter });
    press.pointer(await screen.findByRole('button', { name: 'Verify' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: /For 90 days/ }));
    page = { ...unverified, eligible: false };
    await request.reject({ code: 1090, message: 'Upgrade to Pro to unlock Page Verification.' });
    expect(await screen.findByText('Verify any page with Pro')).toBeTruthy();
    expect(screen.queryByRole('menuitem', { name: /For 90 days/ })).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();

    // The plan was bought in the meantime.
    page = unverified;
    await act(() => verificationStore('workspace', 'user').refresh('page'));
    expect(await screen.findByRole('menuitem', { name: /For 90 days/ })).toBeTruthy();
  });

  it('tells a member whom to ask instead of offering a button that fails', async () => {
    await openControl(Role.Member);

    expect(screen.getByText('Ask your workspace owner to upgrade to Pro.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Upgrade to Pro' })).toBeNull();
  });
});

describe('a row whose database has no Verification property', () => {
  const create = jest.fn();
  /** Cloud has the property, its field is bound, and the store reads the pages of the database again. */
  const addProperty = async () => {
    page = { ...page, property: { id: 'property', database_id: 'database' } };
    mockDatabase = { ...mockDatabase, fieldId: 'field' };
    verificationStore('workspace', 'user').invalidateDatabase('database');
  };

  const openSetup = async () => {
    render(<PageVerificationControl targetId='page' />);

    fireEvent.click(await screen.findByRole('button', { name: 'Verify' }));

    return screen.findByRole('dialog', { name: 'Add Verification' });
  };

  const add = () => screen.getByRole<HTMLButtonElement>('button', { name: 'Add Verification' });

  beforeEach(() => {
    page = { ...unverified, database_id: 'database' };
    mockDatabase = { databaseId: 'database', state: { can_edit: true }, create };
    create.mockImplementation(addProperty);
  });

  it('goes on with the periods in the same popover after the property was added', async () => {
    const popover = await openSetup();

    fireEvent.click(add());
    await screen.findByRole('menu', { name: 'Verify page' });

    expect(screen.getByRole('dialog')).toBe(popover);
    fireEvent.click(screen.getByRole('menuitem', { name: 'Indefinitely' }));
    await waitFor(() => expect(api.verifyPage).toHaveBeenCalledWith('workspace', 'page', expect.anything(), 'property'));
  });

  it('goes on although the news of the property arrives while the page is read', async () => {
    const popover = await openSetup();

    jest.mocked(api.getPageVerification).mockImplementationOnce(async () => {
      invalidateActiveVerifications();
      return page;
    });
    fireEvent.click(add());
    await screen.findByRole('menu', { name: 'Verify page' });

    expect(screen.getByRole('dialog')).toBe(popover);
  });

  it('stays closed when it was closed while the property was added', async () => {
    const request = pending(create);

    await openSetup();
    fireEvent.click(add());
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    await act(addProperty);
    await request.resolve(undefined);

    await waitFor(() => expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Verify' }).disabled).toBe(false));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('shows that the database has not answered yet', async () => {
    mockDatabase = { ...mockDatabase, state: undefined, loading: true };
    await openSetup();

    expect(add().getAttribute('aria-busy')).toBe('true');
  });

  it.each([
    ['may not edit it', { can_edit: false }],
    ['may not read it', undefined],
  ])('says why the property cannot be added when the person %s', async (_name, state) => {
    mockDatabase = { ...mockDatabase, state };
    await openSetup();

    expect(add().disabled).toBe(true);
    expect(document.getElementById(add().getAttribute('aria-describedby')!)?.textContent).toBe(
      'You need permission to edit this database’s properties.'
    );
  });
});

it('offers the periods for a row with the property although its database has not answered yet', async () => {
  page = { ...unverified, database_id: 'database', property: { id: 'property', database_id: 'database' } };
  mockDatabase = { databaseId: 'database', loading: true };
  render(<PageVerificationControl targetId='page' />);
  fireEvent.click(await screen.findByRole('button', { name: 'Verify' }));

  expect(await screen.findByRole('menu', { name: 'Verify page' })).toBeTruthy();
});
