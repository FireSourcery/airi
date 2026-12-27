// Puts a script into each of AIRI's windows, now and after every load, passes on what it says, and asks it things.
import { ADDED } from './layers.mjs'

const MARK = '[airi-plugin-vrm-gestures] ', READY_WITHIN = 120_000
const NOT_READY = 'not ready after 2 minutes: no window of AIRI has both a VRM on its stage and the feeling signal. That is normal for another kind of model. With a VRM, an update of AIRI may have renamed something this extension uses'

/** `script` is { start, stop }, two pieces of code for the page. Returns { end, run }: end stops it all, and run asks every window. */
export function watchWindows({ app, webContents }, { start, stop }, log) {
  const ends = new Set(), open = new Set(), late = setTimeout(() => log(NOT_READY), READY_WITHIN)
  late.unref()
  function watch(contents) {
    if (contents.getType() !== 'window') return
    const run = () => { contents.executeJavaScript(start).catch(error => log(`a window did not take the script: ${error.message}`)) }
    const said = ({ message }) => {
      if (!message?.startsWith(MARK)) return
      const line = message.slice(MARK.length)
      if (line.startsWith('ready')) clearTimeout(late)
      log(line)
    }
    const end = () => { contents.off('did-finish-load', run); contents.off('console-message', said); contents.off('destroyed', end); ends.delete(finish); open.delete(contents) }
    const finish = () => { end(); if (!contents.isDestroyed()) contents.executeJavaScript(stop).catch(() => {}) }
    contents.on('did-finish-load', run)
    contents.on('console-message', said)
    contents.on('destroyed', end)
    ends.add(finish)
    open.add(contents)
    if (!contents.isLoadingMainFrame()) run()
  }
  const created = (_event, contents) => watch(contents)
  app.on('web-contents-created', created)
  webContents.getAllWebContents().forEach(watch)
  /** Runs code in every window that is still there. Resolves with what each said in time: a window that hangs must not hold up the others. */
  const run = (code, within = 1000) => Promise.all([...open].filter(contents => !contents.isDestroyed()).map(contents => new Promise((resolve) => {
    const slow = setTimeout(resolve, within)
    slow.unref()
    Promise.resolve().then(() => contents.executeJavaScript(code)).then(resolve, () => resolve()).finally(() => clearTimeout(slow))
  }))).then(answers => answers.filter(answer => answer !== undefined))
  return { run, end: () => { clearTimeout(late); app.off('web-contents-created', created); [...ends].forEach(finish => finish()) } }
}

/** The code that starts and stops page.js with these gestures and abilities. `effects` is the source of effects.js. */
export function pageScript(source, effects, gestures, abilities) {
  const stop = 'window.__airiGestures?.stop(); delete window.__airiGestures'
  // An asset that several abilities share goes into the page once: each ability holds its place in a list, and the
  // page puts the asset itself back there.
  const shared = [], place = asset => shared.includes(asset) ? shared.indexOf(asset) : shared.push(asset) - 1
  const light = Object.fromEntries(Object.entries(abilities).map(([name, ability]) => [name, ability.assets ? { ...ability, assets: Object.fromEntries(Object.entries(ability.assets).map(([file, asset]) => [file, place(asset)])) } : ability]))
  const whole = `((abilities, shared) => { for (const { assets = {} } of Object.values(abilities)) for (const file of Object.keys(assets)) assets[file] = shared[assets[file]]; return abilities })(${JSON.stringify(light)}, ${JSON.stringify(shared)})`
  return { stop, start: `${stop}; window.__airiGestures = (${source.trim()})(${JSON.stringify(gestures)}, ${whole}, { added: ${JSON.stringify(ADDED)}, document, now: () => performance.now(), setInterval: (...a) => setInterval(...a), clearInterval: id => clearInterval(id), log: line => console.warn('${MARK}' + line), effects: (${effects.trim()}), decode: image => createImageBitmap(new Blob([Uint8Array.from(atob(image.base64), letter => letter.charCodeAt(0))], { type: image.mime })) }); 0` }
}
