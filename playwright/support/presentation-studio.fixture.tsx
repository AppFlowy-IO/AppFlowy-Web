import { Suspense, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';

import { initAPIService } from '@/application/services/js-services/http/core';
import AppTheme from '@/components/main/AppTheme';
import { loadSavedDeck } from '@/components/presentation/presentation-client';
import PresentationShell from '@/components/presentation/PresentationShell';
import PresentationStudio from '@/components/presentation/PresentationStudio';
import '@/styles/global.css';
import '@/components/presentation/presentation.css';
import type { PageSnapshot, SavedDeck } from '@/components/presentation/types';

// All API calls are intercepted by Playwright; no workspace credentials or live AI.
initAPIService({ baseURL: location.origin, gotrueURL: location.origin, wsURL: '' });
const snapshot: PageSnapshot = {
  pageId: 'page', title: 'Product launch', revision: '', kind: 'document',
  blocks: [], properties: [], warnings: [],
};
// With `?shared=<deck id>` the studio receives the specified workspace deck.
// Without a supplied deck, it restores the current page's own deck.
const query = new URLSearchParams(location.search);
const shared = query.get('shared');

function Fixture() {
  const [setup, setSetup] = useState(true);
  const [open, setOpen] = useState(true);
  const [deck, setDeck] = useState<SavedDeck>();

  useEffect(() => {
    if (shared) void loadSavedDeck({ workspaceId: 'workspace', pageId: snapshot.pageId }, shared, 1).then(setDeck);
  }, []);
  if (shared && !deck) return null;
  if (!open) return <button onClick={() => setOpen(true)}>Reopen presentation</button>;
  return <PresentationShell setup={setup} preview onClose={() => setOpen(false)}>
    <PresentationStudio workspaceId='workspace' userId='actor' snapshot={snapshot}
      canWrite={!query.has('readOnly')} initialDeck={deck} onSetupChange={setSetup} />
  </PresentationShell>;
}

// As in the app, the studio waits for its translations inside a boundary.
createRoot(document.getElementById('root')!).render(
  <BrowserRouter><AppTheme><Suspense fallback={null}><Fixture /></Suspense></AppTheme></BrowserRouter>
);
