import 'react';

declare module 'react' {
  interface CSSProperties {
    /** Electron's window-drag region for the hidden title bar: a WebKit property React's types leave out. */
    WebkitAppRegion?: 'drag' | 'no-drag';
  }
}
