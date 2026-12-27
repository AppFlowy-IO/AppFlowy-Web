export const focusFirstRow = (menu: Element) => menu.querySelector<HTMLElement>('[data-row-id]:not(:disabled)')?.focus();
