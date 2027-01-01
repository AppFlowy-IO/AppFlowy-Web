export function meetingApp(link: string) {
  let url: URL;

  try {
    url = new URL(link);
  } catch {
    return;
  }

  const { protocol, hostname, username, password, port, pathname } = url;

  if (protocol !== 'https:' || port || username || password || !pathname.split('/').some(Boolean)) return;
  if (hostname === 'meet.google.com') return 'Google Meet';
  if (['teams.microsoft.com', 'teams.live.com', 'teams.cloud.microsoft'].includes(hostname)) return 'Microsoft Teams';
  if (hostname === 'facetime.apple.com') return 'FaceTime';
  if (hostname === 'zoom.us' || hostname.endsWith('.zoom.us')) return 'Zoom';
}
