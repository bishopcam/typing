/** Thin persistence wrapper. Swap for Electron fs / Steam cloud later. */
const PREFIX = 'typing-roguelike:';

export function loadJSON<X>(key: string): X | null {
  try {
    const raw = localStorage.getItem(PREFIX + key);
    return raw ? (JSON.parse(raw) as X) : null;
  } catch {
    return null;
  }
}

export function saveJSON(key: string, value: unknown) {
  try {
    localStorage.setItem(PREFIX + key, JSON.stringify(value));
  } catch {}
}

/** Store an already-serialized string (lets callers cap the size themselves). */
export function saveRaw(key: string, json: string) {
  try {
    localStorage.setItem(PREFIX + key, json);
  } catch {}
}

export function removeKey(key: string) {
  try {
    localStorage.removeItem(PREFIX + key);
  } catch {}
}
