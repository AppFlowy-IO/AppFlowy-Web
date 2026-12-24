import { APP_EVENTS } from '@/application/constants';
import type { notification } from '@/proto/messages';

import type { EventEmitter } from 'events';

type Listener = (removed: boolean) => void;

// A grid can render hundreds of mentions. Share one pair of workspace listeners.
function connect(emitter: EventEmitter) {
  const listeners = new Map<string, Set<Listener>>();
  const rosterChanged = (change?: notification.IMentionablePersonListChanged) => {
    if (change?.pageMention) return;
    const id = change?.removedMember?.userUuid || change?.newMember?.userUuid || change?.updateMemberRole?.userUuid;

    if (id) listeners.get(id)?.forEach((notify) => notify(Boolean(change?.removedMember)));
    else listeners.forEach((group) => group.forEach((notify) => notify(false)));
  };

  const profileChanged = ({ userUuid }: notification.IWorkspaceMemberProfileChanged) => {
    if (userUuid) listeners.get(userUuid)?.forEach((notify) => notify(false));
  };

  emitter.on(APP_EVENTS.MENTIONABLE_PERSON_LIST_CHANGED, rosterChanged);
  emitter.on(APP_EVENTS.WORKSPACE_MEMBER_PROFILE_CHANGED, profileChanged);

  return {
    listeners,
    disconnect() {
      emitter.off(APP_EVENTS.MENTIONABLE_PERSON_LIST_CHANGED, rosterChanged);
      emitter.off(APP_EVENTS.WORKSPACE_MEMBER_PROFILE_CHANGED, profileChanged);
    },
  };
}

const subscriptions = new WeakMap<EventEmitter, ReturnType<typeof connect>>();

export function subscribePersonChanges(emitter: EventEmitter, id: string, listener: Listener) {
  const subscription = subscriptions.get(emitter) ?? connect(emitter);
  const group = subscription.listeners.get(id) ?? new Set<Listener>();

  subscriptions.set(emitter, subscription);
  subscription.listeners.set(id, group);
  group.add(listener);

  return () => {
    group.delete(listener);
    if (!group.size) subscription.listeners.delete(id);
    if (!subscription.listeners.size) {
      subscription.disconnect();
      subscriptions.delete(emitter);
    }
  };
}
