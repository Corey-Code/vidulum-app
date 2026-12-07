/**
 * Global TypeScript declarations for window extensions
 */

import type { Keplr } from './keplr';

declare global {
  interface Window {
    /** Native Vidulum inpage provider (always injected in the extension). */
    vidulum?: Keplr;
  }
}

export {};
