const { app, BrowserWindow, dialog, ipcMain, shell } = require('electron');
const path = require('node:path');
const { spawn } = require('node:child_process');
const http = require('node:http');

const PORT = process.env.PORT || '4317';
const SERVER_URL = `http://127.0.0.1:${PORT}`;
let serverProcess = null;

function waitForServer(url, retries = 40) {
  return new Promise((resolve, reject) => {
    const attempt = (left) => {
      const req = http.get(`${url}/api/auth/me`, (res) => {
        res.resume();
        resolve();
      });
      req.on('error', () => {
        if (left <= 0) return reject(new Error('Local server did not start in time.'));
        setTimeout(() => attempt(left - 1), 250);
      });
    };
    attempt(retries);
  });
}

function startEmbeddedServer() {
  const entry = path.join(__dirname, '..', 'dist-server', 'server', 'index.js');
  serverProcess = spawn(process.execPath, [entry], {
    env: { ...process.env, PORT, HOST: '127.0.0.1', ELECTRON_RUN_AS_NODE: '1' },
    stdio: 'inherit',
  });
}

// Narrow, validated IPC surface (no raw shell or fs access exposed to renderer).
ipcMain.handle('codedock:getVersion', () => app.getVersion());
ipcMain.handle('codedock:selectProjectFolder', async (event) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  const result = await dialog.showOpenDialog(win, {
    title: 'Select Approved Project Folder',
    properties: ['openDirectory'],
  });
  if (result.canceled || !result.filePaths[0]) return null;
  return result.filePaths[0];
});
ipcMain.handle('codedock:openExternal', async (_event, targetUrl) => {
  if (typeof targetUrl !== 'string') return false;
  if (!/^https?:\/\//i.test(targetUrl)) return false;
  await shell.openExternal(targetUrl);
  return true;
});

async function createWindow() {
  const win = new BrowserWindow({
    width: 1380,
    height: 880,
    minWidth: 960,
    minHeight: 620,
    backgroundColor: '#09090b',
    title: 'CodeDock',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  // Block unexpected navigations outside the local origin.
  win.webContents.on('will-navigate', (event, navUrl) => {
    if (!navUrl.startsWith(SERVER_URL)) {
      event.preventDefault();
      if (/^https?:\/\//i.test(navUrl)) shell.openExternal(navUrl);
    }
  });

  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });

  await win.loadURL(SERVER_URL);
}

app.whenReady().then(async () => {
  startEmbeddedServer();
  await waitForServer(SERVER_URL);
  await createWindow();
});

app.on('window-all-closed', () => {
  if (serverProcess) {
    serverProcess.kill('SIGTERM');
    serverProcess = null;
  }
  if (process.platform !== 'darwin') app.quit();
});
