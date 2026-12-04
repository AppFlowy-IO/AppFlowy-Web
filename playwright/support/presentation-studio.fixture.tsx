import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';

import { initAPIService } from '@/application/services/js-services/http/core';
import AppTheme from '@/components/main/AppTheme';
import PresentationShell from '@/components/presentation/PresentationShell';
import PresentationStudio from '@/components/presentation/PresentationStudio';
import '@/styles/global.css';
import '@/components/presentation/presentation.css';

import type { PageSnapshot } from '@/components/presentation/types';

// All API calls are intercepted by Playwright; no workspace credentials or live AI.
initAPIService({ baseURL: location.origin, gotrueURL: location.origin, wsURL: '' });
const snapshot: PageSnapshot = {
  pageId: 'page', title: 'Product launch', revision: '', kind: 'document',
  blocks: [], properties: [], warnings: [],
};
function Fixture() {
  const [setup, setSetup] = useState(true);
  return <PresentationShell setup={setup} onClose={() => undefined}>
    <PresentationStudio workspaceId='workspace' userId='actor' snapshot={snapshot}
      canWrite onSetupChange={setSetup} />
  </PresentationShell>;
}
createRoot(document.getElementById('root')!).render(<BrowserRouter><AppTheme><Fixture /></AppTheme></BrowserRouter>);
