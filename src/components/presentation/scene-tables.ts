import { subscribeToSceneFonts } from './scene-fonts';

import type { SceneElement } from './server-scene';

type SceneTable = Extract<SceneElement, { kind: 'table' }>;

// The same immutable scene element renders in scene pixels in every SVG viewBox.
const mounted = new Map<SceneTable, Set<HTMLTableElement>>();
const pending = new Set<SceneTable>();
let unsubscribeFonts: (() => void) | undefined;

function scheduleFit(element: SceneTable) {
  // Collect all tables mounted in this commit before measuring any of them.
  if (!pending.size) queueMicrotask(fitTables);
  pending.add(element);
}

function fitTables() {
  const tables = [...pending].flatMap((element) => {
    const copies = mounted.get(element);

    if (!copies) return [];
    const [node] = copies;

    return [{ element, copies, node, size: 20, min: 12, max: 20, scale: 1 }];
  });

  pending.clear();
  let measuring = tables;

  // Group writes before reads. All slides share each layout pass, including the
  // binary search for the largest fitting font in tables without a server grid.
  while (measuring.length) {
    for (const { element, node, size } of measuring) {
      node.style.fontSize = element.layout ? '' : size + 'px';
    }

    measuring = measuring.filter((fit) => {
      const { element, node, size } = fit;
      const { width, height } = element.bounds;

      fit.scale = Math.min(1, height / node.scrollHeight, width / node.scrollWidth);
      if (element.layout || fit.min === fit.max) return false;
      if (fit.scale < 1) fit.max = size - 1;
      else fit.min = size;
      fit.size = Math.ceil((fit.min + fit.max) / 2);
      return fit.size !== size;
    });
  }

  // A substituted font can still overflow a server grid or the minimum font size.
  for (const { copies, node, scale } of tables) {
    for (const copy of copies) {
      copy.style.fontSize = node.style.fontSize;
      copy.style.transform = scale < 1 ? `scale(${scale})` : '';
    }
  }
}

function onFontsLoaded() {
  for (const element of mounted.keys()) scheduleFit(element);
}

export function registerSceneTable(element: SceneTable, node: HTMLTableElement) {
  if (!mounted.size) unsubscribeFonts = subscribeToSceneFonts(onFontsLoaded);
  const copies = mounted.get(element) ?? new Set<HTMLTableElement>();
  const [existing] = copies;

  copies.add(node);
  mounted.set(element, copies);
  if (existing) {
    node.style.fontSize = existing.style.fontSize;
    node.style.transform = existing.style.transform;
  } else scheduleFit(element);

  return () => {
    copies.delete(node);
    if (!copies.size) mounted.delete(element);
    if (!mounted.size) {
      unsubscribeFonts?.();
      unsubscribeFonts = undefined;
    }
  };
}
