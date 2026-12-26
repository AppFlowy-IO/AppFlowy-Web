/** A popup closes on Escape or a press outside before the cell being edited notices. Call this first, so that it saves. */
export function saveEditedCell() {
  if (document.activeElement instanceof HTMLTextAreaElement) document.activeElement.blur();
}
