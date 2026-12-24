// AIRI extension: speech goes to the chat that is open.
// AIRI's SDK can't select a chat, so this uses that an extension runs in AIRI's main process.
import { join } from 'node:path'

import { app, BrowserWindow, ipcMain } from 'electron'

import { followChats } from './follow.mjs'
import { openLog } from './log.mjs'

export default {
  id: 'airi-plugin-voice-routing',
  setup(ctx) {
    const log = openLog(join(app.getPath('userData'), 'logs', 'airi-voice-routing.log'))
    ctx.subscriptions.add({ dispose: followChats({ app, BrowserWindow, ipcMain }, log) })
    log('speech follows the open chat')
  },
}
