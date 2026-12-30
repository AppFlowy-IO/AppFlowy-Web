// The server must also enable meetings and AI. Capture always requires a local user action.
export const WEB_LIVE_MEETINGS_ENABLED = true;

// Calendar navigation can focus the start button once. It never starts capture
// or writes a recording intent into a shared document.
type StartIntent = { workspaceId: string; userId: string; documentId: string };
let pending: (StartIntent & { requestedAt: number }) | undefined;

export function requestMeetingStart(intent: StartIntent) {
  const request = { ...intent, requestedAt: Date.now() };

  pending = request;
  return () => {
    if (pending === request) pending = undefined;
  };
}

export function consumeMeetingStart({ workspaceId, userId, documentId }: StartIntent) {
  if (!pending) return false;
  const age = Date.now() - pending.requestedAt;

  if (age < 0 || age >= 30_000 || pending.workspaceId !== workspaceId || pending.userId !== userId) {
    pending = undefined;
    return false;
  }

  if (pending.documentId !== documentId) return false;
  pending = undefined;
  return true;
}
