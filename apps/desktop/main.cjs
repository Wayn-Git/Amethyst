const { app, BrowserWindow, Tray, Menu, ipcMain, shell, Notification, nativeImage, globalShortcut } = require('electron');
const path = require('path');
const http = require('http');
const { spawn } = require('child_process');
const { nectarlinkEnvironment } = require('./nectarlink.cjs');
let autoUpdater = null;
try {
  autoUpdater = require('electron-updater').autoUpdater;
} catch (e) {
  console.warn('[Amethyst Supervisor] electron-updater not initialized:', e.message);
}

let activePort = parseInt(process.env.AMETHYST_PORT || '8000', 10);
const IS_DEV = process.env.ELECTRON_DEV === '1' || !app.isPackaged;

// Hardware acceleration & GPU stability
app.commandLine.appendSwitch('ozone-platform-hint', 'auto');
app.commandLine.appendSwitch('ignore-gpu-blocklist');
app.commandLine.appendSwitch('enable-gpu-rasterization');
app.commandLine.appendSwitch('enable-zero-copy');
app.commandLine.appendSwitch('enable-accelerated-2d-canvas');
app.commandLine.appendSwitch('enable-accelerated-video-decode');
if (process.platform === 'linux') {
  app.commandLine.appendSwitch('disable-gpu-sandbox');
  app.commandLine.appendSwitch('disable-gpu-process-crash-limit');
}

let mainWindow = null;
let splashWindow = null;
let spotlightWindow = null;
let currentRegisteredShortcut = null;
let tray = null;
let backendProcess = null;
let isQuitting = false;
let pingInterval = null;
let trayEnabled = true;

let latestUpdateInfo = null;
let updateDownload = null;
let pendingAutoInstall = false;
let updateState = {
  status: 'idle',
  currentVersion: app.getVersion(),
  version: null,
  percent: 0,
  error: null,
};

function updateSnapshot() {
  return { ...updateState };
}

function publishUpdate(patch) {
  updateState = { ...updateState, ...patch };
  const snapshot = updateSnapshot();
  for (const window of [mainWindow, spotlightWindow]) {
    if (window && !window.isDestroyed()) {
      window.webContents.send('desktop:update-status', snapshot);
    }
  }
  return snapshot;
}

function startUpdateDownload() {
  if (!autoUpdater) {
    return Promise.reject(new Error('Automatic updates are unavailable in this build'));
  }
  if (updateDownload) return updateDownload;
  publishUpdate({ status: 'downloading', percent: 0, error: null });
  updateDownload = autoUpdater.downloadUpdate()
    .catch((err) => {
      publishUpdate({ status: 'error', error: err?.message || String(err) });
      pendingAutoInstall = false;
      throw err;
    })
    .finally(() => {
      updateDownload = null;
    });
  return updateDownload;
}

async function checkDesktopUpdates() {
  if (!app.isPackaged || !autoUpdater) {
    return publishUpdate({ status: 'dev-mode', error: null });
  }
  publishUpdate({ status: 'checking', error: null });
  try {
    const result = await autoUpdater.checkForUpdates();
    const info = result?.updateInfo;
    if (result?.isUpdateAvailable && info?.version) {
      latestUpdateInfo = info;
      if (!['downloading', 'downloaded'].includes(updateState.status)) {
        publishUpdate({
          status: 'available',
          version: info.version,
          percent: 0,
          error: null,
        });
      }
      if (updateState.status !== 'downloaded') {
        startUpdateDownload().catch(() => {});
      }
    } else if (updateState.status !== 'downloaded') {
      latestUpdateInfo = null;
      publishUpdate({ status: 'current', version: null, percent: 0, error: null });
    }
    return updateSnapshot();
  } catch (err) {
    return publishUpdate({
      status: 'error',
      error: err?.message || String(err),
    });
  }
}

function installDownloadedUpdate() {
  if (!autoUpdater) return;
  isQuitting = true;
  killBackendProcess();
  setImmediate(() => {
    try {
      autoUpdater.quitAndInstall(false, true);
    } catch (err) {
      console.warn('[AutoUpdater] Could not install update:', err.message);
    }
  });
}

function getLogsDir() {
  const userData = app.getPath('userData');
  const logsDir = path.join(userData, 'logs');
  const fs = require('fs');
  if (!fs.existsSync(logsDir)) {
    try {
      fs.mkdirSync(logsDir, { recursive: true });
    } catch {}
  }
  return logsDir;
}

let logStream = null;
const recentLogs = [];
const MAX_RECENT_LOGS = 30;

function appendBackendLog(chunk) {
  const text = chunk.toString();
  for (const line of text.split('\n')) {
    if (line.trim()) {
      recentLogs.push(line.trim());
      if (recentLogs.length > MAX_RECENT_LOGS) {
        recentLogs.shift();
      }
    }
  }
  try {
    if (!logStream) {
      const fs = require('fs');
      const logFile = path.join(getLogsDir(), 'backend.log');
      logStream = fs.createWriteStream(logFile, { flags: 'a' });
    }
    logStream.write(chunk);
  } catch {}
}

// Enforce single-instance lock
const gotTheLock = app.requestSingleInstanceLock();
if (!gotTheLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      if (!mainWindow.isVisible()) mainWindow.show();
      mainWindow.focus();
    } else if (splashWindow) {
      splashWindow.focus();
    }
  });
}

function isPortInUse(port) {
  return new Promise((resolve) => {
    const net = require('net');
    const server = net.createServer();
    server.once('error', (err) => {
      if (err.code === 'EADDRINUSE') {
        resolve(true);
      } else {
        resolve(false);
      }
    });
    server.once('listening', () => {
      server.close();
      resolve(false);
    });
    server.listen(port, '127.0.0.1');
  });
}

function probeApiPing(port = activePort) {
  return new Promise((resolve) => {
    const req = http.get(
      {
        host: '127.0.0.1',
        port: port,
        path: '/api/ping',
        timeout: 1000,
      },
      (res) => {
        let rawData = '';
        res.on('data', (chunk) => { rawData += chunk; });
        res.on('end', () => {
          try {
            const parsed = JSON.parse(rawData);
            if (parsed.status === 'ok') {
              resolve(true);
            } else {
              resolve(false);
            }
          } catch {
            resolve(false);
          }
        });
      }
    );
    req.on('error', () => resolve(false));
    req.on('timeout', () => {
      req.destroy();
      resolve(false);
    });
  });
}

async function findAvailablePort(startPort = 8000) {
  let port = startPort;
  while (port < startPort + 50) {
    const inUse = await isPortInUse(port);
    if (!inUse) return port;
    port++;
  }
  return startPort;
}

function getBackendCwd() {
  if (app.isPackaged) {
    const userData = app.getPath('userData');
    const fs = require('fs');
    if (!fs.existsSync(userData)) {
      try {
        fs.mkdirSync(userData, { recursive: true });
      } catch {}
    }
    return userData;
  }
  return path.join(__dirname, '..');
}

function resolveBackendExecutable() {
  if (app.isPackaged) {
    const binaryName = process.platform === 'win32' ? 'amethyst-backend.exe' : 'amethyst-backend';
    return path.join(process.resourcesPath, 'bin', binaryName);
  }
  const pythonBin = process.platform === 'win32'
    ? path.join(__dirname, '..', '.venv', 'Scripts', 'python.exe')
    : path.join(__dirname, '..', '.venv', 'bin', 'python');
  return pythonBin;
}

function spawnBackend(port = activePort) {
  const execPath = resolveBackendExecutable();
  console.log('[Amethyst Supervisor] Spawning backend using:', execPath, 'on port', port);

  // Ensure executable permissions on Linux / macOS for packaged binary
  if (app.isPackaged && process.platform !== 'win32') {
    try {
      const fs = require('fs');
      fs.chmodSync(execPath, 0o755);
    } catch (e) {
      console.warn('[Amethyst Supervisor] Could not chmod backend binary:', e);
    }
  }

  let args = [];
  if (!app.isPackaged) {
    args = ['-m', 'backend.cli', 'serve', '--port', port.toString(), '--host', '0.0.0.0'];
  } else {
    args = ['serve', '--port', port.toString(), '--host', '0.0.0.0'];
  }

  const venvBin = process.platform === 'win32'
    ? path.join(__dirname, '..', '.venv', 'Scripts')
    : path.join(__dirname, '..', '.venv', 'bin');
  const envPath = !app.isPackaged
    ? `${venvBin}${path.delimiter}${process.env.PATH || ''}`
    : process.env.PATH;

  try {
    backendProcess = spawn(execPath, args, {
      cwd: getBackendCwd(),
      stdio: ['ignore', 'pipe', 'pipe'],
      env: {
        ...process.env,
        ...nectarlinkEnvironment({
          isPackaged: app.isPackaged,
          resourcesPath: process.resourcesPath,
          projectRoot: path.join(__dirname, '..', '..'),
        }),
        PATH: envPath,
        AMETHYST_PORT: port.toString(),
        AMETHYST_HOST: '127.0.0.1',
        AMETHYST_BIND_PORT: port.toString(),
        AMETHYST_BIND_HOST: '0.0.0.0',
        AMETHYST_DESKTOP: '1',
        AMETHYST_VERSION: app.getVersion(),
      },
    });

    backendProcess.stdout?.on('data', (d) => {
      console.log(`[Amethyst Backend stdout] ${d.toString().trim()}`);
      appendBackendLog(d);
    });
    backendProcess.stderr?.on('data', (d) => {
      console.warn(`[Amethyst Backend stderr] ${d.toString().trim()}`);
      appendBackendLog(d);
    });

    backendProcess.on('exit', (code, signal) => {
      console.log(`[Amethyst Backend] Process exited with code ${code}, signal ${signal}`);
      appendBackendLog(`[Amethyst Backend] Process exited with code ${code}, signal ${signal}\n`);
      backendProcess = null;
      if (pingInterval) {
        clearInterval(pingInterval);
        pingInterval = null;
        const snippet = recentLogs.slice(-20).join('\n');
        splashWindow?.webContents.executeJavaScript(
          `window.showError && window.showError("Backend process exited unexpectedly (code ${code || signal})", ${JSON.stringify(snippet)});`
        );
      }
    });
  } catch (err) {
    console.error('[Amethyst Supervisor] Failed to spawn backend:', err);
  }
}

function getAppIconPath() {
  if (process.platform === 'win32') {
    return path.join(__dirname, 'assets', 'icon.ico');
  }
  return path.join(__dirname, 'assets', 'icon.png');
}

function killBackendProcess() {
  if (pingInterval) {
    clearInterval(pingInterval);
    pingInterval = null;
  }
  if (!backendProcess) return;

  const child = backendProcess;
  backendProcess = null;
  const pid = child.pid;
  if (!pid) return;

  console.log(`[Amethyst Supervisor] Terminating backend process (PID ${pid})...`);

  if (process.platform === 'win32') {
    try {
      const { execSync } = require('child_process');
      execSync(`taskkill /pid ${pid} /T /F`, { stdio: 'ignore' });
    } catch {}
  } else {
    try {
      const { execSync } = require('child_process');
      execSync(`pkill -P ${pid} 2>/dev/null || true`, { stdio: 'ignore' });
      execSync(`kill -9 ${pid} 2>/dev/null || true`, { stdio: 'ignore' });
    } catch {}
    try {
      child.kill('SIGKILL');
    } catch {}
  }
}

function createSplashWindow() {
  splashWindow = new BrowserWindow({
    width: 1000,
    height: 640,
    frame: false,
    transparent: true,
    resizable: false,
    show: false,
    alwaysOnTop: true,
    skipTaskbar: false,
    backgroundColor: '#00000000',
    icon: getAppIconPath(),
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      preload: path.join(__dirname, 'preload.cjs'),
    },
  });

  splashWindow.loadFile(path.join(__dirname, 'splash.html'));
  splashWindow.once('ready-to-show', () => {
    splashWindow.show();
    setSplashState('starting');
  });

  splashWindow.on('closed', () => {
    splashWindow = null;
    if (!mainWindow && !isQuitting && !restartingSplash) {
      isQuitting = true;
      killBackendProcess();
      app.quit();
    }
  });
}

/* The splash scene follows the supervisor's real progress. Only transitions are
   pushed: re-running the same phase on every 500ms ping would restart nothing,
   but it would cross the renderer boundary every half second for no reason. */
let splashPhase = null;
let restartingSplash = false;

function setSplashState(phase, detail) {
  if (!splashWindow || splashWindow.isDestroyed()) return;
  if (splashPhase === phase && !detail) return;
  splashPhase = phase;
  const payload = JSON.stringify(detail || {});
  splashWindow.webContents
    .executeJavaScript(`window.setBootPhase && window.setBootPhase(${JSON.stringify(phase)}, ${payload});`)
    .catch(() => {});
}

async function createMainWindow() {
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 960,
    minHeight: 640,
    show: false,
    frame: false,
    backgroundColor: '#101114',
    title: 'Amethyst',
    icon: getAppIconPath(),
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false,
      spellcheck: false,
    },
  });

  mainWindow.on('maximize', () => {
    mainWindow?.webContents.send('desktop:maximized-change', true);
  });
  mainWindow.on('unmaximize', () => {
    mainWindow?.webContents.send('desktop:maximized-change', false);
  });

  let targetUrl = `http://127.0.0.1:${activePort}`;
  if (IS_DEV) {
    const isViteUp = await isPortInUse(5173);
    if (isViteUp) {
      targetUrl = 'http://127.0.0.1:5173';
    } else {
      console.log(`[Amethyst Supervisor] Dev server not on 5173; using backend bundle on ${activePort}`);
    }
  }

  mainWindow.webContents.on('did-fail-load', (_e, errorCode, errorDescription, validatedURL) => {
    console.warn(`[Amethyst Supervisor] Failed to load ${validatedURL} (${errorCode}: ${errorDescription})`);
    if (validatedURL.includes('5173')) {
      console.log(`[Amethyst Supervisor] Falling back to backend server at http://127.0.0.1:${activePort}`);
      mainWindow?.loadURL(`http://127.0.0.1:${activePort}`);
    }
  });

  console.log('[Amethyst Supervisor] Loading Main Window:', targetUrl);
  mainWindow.loadURL(targetUrl);

  mainWindow.once('ready-to-show', () => {
    if (splashWindow && !splashWindow.isDestroyed()) {
      splashWindow.destroy();
      splashWindow = null;
    }
    mainWindow.show();
    mainWindow.focus();
    createSpotlightWindow().catch(() => {});
  });

  mainWindow.on('close', (e) => {
    if (trayEnabled && !isQuitting) {
      e.preventDefault();
      mainWindow.hide();
      return;
    }
    isQuitting = true;
    killBackendProcess();
    app.quit();
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
    isQuitting = true;
    killBackendProcess();
    app.quit();
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    shell.openExternal(url);
    return { action: 'deny' };
  });
}

let lastSpotlightShowTime = 0;

async function createSpotlightWindow() {
  if (spotlightWindow && !spotlightWindow.isDestroyed()) return;

  spotlightWindow = new BrowserWindow({
    width: 820,
    height: 640,
    show: false,
    frame: false,
    transparent: true,
    alwaysOnTop: true,
    skipTaskbar: true,
    resizable: false,
    movable: true,
    center: true,
    hasShadow: false,
    backgroundColor: '#00000000',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false,
      spellcheck: false,
    },
  });

  try {
    const level = process.platform === 'darwin' ? 'floating' : 'screen-saver';
    spotlightWindow.setAlwaysOnTop(true, level, 1);
    spotlightWindow.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  } catch (e) {
    console.warn('[Amethyst Supervisor] Could not set always-on-top level:', e.message);
  }

  let targetUrl = `http://127.0.0.1:${activePort}/?spotlight=1&native=1`;
  if (IS_DEV) {
    const isViteUp = await isPortInUse(5173);
    if (isViteUp) {
      targetUrl = 'http://127.0.0.1:5173/?spotlight=1&native=1';
    }
  }

  spotlightWindow.webContents.on('did-fail-load', (_e, errorCode, errorDescription, validatedURL) => {
    if (validatedURL.includes('5173')) {
      spotlightWindow?.loadURL(`http://127.0.0.1:${activePort}/?spotlight=1&native=1`);
    }
  });

  console.log('[Amethyst Supervisor] Loading Spotlight Window:', targetUrl);
  spotlightWindow.loadURL(targetUrl);

  spotlightWindow.on('blur', () => {
    if (spotlightWindow && !spotlightWindow.isDestroyed() && spotlightWindow.isVisible()) {
      // Guard against immediate blur events triggered by window managers during initial show
      if (Date.now() - lastSpotlightShowTime < 350) return;
      spotlightWindow.hide();
    }
  });

  spotlightWindow.on('close', (e) => {
    if (!isQuitting) {
      e.preventDefault();
      spotlightWindow.hide();
      return;
    }
  });

  spotlightWindow.on('closed', () => {
    spotlightWindow = null;
  });
}

function initTray() {
  const iconPath = process.platform === 'win32'
    ? path.join(__dirname, 'assets', 'icon.ico')
    : path.join(__dirname, 'assets', 'tray-icon.png');
  try {
    tray = new Tray(iconPath);
    const contextMenu = Menu.buildFromTemplate([
      {
        label: 'Command Palette',
        accelerator: 'Alt+Shift+Space',
        click: () => {
          toggleSpotlight();
        },
      },
      {
        label: 'Show Amethyst',
        click: () => {
          if (mainWindow) {
            mainWindow.show();
            mainWindow.focus();
          }
        },
      },
      {
        label: 'Check for Updates',
        click: () => {
          checkDesktopUpdates().catch(() => {});
        },
      },
      { type: 'separator' },
      {
        label: 'Quit',
        click: () => {
          isQuitting = true;
          killBackendProcess();
          app.quit();
        },
      },
    ]);
    tray.setToolTip('Amethyst Intelligence');
    tray.setContextMenu(contextMenu);
    tray.on('click', () => {
      if (mainWindow) {
        if (mainWindow.isVisible()) {
          mainWindow.focus();
        } else {
          mainWindow.show();
        }
      }
    });
  } catch (err) {
    console.warn('[Amethyst Supervisor] Tray initialization bypassed:', err.message);
  }
}

function setupAutoUpdater() {
  if (!app.isPackaged || !autoUpdater) {
    publishUpdate({ status: 'dev-mode', error: null });
    return;
  }

  autoUpdater.autoDownload = false;
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.allowPrerelease = true;

  autoUpdater.on('checking-for-update', () => {
    publishUpdate({ status: 'checking', error: null });
  });

  autoUpdater.on('update-available', (info) => {
    console.log('[AutoUpdater] Update available:', info.version);
    latestUpdateInfo = info;
    publishUpdate({
      status: 'available',
      version: info.version,
      percent: 0,
      error: null,
    });

    if (Notification.isSupported()) {
      try {
        const notif = new Notification({
          title: 'Amethyst Update Downloading',
          body: `Version ${info.version} is downloading in the background.`,
          silent: false,
        });
        notif.show();
      } catch (e) {
        console.warn('[AutoUpdater] Failed to show update-available notification:', e.message);
      }
    }

    startUpdateDownload().catch(() => {});
  });

  autoUpdater.on('download-progress', (progress) => {
    const percent = Math.max(0, Math.min(100, Math.round(progress?.percent || 0)));
    publishUpdate({ status: 'downloading', percent, error: null });
  });

  autoUpdater.on('update-downloaded', (info) => {
    console.log('[AutoUpdater] Update downloaded:', info.version);
    latestUpdateInfo = info;
    publishUpdate({
      status: 'downloaded',
      version: info.version,
      percent: 100,
      error: null,
    });

    if (Notification.isSupported()) {
      try {
        const notif = new Notification({
          title: 'Amethyst Update Ready',
          body: `Version ${info.version} is ready to install. Click to restart.`,
          silent: false,
        });
        notif.on('click', installDownloadedUpdate);
        notif.show();
      } catch (e) {
        console.warn('[AutoUpdater] Failed to show update-downloaded notification:', e.message);
      }
    }

    if (pendingAutoInstall) {
      pendingAutoInstall = false;
      setTimeout(installDownloadedUpdate, 800);
    }
  });

  autoUpdater.on('update-not-available', () => {
    publishUpdate({
      status: 'current',
      version: null,
      percent: 0,
      error: null,
    });
  });

  autoUpdater.on('error', (err) => {
    const message = err == null ? 'Unknown update error' : (err.message || String(err));
    console.warn('[AutoUpdater] Update error:', err == null ? 'unknown' : (err.stack || err).toString());
    if (updateState.status !== 'downloaded') {
      publishUpdate({ status: 'error', error: message });
    }
  });

  // Initial check after boot
  setTimeout(() => {
    checkDesktopUpdates().catch(() => {});
  }, 5000);

  // Periodic check every 2 hours
  setInterval(() => {
    checkDesktopUpdates().catch(() => {});
  }, 2 * 60 * 60 * 1000);
}

async function bootSupervisor({ keepSplash = false } = {}) {
  if (!keepSplash || !splashWindow || splashWindow.isDestroyed()) {
    restartingSplash = Boolean(keepSplash);
    createSplashWindow();
    restartingSplash = false;
  }
  splashPhase = null;
  setSplashState('starting');

  let attempts = 0;
  const maxAttempts = 60; // 30 seconds

  // 1. Check if backend is already running on port 8000, 8001, or custom env port
  const candidatePorts = [
    parseInt(process.env.AMETHYST_PORT || '8000', 10),
    8000,
    8001,
  ];
  const uniqueCandidates = [...new Set(candidatePorts)];

  let backendRunning = false;
  for (const p of uniqueCandidates) {
    if (await probeApiPing(p)) {
      activePort = p;
      backendRunning = true;
      console.log(`[Amethyst Supervisor] Connected to existing backend on port ${activePort}`);
      break;
    }
  }

  // 2. If no backend is running, pick an available port and spawn. A retry
  // must not spawn a second copy next to a process that is simply slow.
  if (!backendRunning && !backendProcess) {
    activePort = await findAvailablePort(parseInt(process.env.AMETHYST_PORT || '8000', 10));
    spawnBackend(activePort);
  }

  if (pingInterval) {
    clearInterval(pingInterval);
    pingInterval = null;
  }

  pingInterval = setInterval(async () => {
    attempts++;
    const isUp = await probeApiPing(activePort);
    if (isUp) {
      clearInterval(pingInterval);
      pingInterval = null;
      setSplashState('ready');
      createMainWindow();
      createSpotlightWindow().catch(() => {});
      listenToControlStream(activePort);
      syncSavedShortcutOnBoot(activePort);
    } else if (attempts >= maxAttempts) {
      clearInterval(pingInterval);
      pingInterval = null;
      const snippet = recentLogs.slice(-20).join('\n');
      setSplashState('offline');
      splashWindow?.webContents.executeJavaScript(
        `window.showError && window.showError("Unable to connect to Amethyst backend engine.", ${JSON.stringify(snippet)});`
      );
    } else if (attempts === 4) {
      setSplashState('connecting', { attempt: attempts });
    } else if (attempts === 12) {
      setSplashState('connecting', { attempt: attempts });
    } else if (attempts === 20) {
      setSplashState('restoring');
    }
  }, 500);
}

// IPC Handlers
ipcMain.handle('desktop:get-version', () => app.getVersion());
ipcMain.handle('desktop:get-update-state', () => updateSnapshot());
ipcMain.handle('desktop:check-updates', () => checkDesktopUpdates());
ipcMain.handle('desktop:download-update', async () => {
  if (!latestUpdateInfo && app.isPackaged) {
    await checkDesktopUpdates();
  }
  if (latestUpdateInfo && updateState.status !== 'downloaded') {
    await startUpdateDownload().catch(() => {});
  }
  return updateSnapshot();
});
ipcMain.handle('desktop:update-now', async () => {
  if (!app.isPackaged || !autoUpdater) return updateSnapshot();
  if (updateState.status === 'downloaded') {
    installDownloadedUpdate();
    return updateSnapshot();
  }
  pendingAutoInstall = true;
  await checkDesktopUpdates();
  if (!latestUpdateInfo || ['current', 'error', 'dev-mode'].includes(updateState.status)) {
    pendingAutoInstall = false;
  }
  return updateSnapshot();
});
ipcMain.handle('desktop:quit-and-install', () => {
  if (updateState.status !== 'downloaded') {
    return { ok: false, status: updateState.status };
  }
  installDownloadedUpdate();
  return { ok: true };
});
ipcMain.handle('desktop:quit', () => {
  isQuitting = true;
  killBackendProcess();
  app.quit();
});
ipcMain.handle('desktop:retry-boot', () => {
  // Keep the window the user is already looking at; the splash resets itself
  // to "Waking up" and the supervisor picks the same backend back up.
  bootSupervisor({ keepSplash: true });
});
ipcMain.handle('desktop:open-external', (_e, url) => {
  return shell.openExternal(url);
});
ipcMain.handle('desktop:set-tray-enabled', (_e, enabled) => {
  trayEnabled = Boolean(enabled);
  return { ok: true, trayEnabled };
});
ipcMain.handle('desktop:open-logs', () => {
  return shell.openPath(getLogsDir());
});
ipcMain.handle('desktop:notify', (_e, opts = {}) => {
  if (!Notification.isSupported()) return { ok: false };
  try {
    let iconImg;
    if (typeof opts.iconDataUrl === 'string' && opts.iconDataUrl.startsWith('data:image/')) {
      try {
        const parsed = nativeImage.createFromDataURL(opts.iconDataUrl);
        if (parsed && !parsed.isEmpty()) iconImg = parsed;
      } catch {}
    }
    const notif = new Notification({
      title: String(opts.title || 'Amethyst Phone').slice(0, 180),
      body: String(opts.body || '').slice(0, 500),
      subtitle: opts.subtitle ? String(opts.subtitle).slice(0, 120) : undefined,
      icon: iconImg,
      silent: Boolean(opts.silent),
    });
    notif.on('click', () => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        if (mainWindow.isMinimized()) mainWindow.restore();
        mainWindow.show();
        mainWindow.focus();
        if (opts.viewId) {
          mainWindow.webContents.send('desktop:navigate', { viewId: String(opts.viewId) });
        }
      }
    });
    notif.show();
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err?.message || 'Notification failed' };
  }
});
ipcMain.handle('desktop:window-minimize', () => {
  mainWindow?.minimize();
});
ipcMain.handle('desktop:window-maximize', () => {
  if (!mainWindow) return;
  if (mainWindow.isMaximized()) {
    mainWindow.unmaximize();
  } else {
    mainWindow.maximize();
  }
});
ipcMain.handle('desktop:window-is-maximized', () => {
  return mainWindow ? mainWindow.isMaximized() : false;
});
ipcMain.handle('desktop:window-close', () => {
  if (trayEnabled && !isQuitting) {
    mainWindow?.hide();
  } else {
    mainWindow?.close();
  }
});

ipcMain.handle('desktop:hide-spotlight', () => {
  if (spotlightWindow && !spotlightWindow.isDestroyed() && spotlightWindow.isVisible()) {
    spotlightWindow.hide();
  }
});
ipcMain.handle('desktop:toggle-spotlight', () => {
  toggleSpotlight();
});
ipcMain.handle('desktop:open-main', (_e, viewId, prompt) => {
  if (spotlightWindow && !spotlightWindow.isDestroyed() && spotlightWindow.isVisible()) {
    spotlightWindow.hide();
  }
  if (mainWindow && !mainWindow.isDestroyed()) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    if (!mainWindow.isVisible()) mainWindow.show();
    mainWindow.focus();
    mainWindow.webContents.send('desktop:navigate', { viewId, prompt });
  }
});
let controlStreamReq = null;

function listenToControlStream(port = activePort) {
  if (controlStreamReq) {
    try {
      controlStreamReq.destroy();
    } catch {}
    controlStreamReq = null;
  }

  const req = http.get(
    {
      host: '127.0.0.1',
      port: port,
      path: '/api/control/stream',
      headers: { Accept: 'text/event-stream' },
    },
    (res) => {
      let buffer = '';
      res.on('data', (chunk) => {
        buffer += chunk.toString();
        const blocks = buffer.split('\n\n');
        buffer = blocks.pop() || '';
        for (const block of blocks) {
          for (const line of block.split('\n')) {
            if (line.startsWith('data: ')) {
              try {
                const payload = JSON.parse(line.slice(6));
                if (payload.type === 'palette') {
                  toggleSpotlight();
                } else if (payload.type === 'show') {
                  if (mainWindow && !mainWindow.isDestroyed()) {
                    if (mainWindow.isMinimized()) mainWindow.restore();
                    if (!mainWindow.isVisible()) mainWindow.show();
                    mainWindow.focus();
                  }
                }
              } catch {}
            }
          }
        }
      });
      res.on('end', () => {
        controlStreamReq = null;
        if (!isQuitting) {
          setTimeout(() => listenToControlStream(port), 2000);
        }
      });
    }
  );

  req.on('error', () => {
    controlStreamReq = null;
    if (!isQuitting) {
      setTimeout(() => listenToControlStream(port), 3000);
    }
  });

  controlStreamReq = req;
}

function getShortcutConfigPath() {
  const fs = require('fs');
  const userData = app.getPath('userData');
  if (!fs.existsSync(userData)) {
    try {
      fs.mkdirSync(userData, { recursive: true });
    } catch {}
  }
  return path.join(userData, 'shortcut.json');
}

function loadSavedShortcut() {
  const fs = require('fs');
  const file = getShortcutConfigPath();
  if (fs.existsSync(file)) {
    try {
      const data = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (data && typeof data.shortcut === 'string' && data.shortcut.trim()) {
        return data.shortcut.trim();
      }
    } catch {}
  }
  return null;
}

function saveRegisteredShortcut(chord) {
  const fs = require('fs');
  try {
    fs.writeFileSync(getShortcutConfigPath(), JSON.stringify({ shortcut: chord }, null, 2), 'utf8');
  } catch (err) {
    console.warn('[Amethyst Supervisor] Could not save shortcut to disk:', err.message);
  }
}

function normalizeElectronChord(raw) {
  if (!raw) return 'Alt+Shift+Space';
  let s = raw.trim();
  // Strip < > if present
  s = s.replace(/<ctrl>/gi, 'Ctrl+')
    .replace(/<control>/gi, 'Ctrl+')
    .replace(/<alt>/gi, 'Alt+')
    .replace(/<shift>/gi, 'Shift+')
    .replace(/<super>/gi, 'Super+')
    .replace(/<meta>/gi, 'Super+')
    .replace(/<cmd>/gi, 'Command+')
    .replace(/<space>/gi, 'Space');
  // Clean double pluses
  s = s.replace(/\++/g, '+');
  if (s.endsWith('+')) s = s.slice(0, -1);
  return s;
}

function syncGnomeShortcut(chord) {
  if (process.platform !== 'linux') return;
  const postData = JSON.stringify({ hotkey: chord });
  const req = http.request(
    {
      host: '127.0.0.1',
      port: activePort,
      path: '/api/desktop/shortcut',
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(postData),
      },
      timeout: 3000,
    },
    (res) => {
      res.resume();
    }
  );
  req.on('error', (err) => {
    console.debug('[Amethyst Supervisor] Could not sync shortcut to backend:', err.message);
  });
  req.write(postData);
  req.end();
}

function syncSavedShortcutOnBoot(port = activePort) {
  const saved = loadSavedShortcut();
  if (saved) {
    registerGlobalShortcut(saved, false);
    syncGnomeShortcut(saved);
    return;
  }

  // Probe backend settings
  const req = http.get(
    {
      host: '127.0.0.1',
      port: port,
      path: '/api/desktop/shortcut',
      timeout: 2000,
    },
    (res) => {
      let raw = '';
      res.on('data', (c) => { raw += c; });
      res.on('end', () => {
        try {
          const parsed = JSON.parse(raw);
          if (parsed.ok && parsed.hotkey) {
            registerGlobalShortcut(parsed.hotkey, true);
          }
        } catch {}
      });
    }
  );
  req.on('error', () => {});
}

ipcMain.handle('desktop:get-shortcut', () => {
  return currentRegisteredShortcut || loadSavedShortcut() || 'Alt+Shift+Space';
});

ipcMain.handle('desktop:set-shortcut', async (_e, chord) => {
  const res = registerGlobalShortcut(chord, true);
  if (res.ok) {
    syncGnomeShortcut(res.shortcut);
  }
  return res;
});

ipcMain.handle('desktop:check-shortcut-conflict', async (_e, chord) => {
  if (!chord) return { conflict: true, reason: 'Empty shortcut' };
  const normalized = normalizeElectronChord(chord);

  // Check critical system edit keys
  const forbidden = ['Ctrl+C', 'Ctrl+V', 'Ctrl+X', 'Ctrl+Z', 'Ctrl+A', 'Alt+F4', 'Alt+Tab'];
  if (forbidden.includes(normalized)) {
    return { conflict: true, reason: `Shortcut '${normalized}' conflicts with standard system edit actions.` };
  }

  // Check if electron already registered it on another handler
  try {
    const isRegistered = globalShortcut.isRegistered(normalized);
    if (isRegistered && normalized !== currentRegisteredShortcut) {
      return { conflict: true, reason: `Shortcut '${normalized}' is already in use.` };
    }
  } catch (err) {
    return { conflict: true, reason: err.message };
  }

  // On Linux, query backend conflict checker for GNOME & IBus
  if (process.platform === 'linux') {
    try {
      const conflictRes = await new Promise((resolve) => {
        const postData = JSON.stringify({ hotkey: chord });
        const req = http.request(
          {
            host: '127.0.0.1',
            port: activePort,
            path: '/api/desktop/shortcut/check',
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'Content-Length': Buffer.byteLength(postData),
            },
            timeout: 2500,
          },
          (res) => {
            let body = '';
            res.on('data', (c) => { body += c; });
            res.on('end', () => {
              try {
                resolve(JSON.parse(body));
              } catch {
                resolve({ conflict: false });
              }
            });
          }
        );
        req.on('error', () => resolve({ conflict: false }));
        req.write(postData);
        req.end();
      });
      if (conflictRes && conflictRes.conflict) {
        return conflictRes;
      }
    } catch {}
  }

  return { conflict: false };
});

function toggleSpotlight() {
  if (!spotlightWindow || spotlightWindow.isDestroyed()) {
    createSpotlightWindow().then(() => {
      if (spotlightWindow && !spotlightWindow.isDestroyed()) {
        spotlightWindow.center();
        try {
          const level = process.platform === 'darwin' ? 'floating' : 'screen-saver';
          spotlightWindow.setAlwaysOnTop(true, level, 1);
          spotlightWindow.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
        } catch {}
        lastSpotlightShowTime = Date.now();
        spotlightWindow.show();
        spotlightWindow.focus();
        if (typeof spotlightWindow.moveTop === 'function') {
          spotlightWindow.moveTop();
        }
        spotlightWindow.webContents.send('palette:toggle', true);
      }
    });
    return;
  }

  if (spotlightWindow.isVisible()) {
    spotlightWindow.hide();
  } else {
    spotlightWindow.center();
    try {
      const level = process.platform === 'darwin' ? 'floating' : 'screen-saver';
      spotlightWindow.setAlwaysOnTop(true, level, 1);
      spotlightWindow.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
    } catch {}
    lastSpotlightShowTime = Date.now();
    spotlightWindow.show();
    spotlightWindow.focus();
    if (typeof spotlightWindow.moveTop === 'function') {
      spotlightWindow.moveTop();
    }
    spotlightWindow.webContents.send('palette:toggle', true);
  }
}

function registerGlobalShortcut(preferred, persist = true) {
  if (currentRegisteredShortcut) {
    try {
      globalShortcut.unregister(currentRegisteredShortcut);
    } catch {}
    currentRegisteredShortcut = null;
  }

  const normalized = normalizeElectronChord(preferred);

  try {
    const success = globalShortcut.register(normalized, toggleSpotlight);
    if (success) {
      currentRegisteredShortcut = normalized;
      if (persist) {
        saveRegisteredShortcut(normalized);
      }
      console.log(`[Amethyst Supervisor] Registered global shortcut: ${normalized}`);
      return { ok: true, shortcut: normalized };
    }
  } catch (e) {
    console.warn(`[Amethyst Supervisor] Could not register ${normalized}:`, e.message);
  }

  // If registering failed and preferred was not default, try Alt+Shift+Space as fallback
  if (normalized !== 'Alt+Shift+Space') {
    try {
      if (globalShortcut.register('Alt+Shift+Space', toggleSpotlight)) {
        currentRegisteredShortcut = 'Alt+Shift+Space';
        return {
          ok: false,
          error: `Could not register '${normalized}'. System may require a different modifier combination.`,
          fallback: 'Alt+Shift+Space',
        };
      }
    } catch {}
  }

  return { ok: false, error: `Could not register shortcut '${normalized}' with operating system` };
}

app.whenReady().then(() => {
  if (process.platform === 'darwin' && app.dock) {
    try {
      app.dock.setIcon(path.join(__dirname, 'assets', 'icon.png'));
    } catch (e) {
      console.warn('[Amethyst Supervisor] Could not set dock icon:', e);
    }
  }
  initTray();
  setupAutoUpdater();

  const saved = loadSavedShortcut();
  registerGlobalShortcut(saved || 'Alt+Shift+Space', false);

  bootSupervisor();
});

app.on('window-all-closed', () => {
  isQuitting = true;
  killBackendProcess();
  app.quit();
});

app.on('activate', () => {
  if (mainWindow) {
    mainWindow.show();
  } else if (!splashWindow) {
    bootSupervisor();
  }
});

app.on('before-quit', () => {
  isQuitting = true;
  killBackendProcess();
});

app.on('will-quit', () => {
  isQuitting = true;
  try {
    globalShortcut.unregisterAll();
  } catch {}
  killBackendProcess();
});

process.on('exit', () => {
  killBackendProcess();
});

process.on('SIGINT', () => {
  killBackendProcess();
  process.exit(0);
});

process.on('SIGTERM', () => {
  killBackendProcess();
  process.exit(0);
});
