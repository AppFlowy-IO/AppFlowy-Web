import type { NavigateOptions, To } from 'react-router-dom';

declare module 'react-router-dom' {
  // App mounts a declarative BrowserRouter, whose navigation is synchronous.
  interface NavigateFunction {
    (to: To, options?: NavigateOptions): void;
    (delta: number): void;
  }
}
