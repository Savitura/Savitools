'use client';

import { createContext, useContext } from 'react';

const LocaleContext = createContext<string>('en');

export function LocaleProvider({
  locale,
  children,
}: {
  locale: string;
  children: React.ReactNode;
}) {
  return <LocaleContext.Provider value={locale}>{children}</LocaleContext.Provider>;
}

export function useCurrentLocale(): string {
  return useContext(LocaleContext);
}

export { localizeHref } from './locale-path';
