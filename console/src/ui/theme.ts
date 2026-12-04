/**
 * Console theme: single source of truth.
 *
 * - `system` follows `prefers-color-scheme` (no attribute on `<html>`); `light` and `dark` force it
 *   with `data-theme` on `<html>`. `styles.css` defines all three cases.
 * - Saved in `localStorage` under the key `console.theme`. If storage is not available, the theme
 *   still works for the duration of the session.
 * - `applySavedTheme()` is called in `main.ts` before mounting the app, so there is no flash.
 * - `useTheme()` gives the reactive theme to read and change it from any component.
 */
import { computed, ref, type WritableComputedRef } from 'vue';

export type Theme = 'system' | 'light' | 'dark';

export const THEMES: readonly Theme[] = ['system', 'light', 'dark'];

export const THEME_LABEL: Record<Theme, string> = {
  system: 'System',
  light: 'Light',
  dark: 'Dark',
};

const STORAGE_KEY = 'console.theme';

const current = ref<Theme>('system');
let listening = false;

function isTheme(value: unknown): value is Theme {
  return typeof value === 'string' && (THEMES as readonly string[]).includes(value);
}

function readStored(): Theme {
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    if (isTheme(stored)) return stored;
  } catch {
    /* storage not available */
  }
  return 'system';
}

function writeStored(theme: Theme) {
  try {
    localStorage.setItem(STORAGE_KEY, theme);
  } catch {
    /* storage not available */
  }
}

function applyToDocument(theme: Theme) {
  const root = document.documentElement;
  if (theme === 'system') delete root.dataset.theme;
  else root.dataset.theme = theme;
}

/**
 * Applies the theme without transitions: controls with a `transition` on colour or background would
 * change later than the rest of the page.
 */
function applyWithoutTransitions(theme: Theme) {
  const style = document.createElement('style');
  style.textContent = '*,*::before,*::after{transition:none!important}';
  document.head.appendChild(style);
  applyToDocument(theme);
  // Forces a style recalculation with transitions disabled before restoring them.
  void document.body.offsetHeight;
  requestAnimationFrame(() => style.remove());
}

/** Changes made in another console tab. */
function onStorage(event: StorageEvent) {
  if (event.key !== STORAGE_KEY && event.key !== null) return;
  const next = readStored();
  if (next === current.value) return;
  current.value = next;
  applyWithoutTransitions(next);
}

/** Reads the saved theme and applies it to `<html>`. Call once at start-up, before mounting the app. */
export function applySavedTheme(): Theme {
  current.value = readStored();
  applyToDocument(current.value);
  if (!listening) {
    window.addEventListener('storage', onStorage);
    listening = true;
  }
  return current.value;
}

/** Changes the theme, applies it and saves it. */
export function setTheme(theme: Theme) {
  if (!isTheme(theme) || theme === current.value) return;
  current.value = theme;
  applyWithoutTransitions(theme);
  writeStored(theme);
}

export interface UseTheme {
  /** Chosen theme; can be used with `v-model`. */
  theme: WritableComputedRef<Theme>;
  setTheme: (theme: Theme) => void;
}

/** Reactive theme shared by the whole console. */
export function useTheme(): UseTheme {
  const theme = computed<Theme>({
    get: () => current.value,
    set: setTheme,
  });
  return { theme, setTheme };
}
