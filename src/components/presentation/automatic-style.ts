import type { PresentationStyle } from './types';

// Setup needs a controlled value before a scene exists. Only a reviewed template has
// a selectable identity. Preview and export use the server's saved scene.
export const AUTOMATIC_STYLE: PresentationStyle = {
  id: '',
  name: '',
  description: '',
  color: '',
  background: '',
  font: '',
  footer: '',
  guidelines: '',
};
