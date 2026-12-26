import browser from 'webextension-polyfill';

/**
 * Privileged wallet messages may only come from this extension's UI
 * (popup / side panel). Content scripts always have a tab and a page URL.
 */
export function isTrustedExtensionUiSender(sender: unknown): boolean {
  if (!sender || typeof sender !== 'object') return false;
  const candidate = sender as { id?: string; url?: string; tab?: unknown };
  if (candidate.id && candidate.id !== browser.runtime.id) return false;
  const url = typeof candidate.url === 'string' ? candidate.url : '';
  try {
    if (url.startsWith(browser.runtime.getURL(''))) return true;
  } catch {
    return false;
  }
  // Popup / side panel messages often omit url; content scripts always have a tab.
  return !candidate.tab && candidate.id === browser.runtime.id;
}
