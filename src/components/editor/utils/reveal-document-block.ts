const highlights = new WeakMap<HTMLElement, ReturnType<typeof setTimeout>>();

/** Reset the lifetime on every navigation; a repeated click must keep the target visible. */
export function highlightDocumentBlock(element: HTMLElement) {
  clearTimeout(highlights.get(element));
  element.classList.add('highlight-block');
  highlights.set(
    element,
    setTimeout(() => clearDocumentBlockHighlight(element), 5000)
  );
}

export function clearDocumentBlockHighlight(element: HTMLElement) {
  clearTimeout(highlights.get(element));
  highlights.delete(element);
  element.classList.remove('highlight-block');
}

/** Jump in the mounted document even when the route already has the same blockId. */
export function revealDocumentBlock(viewId: string, blockId: string): boolean {
  const element = Array.from(document.querySelectorAll<HTMLElement>('[data-document-id]')).find(
    (element) =>
      element.dataset.documentId === viewId && element.dataset.blockId === blockId && element.getClientRects().length > 0
  );

  if (!element) return false;
  revealDocumentElement(element);
  return true;
}

/** Reveal the exact host's element when the caller already owns its editor. */
export function revealDocumentElement(element: HTMLElement) {
  // Presentation dialogs restore focus on closing. Scroll after that restoration.
  requestAnimationFrame(() => {
    if (!element.isConnected) return;
    element.scrollIntoView({ block: 'center', inline: 'nearest' });
    highlightDocumentBlock(element);
  });
}
