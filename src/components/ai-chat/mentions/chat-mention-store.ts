/**
 * What one reader of an AI chat may know of the pages and people its questions mention.
 *
 * A question stores the ids it mentions, never a title or a name, and every member and guest of
 * the workspace reads the chat. So each reader's pills are filled here, from that reader's own
 * outline, lookups and roster, and a page the reader cannot open shows no title.
 *
 * One store serves every pill of a chat:
 * - a page in the outline the app already holds is answered from it, at no cost;
 * - a member's other pages are looked up together, one batched request for the pages that the
 *   pills of one tick ask for (`createViewMetaBatcher`), and a page that could not be read is not
 *   asked for again for `MENTION_FAILURE_TTL_MS`;
 * - a guest's other pages are not looked up at all: the server answers no page lookup of a guest,
 *   so a page outside the guest's outline is one they have no access to;
 * - while the app has not said what the reader is to the workspace, nothing is looked up either;
 * - people come from the workspace roster the app caches (`getMentionUser`);
 * - the app's events are listened to once (`connect`), however many pills there are;
 * - a page or a roster that could not be loaded is tried again when the outline next loads, which
 *   is when the app is in touch with the server again, and not sooner than the same 30 seconds.
 *
 * No React here: the pills read the store through `useSyncExternalStore`.
 */
import type { EventEmitter } from 'events';

import { APP_EVENTS } from '@/application/constants';
import type { LoadViewMeta, MentionablePerson, View } from '@/application/types';
import { findAncestors, findView } from '@/components/_shared/outline/utils';
import { createViewMetaBatcher } from '@/components/database/dashboard/hooks/viewMetaBatch';
import {
  referenceError,
  type ReferenceError as PageMentionFailure,
} from '@/components/editor/components/leaf/mention/usePageReferenceMetadata';

export type { PageMentionFailure };

/** How long a page that could not be read, or a roster that could not be loaded, is not asked for again. */
export const MENTION_FAILURE_TTL_MS = 30_000;

/**
 * A mentioned page, as this reader may see it:
 * - `resolving`: not known yet. Nothing of the page is shown, not even the title the sender saw.
 * - `available`: the reader can open the page. `view` is its metadata as it is now.
 * - `unavailable`: the reader cannot, and `reason` says why. No title is known here.
 */
export type PageMentionState =
  | { status: 'resolving' }
  | { status: 'available'; view: View }
  | { status: 'unavailable'; reason: PageMentionFailure };

/**
 * A mentioned person, as the roster has them:
 * - `resolving`: not known yet;
 * - `member`: a member or guest of the workspace;
 * - `left`: the roster does not list the person, who has left the workspace or was removed;
 * - `unknown`: the roster could not be read, so nothing can be said of the person.
 */
export type PersonMentionState =
  | { status: 'resolving' }
  | { status: 'member'; person: MentionablePerson }
  | { status: 'left' }
  | { status: 'unknown' };

/**
 * What the reader is to the workspace of the chat:
 * - `member`: a member or the owner. Pages outside the outline are looked up.
 * - `guest`: the server answers no page lookup of a guest, so none is sent, and a page outside
 *   the outline is one the guest has no access to.
 * - `unknown`: the app has not said yet, as when a shared link opens a workspace that is not the
 *   reader's own. Nothing is looked up, and no page is called closed.
 */
export type ChatMentionReader = 'member' | 'guest' | 'unknown';

export interface ChatMentionStoreOptions {
  workspaceId: string;
  reader: ChatMentionReader;
  /** The outline the app holds at the time of the call. */
  readOutline: () => View[] | undefined;
  /** The app's lookup of one page. It knows the trash and asks the server. It must not change. */
  loadViewMeta: LoadViewMeta;
  /** The roster's entry for a person, `undefined` when it lists none. The app caches the roster. */
  getMentionUser: (personId: string) => Promise<MentionablePerson | undefined>;
  /** The clock that failures are timed with. Default: `Date.now`. */
  now?: () => number;
}

export interface ChatMentionStore {
  /** What is known of a page now. It asks for nothing. The same object until the answer changes. */
  pageState: (viewId: string) => PageMentionState;
  /**
   * A pill shows the page. `listener` hears every change of `pageState(viewId)`, and a page that
   * is not known, or was unreadable long enough ago, is looked up. Returns how to stop.
   */
  watchPage: (viewId: string, listener: () => void) => () => void;
  /** The reader asks for a page again: the server answers, whatever is cached. */
  retryPage: (viewId: string) => void;
  /** The pages above a page in the outline, the topmost first. None for a page the outline does not hold. */
  pageAncestors: (viewId: string) => View[];
  /** What is known of a person now. It asks for nothing. The same object until the answer changes. */
  personState: (personId: string) => PersonMentionState;
  /** A pill shows the person: as `watchPage`, with the roster in place of a lookup. */
  watchPerson: (personId: string, listener: () => void) => () => void;
  /**
   * Follows the app: the outline as it loads, renames, the trash, and access that is taken away
   * or given back. One listener for each event. Returns how to stop.
   */
  connect: (emitter: EventEmitter) => () => void;
}

type Listener = () => void;

interface PageEntry {
  state: PageMentionState;
  /** The outline gave the answer. An outline that no longer lists the page takes it back. */
  fromOutline: boolean;
  /** When the page was found unreadable, by the store's clock. */
  failedAt?: number;
  /** The lookup whose answer is awaited. Whatever settles the page first drops it. */
  lookup?: object;
  listeners: Set<Listener>;
}

interface PersonEntry {
  state: PersonMentionState;
  /** When the roster could not be loaded for the person, by the store's clock. */
  failedAt?: number;
  loading: boolean;
  listeners: Set<Listener>;
}

const RESOLVING = { status: 'resolving' } as const;
const LEFT = { status: 'left' } as const;
const UNKNOWN = { status: 'unknown' } as const;
// One object for each reason, so that a page that fails the same way twice does not change.
const UNAVAILABLE: Record<PageMentionFailure, PageMentionState> = {
  not_found: { status: 'unavailable', reason: 'not_found' },
  in_trash: { status: 'unavailable', reason: 'in_trash' },
  deleted: { status: 'unavailable', reason: 'deleted' },
  denied: { status: 'unavailable', reason: 'denied' },
  unauthorized: { status: 'unavailable', reason: 'unauthorized' },
  load_failed: { status: 'unavailable', reason: 'load_failed' },
};
const FROM_SERVER = { authoritative: true } as const;

/** What a pill and its card show of a page. Two views that agree in all of it are the same to them. */
function shownOf(view: View): string {
  return JSON.stringify([view.name, view.icon, view.layout, view.extra?.cover, view.is_private, view.is_locked]);
}

function samePageState(a: PageMentionState, b: PageMentionState): boolean {
  if (a === b) return true;
  return a.status === 'available' && b.status === 'available' && shownOf(a.view) === shownOf(b.view);
}

/** The views of `outline` whose ids are `wanted`, found in one walk. */
function listedViews(outline: readonly View[], wanted: ReadonlyMap<string, unknown>): Map<string, View> {
  const listed = new Map<string, View>();
  const stack = [...outline];

  while (stack.length > 0) {
    const view = stack.pop() as View;

    if (wanted.has(view.view_id)) listed.set(view.view_id, view);
    if (view.children?.length) stack.push(...view.children);
  }

  return listed;
}

export function createChatMentionStore({
  workspaceId,
  reader,
  readOutline,
  loadViewMeta,
  getMentionUser,
  now = Date.now,
}: ChatMentionStoreOptions): ChatMentionStore {
  const pages = new Map<string, PageEntry>();
  const people = new Map<string, PersonEntry>();
  // Pages the reader lost access to while the chat was open. An outline that was read before may
  // still list them, so for these the outline is no proof of access.
  const revoked = new Set<string>();
  const batcher = createViewMetaBatcher({ workspaceId, loadViewMeta });
  let outlineLoaded = false;

  const isOld = (failedAt: number | undefined) => failedAt === undefined || now() - failedAt >= MENTION_FAILURE_TTL_MS;

  /** Whether a pill still shows what failed long enough ago to be asked for again. */
  const isDue = (entry: PageEntry | PersonEntry) => entry.listeners.size > 0 && isOld(entry.failedAt);

  /** Whether the app has an outline to judge a guest's pages by. */
  const outlineKnown = () => outlineLoaded || (readOutline()?.length ?? 0) > 0;

  const setPage = (entry: PageEntry, state: PageMentionState, fromOutline = false) => {
    entry.lookup = undefined;
    entry.fromOutline = fromOutline;
    entry.failedAt = state.status === 'unavailable' ? now() : undefined;
    if (samePageState(entry.state, state)) return;
    entry.state = state;
    entry.listeners.forEach((listener) => listener());
  };

  /** Asks for a member's page: with the other pages of this tick, or the server alone (`fromServer`). */
  const lookUp = (viewId: string, entry: PageEntry, fromServer: boolean) => {
    const lookup = {};
    // Access that was taken away is given back by the server's own answer only.
    const load =
      fromServer || revoked.has(viewId) ? loadViewMeta(viewId, undefined, FROM_SERVER) : batcher.loadViewMeta(viewId);

    entry.lookup = lookup;
    load.then(
      (view) => {
        if (entry.lookup !== lookup) return;
        revoked.delete(viewId);
        setPage(entry, view ? { status: 'available', view } : UNAVAILABLE.not_found);
      },
      (error: unknown) => {
        if (entry.lookup === lookup) setPage(entry, UNAVAILABLE[referenceError(error)]);
      }
    );
  };

  /** Settles a page the outline does not answer for. */
  const resolveOffOutline = (viewId: string, entry: PageEntry) => {
    switch (reader) {
      case 'guest':
        // The outline is all a guest has, once there is one to tell by.
        setPage(entry, revoked.has(viewId) || outlineKnown() ? UNAVAILABLE.denied : RESOLVING);
        break;
      case 'unknown':
        setPage(entry, RESOLVING);
        break;
      case 'member':
        setPage(entry, RESOLVING);
        // Asked for once a pill shows the page.
        if (entry.listeners.size > 0) lookUp(viewId, entry, false);
        break;
    }
  };

  /** Settles a page from the start: from the outline if it can answer, else without it. */
  const resolvePage = (viewId: string, entry: PageEntry) => {
    const view = revoked.has(viewId) ? null : findView(readOutline() ?? [], viewId);

    if (view) setPage(entry, { status: 'available', view }, true);
    else resolveOffOutline(viewId, entry);
  };

  const pageEntry = (viewId: string): PageEntry => {
    let entry = pages.get(viewId);

    if (!entry) {
      entry = { state: RESOLVING, fromOutline: false, listeners: new Set() };
      pages.set(viewId, entry);
      resolvePage(viewId, entry);
    }

    return entry;
  };

  const setPerson = (entry: PersonEntry, state: PersonMentionState) => {
    entry.loading = false;
    entry.failedAt = state === UNKNOWN ? now() : undefined;
    if (entry.state === state) return;
    entry.state = state;
    entry.listeners.forEach((listener) => listener());
  };

  const loadPerson = (personId: string, entry: PersonEntry) => {
    if (entry.loading) return;
    entry.loading = true;
    getMentionUser(personId).then(
      (person) => setPerson(entry, person ? { status: 'member', person } : LEFT),
      () => setPerson(entry, UNKNOWN)
    );
  };

  const personEntry = (personId: string): PersonEntry => {
    let entry = people.get(personId);

    if (!entry) {
      entry = { state: RESOLVING, loading: false, listeners: new Set() };
      people.set(personId, entry);
    }

    return entry;
  };

  const handleOutlineLoaded = (outline: View[]) => {
    outlineLoaded = true;
    // A chat that mentions no page has no reason to walk the outline.
    const listed = pages.size > 0 ? listedViews(outline, pages) : new Map<string, View>();

    for (const [viewId, entry] of pages) {
      const view = revoked.has(viewId) ? undefined : listed.get(viewId);

      if (view) setPage(entry, { status: 'available', view }, true);
      // The outline took the page back, or a guest's page waited for an outline that does not list it.
      else if (entry.fromOutline || (reader === 'guest' && entry.state.status === 'resolving')) {
        resolveOffOutline(viewId, entry);
      }
      // The app is in touch with the server again: a page that could not be loaded gets another try.
      else if (entry.state === UNAVAILABLE.load_failed && isDue(entry)) resolveOffOutline(viewId, entry);
    }

    // And so does a roster that could not be read.
    for (const [personId, entry] of people) {
      if (entry.state === UNKNOWN && isDue(entry)) loadPerson(personId, entry);
    }
  };

  const handleViewChanged = (view: View) => {
    const entry = pages.get(view.view_id);

    // A rename is taken for a page the reader is known to open. The event alone is no proof that they may.
    if (!entry || entry.state.status !== 'available' || revoked.has(view.view_id)) return;
    setPage(entry, { status: 'available', view }, entry.fromOutline);
  };

  const handleAccessRevoked = (payload?: { viewId?: string | null }) => {
    const viewId = payload?.viewId;

    if (!viewId) return;
    revoked.add(viewId);
    const entry = pages.get(viewId);

    if (entry) setPage(entry, UNAVAILABLE.denied);
  };

  const handleAccessRestored = (payload?: { viewId?: string | null }) => {
    const viewId = payload?.viewId;

    if (!viewId) return;
    const entry = pages.get(viewId);

    if (reader !== 'member') {
      // Only a member's pages are looked up. The outline lists the page again once it is reloaded.
      revoked.delete(viewId);
      if (entry) resolvePage(viewId, entry);
      return;
    }

    if (!entry || (entry.state.status === 'available' && !revoked.has(viewId))) return;
    // The server says whether the page is the reader's again. An outline read before cannot.
    revoked.add(viewId);
    resolveOffOutline(viewId, entry);
  };

  const handleTrashUpdated = (payload: { workspaceId?: string; trashItems?: View[] }) => {
    if (payload.workspaceId && payload.workspaceId !== workspaceId) return;
    const trashed = new Set(payload.trashItems?.map((view) => view.view_id));

    for (const [viewId, entry] of pages) {
      if (trashed.has(viewId)) setPage(entry, UNAVAILABLE.in_trash);
      // Restored, or deleted for good.
      else if (entry.state === UNAVAILABLE.in_trash) resolvePage(viewId, entry);
    }
  };

  return {
    pageState: (viewId) => pageEntry(viewId).state,

    watchPage: (viewId, listener) => {
      const entry = pageEntry(viewId);
      const { status } = entry.state;

      entry.listeners.add(listener);
      if (!entry.lookup && (status === 'resolving' || (status === 'unavailable' && isOld(entry.failedAt)))) {
        resolvePage(viewId, entry);
      }

      return () => {
        entry.listeners.delete(listener);
      };
    },

    retryPage: (viewId) => {
      const entry = pages.get(viewId);

      if (!entry || entry.lookup) return;
      if (reader !== 'member') {
        resolvePage(viewId, entry);
        return;
      }

      setPage(entry, RESOLVING);
      lookUp(viewId, entry, true);
    },

    pageAncestors: (viewId) => {
      const path = findAncestors(readOutline() ?? [], viewId);

      // The last of the path is the page itself. The space that holds what was shared with the
      // reader is no place of the workspace, and the app shows it nowhere.
      return path ? path.slice(0, -1).filter((view) => !view.extra?.is_hidden_space) : [];
    },

    personState: (personId) => personEntry(personId).state,

    watchPerson: (personId, listener) => {
      const entry = personEntry(personId);
      const { state } = entry;

      entry.listeners.add(listener);
      if (state === RESOLVING || (state === UNKNOWN && isOld(entry.failedAt))) loadPerson(personId, entry);

      return () => {
        entry.listeners.delete(listener);
      };
    },

    connect: (emitter) => {
      emitter.on(APP_EVENTS.OUTLINE_LOADED, handleOutlineLoaded);
      emitter.on(APP_EVENTS.VIEW_META_CHANGED, handleViewChanged);
      emitter.on(APP_EVENTS.TRASH_UPDATED, handleTrashUpdated);
      emitter.on(APP_EVENTS.VIEW_ACCESS_REVOKED, handleAccessRevoked);
      emitter.on(APP_EVENTS.VIEW_ACCESS_RESTORED, handleAccessRestored);

      return () => {
        emitter.off(APP_EVENTS.OUTLINE_LOADED, handleOutlineLoaded);
        emitter.off(APP_EVENTS.VIEW_META_CHANGED, handleViewChanged);
        emitter.off(APP_EVENTS.TRASH_UPDATED, handleTrashUpdated);
        emitter.off(APP_EVENTS.VIEW_ACCESS_REVOKED, handleAccessRevoked);
        emitter.off(APP_EVENTS.VIEW_ACCESS_RESTORED, handleAccessRestored);
      };
    },
  };
}
