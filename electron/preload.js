/**
 * MediaForge AI — Electron preload.
 * Exposes a minimal, safe bridge. No Node APIs, no secrets.
 */
const { contextBridge } = require('electron');

contextBridge.exposeInMainWorld('mediaforge', {
  platform: process.platform,
  isDesktop: true,
  version: process.versions.electron,
});