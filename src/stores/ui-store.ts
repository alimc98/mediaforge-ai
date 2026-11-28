'use client';

/**
 * Global UI state (Zustand): command palette, sidebar, media viewer,
 * favorite model ids (persisted locally).
 */
import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import type { MediaAsset } from '@/lib/types';

interface UiState {
  commandPaletteOpen: boolean;
  setCommandPaletteOpen: (open: boolean) => void;
  toggleCommandPalette: () => void;

  sidebarCollapsed: boolean;
  toggleSidebar: () => void;

  /** Media viewer */
  viewerAsset: MediaAsset | null;
  openViewer: (asset: MediaAsset) => void;
  closeViewer: () => void;

  /** Favorite model ids */
  favoriteModelIds: string[];
  toggleFavoriteModel: (id: string) => void;
  isFavoriteModel: (id: string) => boolean;

  /** Online status */
  online: boolean;
  setOnline: (online: boolean) => void;
}

export const useUiStore = create<UiState>()(
  persist(
    (set, get) => ({
      commandPaletteOpen: false,
      setCommandPaletteOpen: (open) => set({ commandPaletteOpen: open }),
      toggleCommandPalette: () => set({ commandPaletteOpen: !get().commandPaletteOpen }),

      sidebarCollapsed: false,
      toggleSidebar: () => set({ sidebarCollapsed: !get().sidebarCollapsed }),

      viewerAsset: null,
      openViewer: (asset) => set({ viewerAsset: asset }),
      closeViewer: () => set({ viewerAsset: null }),

      favoriteModelIds: [],
      toggleFavoriteModel: (id) =>
        set({
          favoriteModelIds: get().favoriteModelIds.includes(id)
            ? get().favoriteModelIds.filter((m) => m !== id)
            : [...get().favoriteModelIds, id],
        }),
      isFavoriteModel: (id) => get().favoriteModelIds.includes(id),

      online: true,
      setOnline: (online) => set({ online }),
    }),
    {
      name: 'mf-ui',
      partialize: (state) => ({
        sidebarCollapsed: state.sidebarCollapsed,
        favoriteModelIds: state.favoriteModelIds,
      }),
    },
  ),
);