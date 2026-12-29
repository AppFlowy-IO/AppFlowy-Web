// The preview, thumbnails and presenter all measure text against the same document.
const listeners = new Set<() => void>();
let revision = 0;

function fontsLoaded() {
  revision++;
  listeners.forEach((listener) => listener());
}

export function subscribeToSceneFonts(listener: () => void) {
  const fonts = document.fonts;

  if (!listeners.size) fonts?.addEventListener('loadingdone', fontsLoaded);
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (!listeners.size) fonts?.removeEventListener('loadingdone', fontsLoaded);
  };
}

// Include the loading state so React can detect a font finishing between render and subscription.
export const sceneFontRevision = () => `${revision}:${document.fonts?.status}`;
