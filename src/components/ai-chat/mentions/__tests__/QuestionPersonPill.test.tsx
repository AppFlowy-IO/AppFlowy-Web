import { act, fireEvent, screen, within } from '@testing-library/react';

import { APP_EVENTS } from '@/application/constants';
import { type MentionablePerson, MentionPersonRole } from '@/application/types';

import { QuestionPersonPill } from '../QuestionPersonPill';

import { ANNIE, app, card, hover, OWNER_UID, person, pills, type Reader, renderForReader, resetApp, settle } from './mention-fixtures';

// The repository's lodash mock runs a debounced function at once. The pause before a card is part of what is tested.
jest.unmock('lodash-es');

jest.mock('react-i18next', () => ({
  ...jest.requireActual('react-i18next'),
  useTranslation: () => ({ t: jest.requireActual('./english').inEnglish }),
}));
jest.mock('@/application/services/domains', () => ({ ViewService: {} }));

/** A question whose sender saw the person as "Annie Lee". The roster has her as "Annie Lee-Smith" now. */
async function renderPill(reader?: Reader, label = '@Annie Lee') {
  renderForReader(
    <p data-testid='bubble'>
      What did <QuestionPersonPill personId={ANNIE} label={label} /> commit to?
    </p>,
    reader
  );
  await settle();
}

const pill = () => pills()[0];
const bubble = () => screen.getByTestId('bubble').textContent;

beforeEach(() => {
  resetApp();
  // The roster answers in a microtask, which must run as it does in a browser.
  jest.useFakeTimers({ doNotFake: ['queueMicrotask', 'nextTick'] });
});

afterEach(() => {
  jest.runOnlyPendingTimers();
  jest.useRealTimers();
});

describe('a person in a sent question', () => {
  it('shows @ and the name the workspace has for them now, not the one the sender saw', async () => {
    await renderPill();

    expect(pill().textContent).toBe('@Annie Lee-Smith');
    expect(pill().dataset).toMatchObject({ mentionKind: 'person', status: 'member' });
    expect(pill().className).not.toContain('bg-fill-info-light');
    expect(within(pill()).getByText('@').className).toContain('text-text-primary');
    expect(pill().querySelector('.mention-person .text-text-primary:last-child')?.textContent).toBe('Annie Lee-Smith');
    expect(screen.getByRole('button', { name: 'Person: Annie Lee-Smith' })).toBe(pill());
    expect(bubble()).toBe('What did @Annie Lee-Smith commit to?');
  });

  it('is a placeholder while the roster is read, with nothing of what the sender saw', async () => {
    app.getMentionUser.mockReturnValue(new Promise(() => undefined));
    await renderPill();

    expect(pill().dataset.status).toBe('resolving');
    expect(bubble()).toBe('What did Loading... commit to?');
  });

  it('shows someone who left by the name that was sent, greyed, and says that they are gone', async () => {
    app.getMentionUser.mockResolvedValue(undefined);
    await renderPill();

    expect(pill().textContent).toBe('@Annie Lee');
    expect(pill().dataset.status).toBe('left');
    // On grey, in text that is read as easily as the question's (WCAG AA); the card says why.
    expect(pill().className).toContain('bg-fill-content-visible');
    expect(pill().className).toContain('text-text-primary');
    expect(pill().className).not.toContain('bg-fill-info-light');
    expect(screen.getByRole('button', { name: 'Person: Annie Lee, no longer in this workspace' })).toBe(pill());

    const shown = hover(pill());

    expect(shown.textContent).toBe('Annie LeeNo longer in this workspace');
    expect(shown.querySelector('.text-text-tertiary')).toBeNull();
  });

  it('keeps the text that was sent when the roster cannot be read, and draws no pill for it', async () => {
    app.getMentionUser.mockRejectedValue(new Error('Network Error'));
    await renderPill();

    expect(screen.queryByTestId('chat-question-mention')).toBeNull();
    expect(bubble()).toBe('What did @Annie Lee commit to?');
  });

  it.each(['left', 'unavailable'])('hides legacy address labels when the roster result is %s', async (result) => {
    if (result === 'left') app.getMentionUser.mockResolvedValue(undefined);
    else app.getMentionUser.mockRejectedValue(new Error('offline'));
    await renderPill({ reader: 'guest' }, '@annie@example.com');
    expect(bubble()).toBe('What did @Anonymous commit to?');
    if (result === 'left') expect(hover(pill()).textContent).not.toContain('example.com');
  });

  it('replaces a current member and their open contact card when they leave', async () => {
    await renderPill();
    expect(hover(pill()).textContent).toContain('annie@example.com');
    act(() => void app.emitter.emit(APP_EVENTS.MENTIONABLE_PERSON_LIST_CHANGED, { removedMember: { userUuid: ANNIE } }));
    await settle();

    expect(pill().dataset.status).toBe('left');
    expect(pill().textContent).toBe('@Annie Lee');
    expect(document.body.textContent).not.toContain('annie@example.com');
  });

  it('shows its card on a click and opens no page', async () => {
    await renderPill();

    fireEvent.click(pill());

    expect(card()?.getAttribute('aria-label')).toBe('Person: Annie Lee-Smith');
    expect(within(card() as HTMLElement).getByTestId('chat-mention-person-name').textContent).toBe('Annie Lee-Smith');
    expect(app.onOpenView).not.toHaveBeenCalled();
  });

  it('writes a name with its own characters in what a screen reader hears', async () => {
    app.getMentionUser.mockResolvedValue(person({ name: "Séan O'Brien <R&D>" }));
    await renderPill();

    expect(pill().getAttribute('aria-label')).toBe("Person: Séan O'Brien <R&D>");
    expect(pill().textContent).toBe("@Séan O'Brien <R&D>");
  });

  it('writes the name of someone who left with its own characters, too', async () => {
    app.getMentionUser.mockResolvedValue(undefined);
    renderForReader(<QuestionPersonPill personId={ANNIE} label="@Séan O'Brien <R&D>" />);
    await settle();

    expect(pill().getAttribute('aria-label')).toBe("Person: Séan O'Brien <R&D>, no longer in this workspace");
  });

  it.each(['  ', 'annie@example.com', ' ANNIE@example.com ', 'another@example.org'])(
    'uses Anonymous for a blank or address-like roster name (%s) on the pill and guest card',
    async (name) => {
      app.getMentionUser.mockResolvedValue(person({ name }));
      await renderPill({ reader: 'guest' });

      expect(pill().textContent).toBe('@Anonymous');
      expect(pill().getAttribute('aria-label')).toBe('Person: Anonymous');
      const shown = hover(pill());

      expect(shown.textContent).toContain('Anonymous');
      expect(shown.textContent).not.toContain('@');
    }
  );
});

describe('the card of a person', () => {
  async function personCard(roster: Partial<MentionablePerson> = {}, reader?: Reader) {
    app.getMentionUser.mockResolvedValue(person(roster));
    await renderPill(reader);
    return within(hover(pill()));
  }

  it('shows a member who they are, how to reach them and what they say of themselves', async () => {
    const shown = await personCard();

    expect(shown.getByTestId('chat-mention-person-name').textContent).toBe('Annie Lee-Smith');
    expect(shown.getByTestId('chat-mention-person-role').textContent).toBe('Member');
    expect(shown.getByTestId('chat-mention-person-email').textContent).toBe('annie@example.com');
    expect(shown.getByTestId('chat-mention-person-description').textContent).toBe('Leads planning for the product team');
    expect(shown.getByTestId('chat-mention-person-description').querySelector('strong')?.textContent).toBe('planning');
    expect(shown.queryByTestId('chat-mention-person-invited')).toBeNull();
  });

  it('shows a guest the name and the role, and neither the e-mail address nor the description', async () => {
    const shown = await personCard({}, { reader: 'guest' });

    expect(shown.getByTestId('chat-mention-person-name').textContent).toBe('Annie Lee-Smith');
    expect(shown.getByTestId('chat-mention-person-role').textContent).toBe('Member');
    expect(shown.queryByTestId('chat-mention-person-email')).toBeNull();
    expect(shown.queryByTestId('chat-mention-person-description')).toBeNull();
    expect(document.body.innerHTML).not.toContain('annie@example.com');
    expect(document.body.innerHTML).not.toContain('planning');
  });

  it('shows neither to a reader the app has not placed in the workspace yet', async () => {
    const shown = await personCard({}, { reader: 'unknown' });

    expect(shown.queryByTestId('chat-mention-person-email')).toBeNull();
    expect(shown.queryByTestId('chat-mention-person-description')).toBeNull();
  });

  it.each<[string, Partial<MentionablePerson>, string | null]>([
    ['the owner of the workspace', { uid: OWNER_UID }, 'Owner'],
    ['a member', { uid: '7' }, 'Member'],
    ['a guest', { role: MentionPersonRole.Guest }, 'Guest'],
    ['someone who is neither', { role: MentionPersonRole.Contact }, null],
  ])('says what %s is', async (_case, roster, role) => {
    const shown = await personCard(roster);

    expect(shown.queryByTestId('chat-mention-person-role')?.textContent ?? null).toBe(role);
  });

  it('says that someone was invited and has not joined yet', async () => {
    const shown = await personCard({ invited: true });

    expect(shown.getByTestId('chat-mention-person-invited').textContent).toBe('Invited');
    // The tertiary grey does not reach 4.5:1 on a card.
    expect(shown.getByTestId('chat-mention-person-invited').className).toContain('text-text-primary');
  });

  it('draws an emoji avatar as the emoji', async () => {
    const shown = await personCard({ avatar_url: '🦊' });

    expect(shown.getByText('🦊')).toBeTruthy();
  });

  it('draws the initial of someone who has no avatar', async () => {
    const shown = await personCard({ avatar_url: null });

    expect(shown.getByText('A')).toBeTruthy();
  });

  it('takes the focus when the keyboard opens it, and gives it back to the pill on Escape', async () => {
    await renderPill();
    pill().focus();

    fireEvent.keyDown(pill(), { key: 'F10', shiftKey: true });
    // The card has nothing to press, so the card itself has the focus and is what a screen reader reads.
    expect(document.activeElement).toBe(card());

    fireEvent.keyDown(card() as HTMLElement, { key: 'Escape' });
    expect(card()).toBeNull();
    expect(document.activeElement).toBe(pill());
  });

  it('has nothing to press: mentioning someone in a chat notifies no one', async () => {
    const shown = await personCard();

    expect(shown.queryByRole('button')).toBeNull();
    expect(shown.queryByRole('link')).toBeNull();
  });
});
