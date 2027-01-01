import { createContext } from 'react';

// Editors that temporarily leave the DOM can take their floating controls
// with them without unmounting the controls or changing the portal target.
export const PortalContainerContext = createContext<{ container: HTMLElement; suspended: boolean } | undefined>(undefined);
