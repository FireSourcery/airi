import assert from 'node:assert/strict'

import { EventEmitter } from 'node:events'

import { it } from 'node:test'

import { followChats } from '../extension/follow.mjs'

const MAIN = 'file:///app/index.html?synced-leader=true&fullscreen-host=main-window#/'
const CHAT = 'file:///app/index.html?synced-leader=false#/chat-floating'

/** `open` is what the page answers when it is asked for its chat. */
function win(url, { visible = true, minimized = false, open = '', fails = false } = {}) {
  const it = Object.assign(new EventEmitter(), { visible, minimized, ran: [], isVisible: () => it.visible, isMinimized: () => it.minimized, isDestroyed: () => false })
  it.webContents = Object.assign(new EventEmitter(), { getURL: () => url, isDestroyed: () => false, executeJavaScript: async (code) => {
    if (fails)
      throw new Error('refused')
    if (code.startsWith('(function openChat'))
      return open
    it.ran.push(code.match(/\("([^"]*)"\)$/)?.[1])
    return 'selected'
  } })
  return it
}
function airi(...windows) {
  const app = new EventEmitter(); const ipcMain = new EventEmitter(); const lines = []
  const BrowserWindow = { getAllWindows: () => windows, fromWebContents: contents => windows.find(w => w.webContents === contents) ?? null }
  const stop = followChats({ app, BrowserWindow, ipcMain }, line => lines.push(line))
  const shows = (w, session) => ipcMain.emit('eventa-message', { sender: w.webContents }, { type: 'eventa:event:electron:chat:session-shown', payload: { id: 'x', body: session } })
  const opens = (w) => { windows.push(w); app.emit('browser-window-created', {}, w) }
  return { app, ipcMain, lines, stop, shows, opens }
}
const settle = () => new Promise(resolve => setImmediate(resolve))

it('the chat that a window shows is selected in the main window, and in no other', async () => {
  const main = win(MAIN); const chat = win(CHAT); const other = win(CHAT); const it = airi(main, chat, other)
  await settle()
  it.shows(chat, 'one')
  it.shows(chat, 'two')
  await settle()
  assert.deepEqual([main.ran, chat.ran, other.ran], [['one', 'two'], [], []])
})

it('closing or hiding a chat keeps the last one', async () => {
  const main = win(MAIN); const chat = win(CHAT); const it = airi(main, chat)
  it.shows(chat, 'one')
  it.shows(chat, '')
  await settle()
  assert.deepEqual(main.ran, ['one'])
})

it('a chat counts only once its window is on screen', async () => {
  const main = win(MAIN); const hidden = win(CHAT, { visible: false }); const it = airi(main, hidden)
  it.shows(hidden, 'one')
  await settle()
  assert.deepEqual(main.ran, [])
  hidden.visible = true
  hidden.emit('show')
  await settle()
  assert.deepEqual(main.ran, ['one'])
})

it('the chat window that comes to the front wins', async () => {
  const main = win(MAIN); const first = win(CHAT); const second = win(CHAT); const it = airi(main, first, second)
  it.shows(first, 'one')
  it.shows(second, 'two')
  first.emit('focus')
  await settle()
  assert.deepEqual(main.ran, ['one', 'two', 'one'])
})

it('a chat shown in the main window itself is left alone, and outdates the one before', async () => {
  const main = win(MAIN); const chat = win(CHAT); const it = airi(main, chat)
  it.shows(chat, 'one')
  it.shows(main, 'two')
  main.webContents.emit('did-finish-load')
  await settle()
  assert.deepEqual(main.ran, ['one'])
})

it('the main window gets the chat again after it loads, also when it opens later', async () => {
  const chat = win(CHAT); const main = win(MAIN); const it = airi(chat)
  it.shows(chat, 'one')
  it.opens(main)
  main.webContents.emit('did-finish-load')
  main.webContents.emit('did-finish-load')
  await settle()
  assert.deepEqual(main.ran, ['one', 'one'])
})

it('a chat that was open before the extension started counts', async () => {
  const main = win(MAIN); const chat = win(CHAT, { open: 'one' }); const settings = win('file:///app/index.html#/settings', { open: 'no' })
  airi(main, chat, settings)
  await settle()
  assert.deepEqual(main.ran, ['one'])
})

it('a report that arrives first beats the answer about the start', async () => {
  const main = win(MAIN); const chat = win(CHAT, { open: 'old' }); const it = airi(main, chat)
  it.shows(chat, 'new')
  await settle()
  assert.deepEqual(main.ran, ['new'])
})

it('other messages change nothing', async () => {
  const main = win(MAIN); const chat = win(CHAT); const it = airi(main, chat)
  for (const message of [undefined, null, 'text', {}, { type: 'eventa:other', payload: { body: 'one' } }, { type: 'eventa:event:electron:chat:session-shown' }, { type: 'eventa:event:electron:chat:session-shown', payload: { body: 7 } }])
    it.ipcMain.emit('eventa-message', { sender: chat.webContents }, message)
  await settle()
  assert.deepEqual(main.ran, [])
})

it('a main window that refuses is named in the log', async () => {
  const main = win(MAIN, { fails: true }); const chat = win(CHAT); const it = airi(main, chat)
  it.shows(chat, 'one')
  await settle()
  assert.match(it.lines.join('\n'), /refused/)
})

it('stopping listens no more', async () => {
  const main = win(MAIN); const chat = win(CHAT); const it = airi(main, chat)
  it.shows(chat, 'one')
  await settle()
  it.stop()
  it.shows(chat, 'two')
  chat.emit('focus')
  main.webContents.emit('did-finish-load')
  await settle()
  assert.deepEqual(main.ran, ['one'])
  assert.deepEqual([it.app.listenerCount('browser-window-created'), it.ipcMain.listenerCount('eventa-message'), chat.listenerCount('focus'), main.webContents.listenerCount('did-finish-load')], [0, 0, 0, 0])
})
