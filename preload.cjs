const { contextBridge, ipcRenderer } = require("electron");
contextBridge.exposeInMainWorld("nyxDesktop", {
  isDesktop: true,
  showCompanion: () => ipcRenderer.invoke("nyx:show-companion"),
  openMain: () => ipcRenderer.invoke("nyx:open-main"),
  openVoiceSettings: () => ipcRenderer.invoke("nyx:open-voice-settings"),
  hideCompanion: () => ipcRenderer.invoke("nyx:hide-companion"),
  getSettings: () => ipcRenderer.invoke("nyx:get-settings"),
  setVoiceEnabled: enabled => ipcRenderer.invoke("nyx:set-voice", enabled),
  setVoiceSettings: settings => ipcRenderer.invoke("nyx:set-voice-settings", settings),
  elevenLabsStatus: () => ipcRenderer.invoke("nyx:elevenlabs-status"),
  elevenLabsSaveKey: key => ipcRenderer.invoke("nyx:elevenlabs-save-key", key),
  elevenLabsListVoices: () => ipcRenderer.invoke("nyx:elevenlabs-list-voices"),
  elevenLabsSpeak: payload => ipcRenderer.invoke("nyx:elevenlabs-speak", payload),
  onFlightState: callback => ipcRenderer.on("nyx:flight-state", (_event, value) => callback(value)),
  onSpeak: callback => ipcRenderer.on("nyx:say", (_event, value) => callback(value)),
  onVoiceSetting: callback => ipcRenderer.on("nyx:voice-setting", (_event, value) => callback(value)),
  onVoiceSettings: callback => ipcRenderer.on("nyx:voice-settings", (_event, value) => callback(value))
});