/* global process, __dirname, URL, setTimeout, clearTimeout, setInterval, clearInterval, fetch, console, Buffer */
const { app, BrowserWindow, Tray, Menu, nativeImage, ipcMain, screen, shell, dialog, safeStorage } = require("electron");
const path = require("node:path");
const fs = require("node:fs");
const crypto = require("node:crypto");
const { spawn } = require("node:child_process");

const APP_URL = process.env.NYX_URL || "https://nyx-shadowmere-c1543138.base44.app/";
let mainWindow, companionWindow, voiceSettingsWindow, tray, isQuitting = false, wanderTimer, moveTimer, currentMove = null, updateCheckRunning = false, pendingInstallerPath = null;
const LATEST_RELEASE_URL = "https://api.github.com/repos/slfrench2/Nyx-Shadowmere-Desktop/releases/latest";
const CURRENT_VERSION = require("./package.json").version;
const settingsPath = path.join(app.getPath("userData"), "nyx-settings.json");
const defaults = { minimizeToTray: true, showCompanionOnLaunch: true, wandering: true, voiceEnabled: false, voiceSettings: { voiceName: "", rate: 0.92, pitch: 1.22, volume: 0.82 }, launchAtLogin: false };
function readSettings() { try { return { ...defaults, ...JSON.parse(fs.readFileSync(settingsPath, "utf8")) }; } catch { return { ...defaults }; } }
function writeSettings(patch) { const next = { ...readSettings(), ...patch }; fs.mkdirSync(path.dirname(settingsPath), { recursive: true }); fs.writeFileSync(settingsPath, JSON.stringify(next, null, 2)); return next; }
function normalizeVoiceSettings(value = {}) { return { voiceName: typeof value.voiceName === "string" ? value.voiceName.slice(0, 160) : "", engine: value.engine === "elevenlabs" ? "elevenlabs" : "system", elevenVoiceId: typeof value.elevenVoiceId === "string" ? value.elevenVoiceId.slice(0, 100) : "", rate: Math.min(1.35, Math.max(0.65, Number(value.rate) || 0.92)), pitch: Math.min(1.6, Math.max(0.7, Number(value.pitch) || 1.22)), volume: Math.min(1, Math.max(0.1, Number(value.volume) || 0.82)) }; }
const elevenKeyPath = path.join(app.getPath("userData"), "elevenlabs-key.bin");
function readElevenKey() {
  try {
    if (!safeStorage.isEncryptionAvailable()) return "";
    return safeStorage.decryptString(fs.readFileSync(elevenKeyPath));
  } catch { return ""; }
}
function saveElevenKey(key) {
  if (!safeStorage.isEncryptionAvailable()) throw new Error("Windows secure credential storage is unavailable. Your key was not saved.");
  const clean = String(key || "").trim();
  if (clean.length < 20 || clean.length > 256) throw new Error("The API key length looks invalid. Please copy the full key.");
  fs.writeFileSync(elevenKeyPath, safeStorage.encryptString(clean), { mode: 0o600 });
  return true;
}
async function elevenRequest(pathname, options = {}) {
  const key = readElevenKey();
  if (!key) throw new Error("Add your ElevenLabs API key in Nyx voice settings first.");
  const response = await fetch("https://api.elevenlabs.io" + pathname, {
    ...options, headers: { "xi-api-key": key, ...(options.headers || {}) }
  });
  if (!response.ok) {
    let detail = "";
    try { const body = await response.json(); detail = body.detail?.message || body.detail || body.message || ""; } catch {}
    if (response.status === 401) throw new Error("ElevenLabs rejected the API key. Check the key and its permissions.");
    if (response.status === 402) throw new Error("ElevenLabs reports that your available credits are exhausted.");
    if (response.status === 403) throw new Error("This API key or plan doesn't have access to that feature.");
    if (response.status === 429) throw new Error("ElevenLabs is busy or the account has reached its request limit. Try again shortly.");
    throw new Error(detail || `ElevenLabs request failed (HTTP ${response.status}).`);
  }
  return response;
}
function appUrl(route = "/") { const base = process.env.NYX_URL || readSettings().url || APP_URL; const parsed = new URL(base); if (parsed.protocol !== "https:" && parsed.hostname !== "localhost") throw new Error("Nyx must load from a trusted HTTPS address."); return new URL(route, parsed).toString(); }
function secureWindow(win, trustedOrigin) {
  win.webContents.setWindowOpenHandler(({ url }) => { try { if (new URL(url).origin !== trustedOrigin) shell.openExternal(url); } catch { /* Ignore malformed external targets. */ } return { action: "deny" }; });
  win.webContents.on("will-navigate", (event, target) => { let origin; try { origin = new URL(target).origin; } catch { event.preventDefault(); return; } if (origin !== trustedOrigin) { event.preventDefault(); shell.openExternal(target); } });
}
function showMain() { if (!mainWindow || mainWindow.isDestroyed()) makeWindow(); else { mainWindow.show(); mainWindow.focus(); } }
function makeWindow() {
  mainWindow = new BrowserWindow({ width: 1440, height: 940, minWidth: 900, minHeight: 650, backgroundColor: "#0d0b13", title: "Nyx · Shadowmere", autoHideMenuBar: true, show: false, webPreferences: { preload: path.join(__dirname, "preload.cjs"), contextIsolation: true, nodeIntegration: false, sandbox: true } });
  const target = appUrl("/"); secureWindow(mainWindow, new URL(target).origin); mainWindow.loadURL(target); mainWindow.once("ready-to-show", () => mainWindow.show());
  mainWindow.on("close", e => { if (!isQuitting && readSettings().minimizeToTray) { e.preventDefault(); mainWindow.hide(); } });
}
function displays() { return screen.getAllDisplays().map(d => d.workArea).filter(a => a && [a.x,a.y,a.width,a.height].every(Number.isFinite) && a.width > 260 && a.height > 250); }
function safeCompanionPosition(x, y, area = screen.getPrimaryDisplay().workArea) {
  const fallbackX = Number.isFinite(area?.x) ? area.x + 12 : 12;
  const fallbackY = Number.isFinite(area?.y) ? area.y + 12 : 12;
  const px = Number.isFinite(x) ? Math.round(x) : fallbackX;
  const py = Number.isFinite(y) ? Math.round(y) : fallbackY;
  if (!companionWindow || companionWindow.isDestroyed()) return false;
  try { companionWindow.setPosition(px, py); return true; }
  catch (error) { console.error("Nyx companion movement:", error); stopWandering(); return false; }
}
function stopWandering() { clearTimeout(wanderTimer); clearInterval(moveTimer); wanderTimer = moveTimer = null; currentMove = null; companionWindow?.webContents.send("nyx:flight-state", false); }
function scheduleWander(delay = 7000 + Math.random() * 9000) {
  clearTimeout(wanderTimer); if (!readSettings().wandering || !companionWindow || companionWindow.isDestroyed()) return;
  wanderTimer = setTimeout(beginWander, delay);
}
function beginWander() {
  if (!companionWindow || companionWindow.isDestroyed() || !readSettings().wandering) return scheduleWander();
  const areas = displays(); if (!areas.length) return scheduleWander();
  const area = areas[Math.floor(Math.random() * areas.length)]; const [rawX, rawY] = companionWindow.getPosition();
  const sx = Number.isFinite(rawX) ? rawX : area.x + 12, sy = Number.isFinite(rawY) ? rawY : area.y + 12;
  const maxX = Math.max(area.x + 12, area.x + area.width - 350), maxY = Math.max(area.y + 12, area.y + area.height - 400);
  const tx = Math.round(area.x + 12 + Math.random() * Math.max(0, maxX - area.x - 12));
  const ty = Math.round(area.y + 12 + Math.random() * Math.max(0, maxY - area.y - 12));
  const duration = Math.max(2200, Math.hypot(tx - sx, ty - sy) / 95 * 1000); const start = Date.now();
  currentMove = { sx, sy, tx, ty, start, duration }; companionWindow.webContents.send("nyx:flight-state", true);
  clearInterval(moveTimer); moveTimer = setInterval(() => {
    if (!companionWindow || companionWindow.isDestroyed() || !currentMove) return stopWandering();
    const p = Math.min(1, (Date.now() - start) / duration); const ease = p < .5 ? 2*p*p : 1 - Math.pow(-2*p+2,2)/2;
    if (!safeCompanionPosition(sx + (tx-sx)*ease, sy + (ty-sy)*ease, area)) return;
    if (p >= 1) { clearInterval(moveTimer); moveTimer = null; currentMove = null; companionWindow.webContents.send("nyx:flight-state", false); scheduleWander(9000 + Math.random()*17000); }
  }, 40);
}
function openVoiceSettings() { if (voiceSettingsWindow && !voiceSettingsWindow.isDestroyed()) { voiceSettingsWindow.show(); voiceSettingsWindow.focus(); return; } voiceSettingsWindow = new BrowserWindow({ width: 520, height: 720, minWidth: 460, minHeight: 620, backgroundColor: '#100d18', title: 'Nyx Voice Studio', autoHideMenuBar: true, show: false, webPreferences: { preload: path.join(__dirname, 'preload.cjs'), contextIsolation: true, nodeIntegration: false, sandbox: true } }); voiceSettingsWindow.loadFile(path.join(__dirname, 'voice-settings.html')); voiceSettingsWindow.once('ready-to-show', () => voiceSettingsWindow && voiceSettingsWindow.show()); voiceSettingsWindow.on('closed', () => { voiceSettingsWindow = null; }); }
function makeCompanion() {
  if (companionWindow && !companionWindow.isDestroyed()) { companionWindow.show(); companionWindow.webContents.send("nyx:say", "I'm right here!"); return; }
  const area = screen.getPrimaryDisplay().workArea;
  companionWindow = new BrowserWindow({ width: 340, height: 390, x: area.x + area.width - 360, y: area.y + 26, frame: false, transparent: true, backgroundColor: "#00000000", hasShadow: false, alwaysOnTop: true, resizable: false, movable: true, skipTaskbar: true, show: false, webPreferences: { preload: path.join(__dirname, "preload.cjs"), contextIsolation: true, nodeIntegration: false, sandbox: true } });
  companionWindow.setAlwaysOnTop(true, "floating"); companionWindow.loadFile(path.join(__dirname, "companion.html")); companionWindow.once("ready-to-show", () => { companionWindow.showInactive(); scheduleWander(11000); });
  companionWindow.on("closed", () => { stopWandering(); companionWindow = null; });
}
function toggleWandering(enabled) { writeSettings({ wandering: enabled }); if (enabled && companionWindow) scheduleWander(1500); else stopWandering(); }
function compareVersions(a, b) {
  const pa = String(a).split(".").map(Number), pb = String(b).split(".").map(Number);
  for (let i = 0; i < 3; i++) { const d = (pa[i] || 0) - (pb[i] || 0); if (d) return Math.sign(d); }
  return 0;
}
function allowedDownloadUrl(value) {
  const u = new URL(value);
  return u.protocol === "https:" && ["github.com", "objects.githubusercontent.com", "release-assets.githubusercontent.com"].includes(u.hostname);
}
async function checkForUpdates({ silent = false } = {}) {
  if (updateCheckRunning) return;
  updateCheckRunning = true;
  try {
    const response = await fetch(LATEST_RELEASE_URL, { headers: { "Accept": "application/vnd.github+json", "cache-control": "no-cache" } });
    if (response.status === 404) {
      if (!silent) dialog.showMessageBox({ type: "info", title: "Nyx is up to date", message: "No desktop release has been published yet." });
      return;
    }
    if (!response.ok) throw new Error(`Update check failed (HTTP ${response.status}).`);
    const release = await response.json();
    const version = String(release.tag_name || "").replace(/^v/, "");
    if (!/^\d+\.\d+\.\d+$/.test(version) || release.draft || release.prerelease) throw new Error("The latest GitHub release has an invalid version or is not stable.");
    if (compareVersions(version, CURRENT_VERSION) <= 0) {
      if (!silent) dialog.showMessageBox({ type: "info", title: "Nyx is up to date", message: `You're running Nyx ${CURRENT_VERSION}. No update is available.` });
      return;
    }
    const installerName = `Nyx-Shadowmere-Setup-${version}.exe`;
    const installerAsset = (release.assets || []).find(a => a.name === installerName);
    const checksumAsset = (release.assets || []).find(a => a.name === installerName + ".sha256");
    if (!installerAsset || !checksumAsset) throw new Error("The release is missing its installer or SHA-256 checksum.");
    const answer = await dialog.showMessageBox({
      type: "info", title: "A new Nyx is waiting!",
      message: `Nyx ${version} is available.`,
      detail: release.body || "A new version of Shadowmere is ready to install.",
      buttons: ["Download and install", "Later"], defaultId: 0, cancelId: 1
    });
    if (answer.response !== 0) return;
    await downloadAndInstallUpdate({ version, installerAsset, checksumAsset });
  } catch (error) {
    console.error("Nyx update check:", error);
    if (!silent) dialog.showMessageBox({ type: "error", title: "Couldn't check for updates", message: "Nyx couldn't complete its GitHub Releases check.", detail: `${error.message || error}\n\nCheck that Windows Firewall or antivirus allows Nyx to access api.github.com and GitHub release downloads. You can also download updates manually from the Nyx GitHub Releases page.` });
  } finally { updateCheckRunning = false; }
}
async function downloadAndInstallUpdate(release) {
  const { version, installerAsset, checksumAsset } = release;
  if (!/^\d+\.\d+\.\d+$/.test(version) || !installerAsset || !checksumAsset || installerAsset.size > 250 * 1024 * 1024) {
    throw new Error("The GitHub release assets are incomplete or invalid.");
  }
  for (const asset of [installerAsset, checksumAsset]) if (!allowedDownloadUrl(asset.browser_download_url)) throw new Error("The release contains an untrusted download address.");
  const checksumResponse = await fetch(checksumAsset.browser_download_url);
  if (!allowedDownloadUrl(checksumResponse.url) || !checksumResponse.ok) throw new Error("Couldn't download the release checksum.");
  const checksumText = await checksumResponse.text();
  const expected = checksumText.trim().match(/^([a-f0-9]{64})\b/i)?.[1];
  if (!expected) throw new Error("The release checksum file is malformed.");
  const installerResponse = await fetch(installerAsset.browser_download_url);
  if (!allowedDownloadUrl(installerResponse.url) || !installerResponse.ok) throw new Error(`Installer download failed (HTTP ${installerResponse.status}).`);
  const installer = Buffer.from(await installerResponse.arrayBuffer());
  if (installer.length !== installerAsset.size) throw new Error("The installer download failed its size check.");
  const digest = crypto.createHash("sha256").update(installer).digest("hex");
  if (digest.toLowerCase() !== expected.toLowerCase()) throw new Error("The installer checksum didn't match. The download was discarded.");
  const updateDir = path.join(app.getPath("temp"), "nyx-shadowmere-update");
  fs.mkdirSync(updateDir, { recursive: true });
  const installerPath = path.join(updateDir, installerAsset.name);
  fs.writeFileSync(installerPath, installer);
  const result = await dialog.showMessageBox({
    type: "info", title: "Nyx is ready to update",
    message: `Nyx ${version} has been downloaded and verified.`,
    detail: "Nyx will close and the installer will open. Your saved settings and game progress are kept.",
    buttons: ["Install and restart", "Install later"], defaultId: 0, cancelId: 1
  });
  if (result.response !== 0) { shell.showItemInFolder(installerPath); return; }
  pendingInstallerPath = installerPath;
  isQuitting = true;
  app.quit();
}
function makeTray() {
  let icon = nativeImage.createFromPath(path.join(__dirname, "nyx-icon.png")); if (icon.isEmpty()) icon = nativeImage.createEmpty(); tray = new Tray(icon.resize({ width: 16, height: 16 })); tray.setToolTip("Nyx · Shadowmere");
  const s = readSettings(); tray.setContextMenu(Menu.buildFromTemplate([
    { label: "Open Shadowmere", click: showMain }, { label: "Show Nyx on desktop", click: makeCompanion },
    { label: "Check for Nyx updates…", click: () => checkForUpdates({ silent: false }) },
    { label: "Wander around desktop", type: "checkbox", checked: s.wandering, click: item => toggleWandering(item.checked) },
    { label: "Nyx can speak", type: "checkbox", checked: s.voiceEnabled, click: item => { writeSettings({ voiceEnabled: item.checked }); companionWindow?.webContents.send("nyx:voice-setting", item.checked); if (item.checked) companionWindow?.webContents.send("nyx:say", "My voice is awake!"); } },
    { label: "Show Nyx when Windows starts", type: "checkbox", checked: s.launchAtLogin, click: item => { writeSettings({ launchAtLogin: item.checked }); app.setLoginItemSettings({ openAtLogin: item.checked }); } },
    { label: "Minimize main window to tray", type: "checkbox", checked: s.minimizeToTray, click: item => writeSettings({ minimizeToTray: item.checked }) },
    { type: "separator" }, { label: "Quit Nyx", click: () => { isQuitting = true; app.quit(); } }
  ])); tray.on("double-click", showMain);
}
app.whenReady().then(() => { app.setAppUserModelId("com.shadowmere.nyx"); const s = readSettings(); app.setLoginItemSettings({ openAtLogin: !!s.launchAtLogin }); makeWindow(); makeTray(); if (s.showCompanionOnLaunch) makeCompanion(); app.on("activate", showMain); setTimeout(() => checkForUpdates({ silent: true }), 15000); });
ipcMain.handle("nyx:show-companion", () => { makeCompanion(); return true; });
ipcMain.handle("nyx:open-main", () => { showMain(); return true; });
ipcMain.handle("nyx:open-voice-settings", () => { openVoiceSettings(); return true; });
ipcMain.handle("nyx:hide-companion", () => { companionWindow?.hide(); return true; });
ipcMain.handle("nyx:get-settings", () => readSettings());
ipcMain.handle("nyx:set-voice", (_e, enabled) => { const value = !!enabled; writeSettings({ voiceEnabled: value }); for (const win of [companionWindow, voiceSettingsWindow]) if (win && !win.isDestroyed()) win.webContents.send("nyx:voice-setting", value); return true; });
ipcMain.handle("nyx:set-voice-settings", (_e, settings) => { const voiceSettings = normalizeVoiceSettings(settings); writeSettings({ voiceSettings }); for (const win of [companionWindow, voiceSettingsWindow]) if (win && !win.isDestroyed()) win.webContents.send("nyx:voice-settings", voiceSettings); return voiceSettings; });
function requireLocalVoiceWindow(event) { const url = event.senderFrame?.url || ""; let parsed; try { parsed = new URL(url); } catch { throw new Error("Voice controls are only available in the Nyx desktop app."); } if (parsed.protocol !== "file:" || !["companion.html", "voice-settings.html"].includes(path.basename(parsed.pathname))) throw new Error("Voice controls are only available in the Nyx desktop app."); }
ipcMain.handle("nyx:elevenlabs-status", (event) => { requireLocalVoiceWindow(event); return { configured: !!readElevenKey(), secureStorage: safeStorage.isEncryptionAvailable() }; });
ipcMain.handle("nyx:elevenlabs-save-key", async (event, key) => {\n  requireLocalVoiceWindow(event);
  saveElevenKey(key);
  await elevenRequest("/v1/voices");
  return { configured: true };
});
ipcMain.handle("nyx:elevenlabs-list-voices", async (event) => {\n  requireLocalVoiceWindow(event);
  const response = await elevenRequest("/v1/voices");
  const data = await response.json();
  return (data.voices || []).map(v => ({ voice_id: v.voice_id, name: v.name, category: v.category || "", labels: v.labels || {} }));
});
ipcMain.handle("nyx:elevenlabs-speak", async (event, { text, voiceId }) => {\n  requireLocalVoiceWindow(event);
  const cleanText = String(text || "").trim().slice(0, 1200);
  const id = String(voiceId || "").trim();
  if (!cleanText || !id || !/^[A-Za-z0-9_-]{5,80}$/.test(id)) throw new Error("Choose an ElevenLabs voice and enter some text.");
  const response = await elevenRequest("/v1/text-to-speech/" + encodeURIComponent(id) + "?output_format=mp3_44100_128", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ text: cleanText, model_id: "eleven_flash_v2_5" })
  });
  const bytes = Buffer.from(await response.arrayBuffer());
  return bytes.toString("base64");
});
app.on("before-quit", () => { isQuitting = true; voiceSettingsWindow?.destroy(); stopWandering(); if (pendingInstallerPath) { const child = spawn(pendingInstallerPath, [], { detached: true, stdio: "ignore" }); child.unref(); pendingInstallerPath = null; } });
app.on("window-all-closed", () => { /* Tray keeps Nyx available until Quit is selected. */ });