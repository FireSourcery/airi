// AIRI extension: plays a gesture on the VRM on AIRI's stage for each feeling of the character, and the abilities she casts.
// AIRI's SDK has no way to the model, so this puts page.js into AIRI's own page. An extension runs in AIRI's main
// process, which can do that.
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { app, webContents } from 'electron'
import { loadAbilities } from './abilities.mjs'
import { loadGestures } from './config.mjs'
import { openLog } from './log.mjs'
import { castTool } from './tool.mjs'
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
    const { feelings, problems } = await loadGestures(pointer.config), { abilities, note, problems: faults } = await loadAbilities(pointer.config), log = openLog(join(app.getPath('userData'), 'logs', 'airi-vrm-gestures.log'))
    log(`gestures for ${Object.keys(feelings).filter(name => feelings[name].motion).join(', ') || 'no feeling'}`)
    log(`abilities: ${Object.keys(abilities).join(', ') || 'none'}`)
    ;[...problems, ...faults].forEach(log)
    const [page, effects] = await Promise.all(['./page.js', './effects.js'].map(file => readFile(new URL(file, import.meta.url), 'utf8')))
    const windows = watchWindows({ app, webContents }, pageScript(page, effects, feelings, abilities), log)
    ctx.subscriptions.add({ dispose: windows.end })
    if (!Object.keys(abilities).length) return
    // The character casts through a chat tool, which AIRI's tool kit adds. Without the kit the gestures go on.
    try {
      const kit = await ctx.kits.use({ id: 'kit.tool', version: '1.0.0' }), { tool, prompt } = castTool({ abilities, note }, windows.run)
      if (prompt) await kit.registerToolsetPrompt(prompt)
      await kit.registerTool(tool)
    }
    catch (error) {
      log(`abilities are off: the tool could not be added (${error.message})`)
    }
  },
}
