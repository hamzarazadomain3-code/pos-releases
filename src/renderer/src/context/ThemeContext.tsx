/**
 * Theme Context (Phase G) — single source of truth for theme/density state.
 * The actual CSS is driven by attributes on <html>; this context only exposes
 * the current values and setters so components can build UI around them
 * (e.g. a theme selector in Settings).
 */
import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';

export type ThemeMode = 'light' | 'dark';
export type DensityMode = 'comfortable' | 'compact';

interface ThemeContextValue {
  theme: ThemeMode;
  density: DensityMode;
  setTheme: (t: ThemeMode) => void;
  setDensity: (d: DensityMode) => void;
  /** OS preference (read once at startup). */
  osPrefersDark: boolean;
}

const ThemeContext = createContext<ThemeContextValue | null>(null);

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [theme, setThemeState] = useState<ThemeMode>('light');
  const [density, setDensityState] = useState<DensityMode>('comfortable');
  const [osPrefersDark, setOsPrefersDark] = useState(false);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    // Read OS preference once
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    setOsPrefersDark(mq.matches);

    // Read persisted settings
    const savedTheme = localStorage.getItem('user_theme') as ThemeMode | null;
    const savedDensity = localStorage.getItem('user_density') as DensityMode | null;
    const savedHighContrast = localStorage.getItem('user_high_contrast') === 'true';

    const initialTheme = savedTheme ?? (mq.matches ? 'dark' : 'light');
    const initialDensity = savedDensity ?? 'comfortable';

    setThemeState(initialTheme);
    setDensityState(initialDensity);

    // Apply to <html> immediately
    document.documentElement.dataset.theme = initialTheme;
    document.documentElement.dataset.density = initialDensity;
    if (savedHighContrast) document.documentElement.dataset.highContrast = 'true';

    setReady(true);
  }, []);

  const setTheme = (t: ThemeMode) => {
    setThemeState(t);
    localStorage.setItem('user_theme', t);
    document.documentElement.dataset.theme = t;
  };

  const setDensity = (d: DensityMode) => {
    setDensityState(d);
    localStorage.setItem('user_density', d);
    document.documentElement.dataset.density = d;
  };

  if (!ready) return <>{children}</>;

  return (
    <ThemeContext.Provider value={{ theme, density, setTheme, setDensity, osPrefersDark }}>
      {children}
    </ThemeContext.Provider>
  );
}

export function useTheme(): ThemeContextValue {
  const ctx = useContext(ThemeContext);
  if (!ctx) throw new Error('useTheme must be used within ThemeProvider');
  return ctx;
}
