/** One-time CosmJS export password for in-extension keyring handoff. Not the user password. */
export function randomExportPassword(): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
}
