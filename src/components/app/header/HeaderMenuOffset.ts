import { createContext, useContext } from 'react';

// Portaled menus use the viewport for collision detection, including the space
// already occupied by panels to the right of the page.
export const HeaderMenuOffset = createContext(0);

export function useHeaderMenuPadding() {
  const right = useContext(HeaderMenuOffset);

  return right ? { right } : undefined;
}
