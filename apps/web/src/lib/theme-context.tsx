'use client';

import { createContext, useContext, useEffect, useState } from 'react';

export type ThemeMode = 'light' | 'dark' | 'system';

interface ThemeContextValue {
  mode: ThemeMode;
  setMode: (mode: ThemeMode) => void;
  theme: string;
  setTheme: (theme: string) => void;
  toggleTheme: () => void;
}

const ThemeContext = createContext<ThemeContextValue | null>(null);

const THEME_STORAGE_KEY = 'savitools:theme';

export function ThemeProvider({
  children,
  defaultTheme = 'system',
}: {
  children: React.ReactNode;
  defaultTheme?: ThemeMode;
}) {
  const [mode, setMode] = useState<ThemeMode>(defaultTheme);
  const [systemPrefersDark, setSystemPrefersDark] = useState(false);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    const stored =
      window.localStorage.getItem('theme') || window.localStorage.getItem(THEME_STORAGE_KEY);
    if (stored === 'light' || stored === 'dark' || stored === 'system') {
      setMode(stored as ThemeMode);
    }
    setLoaded(true);
  }, []);

  useEffect(() => {
    const preference = window.matchMedia('(prefers-color-scheme: dark)');
    setSystemPrefersDark(preference.matches);
    const applyTheme = () => {
      setSystemPrefersDark(preference.matches);
      const dark = mode === 'dark' || (mode === 'system' && preference.matches);
      document.documentElement.classList.toggle('dark', dark);
      document.documentElement.classList.toggle('light', !dark);
    };

    applyTheme();
    preference.addEventListener('change', applyTheme);
    if (loaded) {
      window.localStorage.setItem(THEME_STORAGE_KEY, mode);
      window.localStorage.setItem('theme', mode);
    }

    return () => preference.removeEventListener('change', applyTheme);
  }, [loaded, mode]);

  const resolvedTheme =
    mode === 'dark' || (mode === 'system' && systemPrefersDark) ? 'dark' : 'light';

  const toggleTheme = () => {
    setMode(resolvedTheme === 'dark' ? 'light' : 'dark');
  };

  const setTheme = (newTheme: string) => {
    setMode(newTheme as ThemeMode);
  };

  return (
    <ThemeContext.Provider
      value={{
        mode,
        setMode,
        theme: resolvedTheme,
        setTheme,
        toggleTheme,
      }}
    >
      {children}
    </ThemeContext.Provider>
  );
}

export function useTheme() {
  const context = useContext(ThemeContext);
  if (!context) {
    throw new Error('useTheme must be used within a ThemeProvider');
  }
  return context;
}
