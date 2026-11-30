/**
 * MediaForge AI — Electron main process.
 *
 * Responsibilities:
 *  - Point data/media dirs at OS userData (persistent across updates)
 *  - Start the Next.js production server (standalone output) as a child
 *    process and load it in a secure BrowserWindow
 *  - Native notifications for completed jobs
 *  - Secure defaults: no node integration in renderer, context isolation on
 */
const { app, BrowserWindow, shell, Notification } = require('electron');
const { spawn } = require('child_process');
const path = require('path');
const http = require('http');

const PORT = process.env.MEDIAFORGE_PORT || 34567;
const isDev = !!process.env.MEDIAFORGE_DEV;

// Persistent user data locations
process.env.MEDIAFORGE_DATA_DIR = path.join(app.getPath('userData'), 'data');
process.env.MEDIAFORGE_MEDIA_DIR = path.join(app.getPath('userData'), 'media');

let mainWindow = null;
let serverProcess = null;

function waitForServer(url, timeoutMs = 60000) {
  const started = Date.now();
  return new Promise((resolve, reject) => {
    const tryOnce = () => {
      const req = http.get(url, (res) => {
        res.resume();
        resolve();
      });
      req.on('error', () => {
        if (Date.now() - started > timeoutMs) reject(new Error('Server did not start in time'));
        else setTimeout(tryOnce, 500);
      });
    };
    tryOnce();
  });
}

function startServer() {
  if (isDev) return; // dev server is started externally (npm run electron:dev)
  const serverPath = path.join(__dirname, '..', '.next', 'standalone', 'server.js');
  serverProcess = spawn(process.execPath, [serverPath], {
    env: {
      ...process.env,
      PORT: String(PORT),
      HOSTNAME: '127.0.0.1',
      ELECTRON_RUN_AS_NODE: '1',
    },
    stdio: 'inherit',
  });
  serverProcess.on('exit', (code) => {
    if (code && code !== 0) console.error('[MediaForge] Next server exited with code', code);
  });
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 900,
    minHeight: 600,
    backgroundColor: '#0d0d12',
    autoHideMenuBar: true,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      preload: path.join(__dirname, 'preload.js'),
    },
  });

  // Open external links in the system browser
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('http://127.0.0.1') || url.startsWith(`http://localhost:${PORT}`)) {
      return { action: 'allow' };
    }
    void shell.openExternal(url);
    return { action: 'deny' };
  });

  mainWindow.loadURL(`http://127.0.0.1:${PORT}`);
}

app.whenReady().then(async () => {
  startServer();
  try {
    await waitForServer(`http://127.0.0.1:${PORT}/api/health`);
  } catch (err) {
    console.error('[MediaForge]', err.message);
  }
  createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

app.on('before-quit', () => {
  if (serverProcess) serverProcess.kill();
});