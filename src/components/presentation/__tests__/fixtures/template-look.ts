import type { TemplateLook, TemplatePage, TemplateText } from '../../server-contract';

const text = ([x, y, width, height]: number[], size: number, color: string, align: TemplateText['align'], anchor: TemplateText['anchor']): TemplateText =>
  ({ bounds: { x, y, width, height }, size, bold: size > 30, color, align, anchor });
const dark: TemplatePage['direction'] = {
  paper: '#12243A', ink: '#FFFFFF', accent: '#5FB0F0', tint: '#1E3550', highlight: '#12243A', headingFont: 'Arial', bodyFont: 'Arial',
};
const light: TemplatePage['direction'] = {
  paper: '#FDFBF7', ink: '#1B2430', accent: '#1F5FA8', tint: '#E8EEF5', highlight: '#FFFFFF', headingFont: 'Georgia', bodyFont: 'Verdana',
};
const cover = { assetId: '11111111-1111-4111-8111-111111111111', revision: 'cover' };

/** The pages of an imported template: a light content page between two dark ones that share a picture. */
export const templateLook: TemplateLook = {
  opening: {
    art: cover, direction: dark, room: { x: 90, y: 180, width: 900, height: 400 },
    title: text([90, 220, 760, 160], 54, '#FFFFFF', 'left', 'bottom'), message: text([90, 400, 760, 90], 24, '#C9D8E8', 'left', 'top'),
  },
  content: {
    art: { assetId: '22222222-2222-4222-8222-222222222222', revision: 'content' }, direction: light,
    room: { x: 90, y: 160, width: 1100, height: 470 },
    title: text([90, 52, 980, 84], 34, '#1B2430', 'left', 'middle'), number: text([1130, 656, 60, 28], 14, '#475569', 'right', 'middle'),
  },
  closing: {
    art: cover, direction: dark, room: { x: 240, y: 180, width: 800, height: 400 },
    title: text([240, 250, 800, 120], 48, '#FFFFFF', 'center', 'middle'),
  },
  samples: [{ assetId: '33333333-3333-4333-8333-333333333333', revision: 'sample' }],
};
