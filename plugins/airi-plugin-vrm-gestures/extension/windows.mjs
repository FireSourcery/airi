// Puts a script into each of AIRI's windows, now and after every load, and passes on what it says.
import { ADDED } from './layers.mjs'

const MARK = '[airi-plugin-vrm-gestures] ', READY_WITHIN = 120_000
const NOT_READY = 'not ready after 2 minutes: no window of AIRI has both a VRM on its stage and the feeling signal. That is normal for another kind of model. With a VRM, an update of AIRI may have renamed something this extension uses'

/** `script` is { start, stop }, two pieces of code for the page. Returns a function that ends it all. */
export function watchWindows({ app, webContents }, { start, stop }, log) {
  const ends = new Set(), late = setTimeout(() => log(NOT_READY), READY_WITHIN)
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
    const end = () => { contents.off('did-finish-load', run); contents.off('console-message', said); contents.off('destroyed', end); ends.delete(finish) }
    const finish = () => { end(); if (!contents.isDestroyed()) contents.executeJavaScript(stop).catch(() => {}) }
    contents.on('did-finish-load', run)
    contents.on('console-message', said)
    contents.on('destroyed', end)
    ends.add(finish)
    if (!contents.isLoadingMainFrame()) run()
  }
  const created = (_event, contents) => watch(contents)
  app.on('web-contents-created', created)
  webContents.getAllWebContents().forEach(watch)
  return () => { clearTimeout(late); app.off('web-contents-created', created); [...ends].forEach(finish => finish()) }
}

/** The code that starts and stops page.js with these gestures. */
export function pageScript(source, gestures) {
  const stop = 'window.__airiGestures?.stop(); delete window.__airiGestures'
  return { stop, start: `${stop}; window.__airiGestures = (${source.trim()})(${JSON.stringify(gestures)}, { added: ${JSON.stringify(ADDED)}, document, now: () => performance.now(), setInterval: (...a) => setInterval(...a), clearInterval: id => clearInterval(id), log: line => console.warn('${MARK}' + line) }); 0` }
}
