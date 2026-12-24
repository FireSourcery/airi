// AIRI extension: plays a gesture on the VRM on AIRI's stage for each feeling of the character.
// AIRI's SDK has no way to the model, so this puts page.js into AIRI's own page. An extension runs in AIRI's main
// process, which can do that.
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { app, webContents } from 'electron'
import { loadGestures } from './config.mjs'
import { openLog } from './log.mjs'
import { pageScript, watchWindows } from './windows.mjs'

export default {
  id: 'airi-plugin-vrm-gestures',
  async setup(ctx) {
    let pointer
    try {
      pointer = JSON.parse(await readFile(new URL('./instance.json', import.meta.url), 'utf8'))
    }
    catch (error) {
      throw new Error(`airi-plugin-vrm-gestures needs instance.json, copied from instance.example.json: ${error.message}`)
    }
    const { feelings, problems } = await loadGestures(pointer.config), log = openLog(join(app.getPath('userData'), 'logs', 'airi-vrm-gestures.log'))
    log(`gestures for ${Object.keys(feelings).filter(name => feelings[name].motion).join(', ') || 'no feeling'}`)
    problems.forEach(log)
    const source = await readFile(new URL('./page.js', import.meta.url), 'utf8')
    ctx.subscriptions.add({ dispose: watchWindows({ app, webContents }, pageScript(source, feelings), log) })
  },
}
