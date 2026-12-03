/**
 * Theme Context (Phase G) — single source of truth for theme/density/contrast.
 *
 * The CSS is driven by attributes on <html>:
 *   data-theme="light|dark"
 *   data-density="comfortable|compact"
 *   data-high-contrast="true|false"
 *
 * The legacy `body.theme-dark` class is kept in sync because the older
 * stylesheet still has body-scoped dark rules. Settings must use this context
 * (never write localStorage/body classes itself), so the two systems cannot
 * drift apart again.
 */
import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';

export type ThemeMode = 'light' | 'dark';
export type DensityMode = 'comfortable' | 'compact';

interface ThemeContextValue {
  theme: ThemeMode;
  density: DensityMode;
  highContrast: boolean;
  setTheme: (t: ThemeMode) => void;
  setDensity: (d: DensityMode) => void;
  setHighContrast: (on: boolean) => void;
  /** OS preference (read once at startup). */
  osPrefersDark: boolean;
}

const ThemeContext = createContext<ThemeContextValue | null>(null);

function readTheme(): ThemeMode | null {
  try {
    const saved = localStorage.getItem('user_theme') ?? localStorage.getItem('theme');
    return saved === 'dark' || saved === 'light' ? saved : null;
  } catch {
    return null;
  }
}

function readDensity(): DensityMode | null {
  try {
    const saved = localStorage.getItem('user_density');
    return saved === 'compact' || saved === 'comfortable' ? saved : null;
  } catch {
    return null;
  }
}

function readHighContrast(): boolean {
  try {
    return localStorage.getItem('user_high_contrast') === 'true';
  } catch {
    return false;
  }
}

function prefersDark(): boolean {
  try {
    return window.matchMedia('(prefers-color-scheme: dark)').matches;
  } catch {
    return false;
  }
}

function applyToDocument(theme: ThemeMode, density: DensityMode, highContrast: boolean): void {
  const root = document.documentElement;
  root.dataset.theme = theme;
  root.dataset.density = density;
  root.dataset.highContrast = highContrast ? 'true' : 'false';
  root.style.colorScheme = theme;
  // Legacy stylesheet compatibility (styles.css uses body.theme-dark).
  document.body?.classList.toggle('theme-dark', theme === 'dark');
}

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [theme, setThemeState] = useState<ThemeMode>(() => readTheme() ?? (prefersDark() ? 'dark' : 'light'));
  const [density, setDensityState] = useState<DensityMode>(() => readDensity() ?? 'comfortable');
  const [highContrast, setHighContrastState] = useState<boolean>(() => readHighContrast());
  const [osPrefersDark] = useState<boolean>(() => prefersDark());

  useEffect(() => {
    applyToDocument(theme, density, highContrast);
  }, [theme, density, highContrast]);

  // Migration from the old Settings toggle: the admin `theme` setting is the
  // shop default only until this device has a user choice.
  useEffect(() => {
    if (readTheme()) return;
    window.api?.admin?.settings
      ?.get('theme')
      .then((value) => {
        if (!readTheme() && (value === 'light' || value === 'dark')) setThemeState(value);
      })
      .catch(() => undefined);
  }, []);

  const setTheme = (t: ThemeMode) => {
    setThemeState(t);
    try {
      localStorage.setItem('user_theme', t);
      // Keep the old key in sync for any older screen still reading it.
      localStorage.setItem('theme', t);
    } catch {
      /* storage blocked — the in-memory choice still applies */
    }
  };

  const setDensity = (d: DensityMode) => {
    setDensityState(d);
    try {
      localStorage.setItem('user_density', d);
    } catch {
      /* storage blocked */
    }
  };

  const setHighContrast = (on: boolean) => {
    setHighContrastState(on);
    try {
      localStorage.setItem('user_high_contrast', on ? 'true' : 'false');
    } catch {
      /* storage blocked */
    }
  };

  return (
    <ThemeContext.Provider value={{ theme, density, highContrast, setTheme, setDensity, setHighContrast, osPrefersDark }}>
      {children}
    </ThemeContext.Provider>
  );
}

export function useTheme(): ThemeContextValue {
  const ctx = useContext(ThemeContext);
  if (!ctx) throw new Error('useTheme must be used within ThemeProvider');
  return ctx;
}
