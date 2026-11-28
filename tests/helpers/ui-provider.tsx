import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import type { MediaAsset } from '@/lib/types';

/** Non-persisting provider for tests — avoids localStorage in jsdom. */
export function UiProvider({ children }: { children: React.ReactNode }) {
  return <>{children}</>;
}
