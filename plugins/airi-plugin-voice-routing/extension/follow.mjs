// Keeps the main window on the chat that is open. AIRI's voice detection runs in the main window and sends speech to
// the chat selected there, but each window has its own selection.
import { openChat, selectChat } from './page.mjs'

// Each chat window reports the chat it shows with this message, on the channel of AIRI's messages.
const CHANNEL = 'eventa-message'
const SHOWN = 'eventa:event:electron:chat:session-shown'
const TO_FRONT = ['show', 'restore', 'focus']

const isMain = window => /[?&]synced-leader=true\b/.test(window.webContents.getURL())
const isChat = window => /#\/chat\b/.test(window.webContents.getURL())
const onScreen = window => window.isVisible() && !window.isMinimized()

/** Returns a function that ends it. */
export function followChats({ app, BrowserWindow, ipcMain }, log) {
  const shown = new Map()
  const ends = new Map()
  let current

  async function select() {
    const main = BrowserWindow.getAllWindows().find(window => !window.isDestroyed() && isMain(window))
    if (!main || !current)
      return
    try {
      if (await main.webContents.executeJavaScript(`(${selectChat})(${JSON.stringify(current)})`) === 'no chats')
        log('the main window has no chats to select from. An update of AIRI may have renamed something this extension uses')
    }
    catch (error) {
      log(`the main window did not take the chat: ${error.message}`)
    }
  }

  function toFront(window) {
    if (!shown.has(window) || !onScreen(window))
      return
    current = shown.get(window)
    void select()
  }

  function report({ sender }, message) {
    const chat = message?.type === SHOWN ? message.payload?.body : undefined
    const window = typeof chat === 'string' && BrowserWindow.fromWebContents(sender)
    if (!window)
      return
    if (isMain(window))
      current = undefined
    else if (chat)
      toFront((shown.set(window, chat), window))
    else
      shown.delete(window)
  }

  function watch(window) {
    if (ends.has(window))
      return
    const front = () => toFront(window)
    const loaded = () => {
      if (isMain(window))
        void select()
    }
    const { webContents } = window
    const end = () => {
      TO_FRONT.forEach(name => window.off(name, front))
      webContents.off('did-finish-load', loaded)
      window.off('closed', end)
      ends.delete(window)
      shown.delete(window)
    }
    TO_FRONT.forEach(name => window.on(name, front))
    webContents.on('did-finish-load', loaded)
    window.on('closed', end)
    ends.set(window, end)
  }

  /** A chat that was open before this started has already reported, so its page is asked. */
  async function ask(window) {
    const chat = await window.webContents.executeJavaScript(`(${openChat})()`).catch(() => '')
    if (chat && ends.has(window) && !shown.has(window)) {
      shown.set(window, chat)
      toFront(window)
    }
  }

  const created = (_event, window) => watch(window)
  ipcMain.on(CHANNEL, report)
  app.on('browser-window-created', created)
  for (const window of BrowserWindow.getAllWindows()) {
    watch(window)
    if (isChat(window))
      void ask(window)
  }
  return () => {
    ipcMain.off(CHANNEL, report)
    app.off('browser-window-created', created);
    [...ends.values()].forEach(end => end())
  }
}
