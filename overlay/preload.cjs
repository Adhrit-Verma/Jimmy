// The only bridge the pages get: events in, a few actions and reads out.
const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("jimmy", {
  // Returns an unsubscribe, so an effect can clean up after itself.
  onEvent: (cb) => {
    const h = (_e, ev) => cb(ev);
    ipcRenderer.on("event", h);
    return () => ipcRenderer.removeListener("event", h);
  },
  api: (route, body) => ipcRenderer.invoke("api", route, body),
  get: (route, params) => ipcRenderer.invoke("get", route, params),
  tile: (z, x, y) => ipcRenderer.invoke("tile", z, x, y),              // D92: a square of the map
  pointerOverUi: (rect) => ipcRenderer.send("pointer-over-ui", rect),
  openTimeline: (view, params) => ipcRenderer.send("open-timeline", view, params),
  closeWindow: () => ipcRenderer.send("close-window"),
  focusAsk: () => ipcRenderer.send("focus-ask"),
  releaseFocus: () => ipcRenderer.send("release-focus"),
  copy: (text) => ipcRenderer.send("copy", String(text)),
  openUrl: (url) => ipcRenderer.send("open-url", String(url)),
  loginItem: (on) => ipcRenderer.invoke("login-item", on),           // D60: Settings
  openData: (dir) => ipcRenderer.send("open-data", String(dir)),
  runSetup: () => ipcRenderer.send("run-setup"),
  statsLast: () => ipcRenderer.invoke("stats-last"),               // 1.0.10: Settings -> Send now
  statsSend: (withReport) => ipcRenderer.invoke("stats-send", !!withReport),
  updateState: () => ipcRenderer.invoke("update-state"),            // D66: the status dock
  updateCheck: () => ipcRenderer.send("update-check"),
  updateNow: () => ipcRenderer.send("update-now"),
});
