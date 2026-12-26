const { app, BrowserWindow, shell } = require('electron');
const path = require('node:path');
const { spawn } = require('node:child_process');
const http = require('node:http');

const PORT = process.env.PORT || '4317';
const SERVER_URL = `http://127.0.0.1:${PORT}`;
let serverProcess = null;

function waitForServer(url, retries = 40) {
  return new Promise((resolve, reject) => {
    const attempt = (left) => {
      const req = http.get(`${url}/api/snapshot`, (res) => {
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

async function createWindow() {
  const win = new BrowserWindow({
    width: 1360,
    height: 860,
    minWidth: 960,
    minHeight: 620,
    backgroundColor: '#09090b',
    title: 'CodeDock',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  win.webContents.setWindowOpenHandler(({ url }) => {
    shell.openExternal(url);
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
