'use client';

/**
 * i18n provider + hook. Language is mirrored in localStorage for instant
 * first paint and persisted by the Settings page's ordered writer. Persian
 * sets dir="rtl" on <html>.
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import type { Language } from '@/lib/types';
import { dictionaries, type Dictionary } from '@/lib/i18n/dictionaries';

interface I18nContextValue {
  language: Language;
  dir: 'ltr' | 'rtl';
  t: Dictionary;
  setLanguage: (lang: Language) => void;
}

const I18nContext = createContext<I18nContextValue | null>(null);

export function I18nProvider({
  initialLanguage = 'en',
  children,
}: {
  initialLanguage?: Language;
  children: React.ReactNode;
}) {
  const [language, setLanguageState] = useState<Language>(initialLanguage);

  useEffect(() => {
    const stored = window.localStorage.getItem('mf-language') as Language | null;
    if (stored && stored !== language) setLanguageState(stored);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const dir: 'ltr' | 'rtl' = language === 'fa' ? 'rtl' : 'ltr';

  useEffect(() => {
    document.documentElement.lang = language;
    document.documentElement.dir = dir;
  }, [language, dir]);

  const setLanguage = useCallback((lang: Language) => {
    setLanguageState(lang);
    window.localStorage.setItem('mf-language', lang);
  }, []);

  const value = useMemo<I18nContextValue>(
    () => ({
      language,
      dir,
      t: dictionaries[language],
      setLanguage,
    }),
    [language, dir, setLanguage],
  );

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n(): I18nContextValue {
  const ctx = useContext(I18nContext);
  if (!ctx) throw new Error('useI18n must be used within I18nProvider');
  return ctx;
}
