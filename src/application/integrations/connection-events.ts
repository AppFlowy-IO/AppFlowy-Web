const changes = new EventTarget();
const source = Math.random().toString(36);
const revisions = new Map<string, number>();
let receiver: BroadcastChannel | undefined;
let subscribers = 0;

export function connectionsRevision(workspaceId: string) {
  return revisions.get(workspaceId) ?? 0;
}

function changed(workspaceId: string) {
  // Advance once per notification, before any consumer starts a new read.
  revisions.set(workspaceId, connectionsRevision(workspaceId) + 1);
  changes.dispatchEvent(new CustomEvent('change', { detail: workspaceId }));
}

export function notifyConnectionsChanged(workspaceId: string) {
  changed(workspaceId);
  if (typeof BroadcastChannel !== 'undefined') {
    const channel = new BroadcastChannel('appflowy-integrations');

    channel.postMessage({ workspaceId, source });
    channel.close();
  }
}

export function onConnectionsChanged(workspaceId: string, callback: () => void) {
  const listener = (event: Event) => {
    if ((event as CustomEvent<string>).detail === workspaceId) callback();
  };

  changes.addEventListener('change', listener);
  subscribers++;
  if (!receiver && typeof BroadcastChannel !== 'undefined') {
    receiver = new BroadcastChannel('appflowy-integrations');
    receiver.onmessage = (event: MessageEvent<{ workspaceId?: string; source?: string } | null>) => {
      if (event.data?.workspaceId && event.data.source !== source) changed(event.data.workspaceId);
    };
  }

  let subscribed = true;

  return () => {
    if (!subscribed) return;
    subscribed = false;
    changes.removeEventListener('change', listener);
    if (--subscribers === 0) {
      receiver?.close();
      receiver = undefined;
    }
  };
}
