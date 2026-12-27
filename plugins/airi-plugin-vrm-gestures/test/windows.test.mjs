import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { test } from 'node:test'
import { pageScript, watchWindows } from '../extension/windows.mjs'

function contents({ type = 'window', loading = false, frameLoading = false, fails = false, says, never = false, gone = false } = {}) {
  const it = Object.assign(new EventEmitter(), { ran: [], getType: () => type, isLoading: () => loading || frameLoading, isLoadingMainFrame: () => loading, isDestroyed: () => gone })
  it.executeJavaScript = async (code) => { it.ran.push(code); if (fails) throw new Error('refused'); return never ? new Promise(() => {}) : says }
  return it
}
function electron(...open) {
  return { app: new EventEmitter(), webContents: { getAllWebContents: () => open } }
}
const settle = () => new Promise(resolve => setImmediate(resolve))

test('the script goes into every open window that is ready', () => {
  const ready = contents(), loading = contents({ loading: true }), frame = contents({ type: 'webview' })
  watchWindows(electron(ready, loading, frame), { start: 'go', stop: 'end' }, () => {})
  assert.deepEqual([ready.ran, loading.ran, frame.ran], [['go'], [], []])
})

test('the script goes in again on every load, and into later windows', () => {
  const first = contents(), later = contents({ loading: true }), parts = electron(first)
  watchWindows(parts, { start: 'go', stop: 'end' }, () => {})
  first.emit('did-finish-load')
  parts.app.emit('web-contents-created', {}, later)
  later.emit('did-finish-load')
  assert.deepEqual([first.ran, later.ran], [['go', 'go'], ['go']])
})

test('stopping ends the script everywhere and listens no more', () => {
  const first = contents(), parts = electron(first)
  watchWindows(parts, { start: 'go', stop: 'end' }, () => {}).end()
  first.emit('did-finish-load')
  assert.deepEqual(first.ran, ['go', 'end'])
  assert.equal(parts.app.listenerCount('web-contents-created'), 0)
})

test('what the page says reaches the log, and nothing else does', () => {
  const page = contents(), lines = []
  watchWindows(electron(page), { start: 'go', stop: 'end' }, line => lines.push(line))
  page.emit('console-message', { message: '[airi-plugin-vrm-gestures] gestures are off' })
  page.emit('console-message', { message: 'a chat message' })
  assert.deepEqual(lines, ['gestures are off'])
})

test('a window that refuses the script is named in the log', async () => {
  const page = contents({ fails: true }), lines = []
  watchWindows(electron(page), { start: 'go', stop: 'end' }, line => lines.push(line))
  await settle()
  assert.match(lines[0], /refused/)
})

test('the page code starts once, however often it runs, and stops', () => {
  const calls = [], window = {}, page = '(function (gestures, abilities, env) { calls.push([gestures, abilities, env.added.includes("head"), env.effects("three"), typeof env.decode]); return { stop: () => calls.push("stop") } })\n'
  const script = pageScript(page, '(function effects(T) { return T + " effects" })\n', { happy: { strength: 1 } }, { wings: { seconds: 2 } })
  const run = code => new Function('window', 'calls', 'document', code)(window, calls, {})
  run(script.start)
  run(script.start)
  run(script.stop)
  run(script.stop)
  const started = [{ happy: { strength: 1 } }, { wings: { seconds: 2 } }, true, 'three effects', 'function']
  assert.deepEqual(calls, [started, 'stop', started, 'stop'])
})

test('a window counts as ready while only a frame inside it loads', () => {
  const page = contents({ frameLoading: true })
  watchWindows(electron(page), { start: 'go', stop: 'end' }, () => {})
  assert.deepEqual(page.ran, ['go'])
})

test('it says once when no window got ready in time', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const lines = []
  watchWindows(electron(contents()), { start: 'go', stop: 'end' }, line => lines.push(line))
  t.mock.timers.tick(119_000)
  assert.deepEqual(lines, [])
  t.mock.timers.tick(600_000)
  assert.equal(lines.length, 1)
  assert.match(lines[0], /^not ready/)
})

test('it does not say so when a window got ready, or after stopping', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const page = contents(), lines = [], log = line => lines.push(line)
  watchWindows(electron(page), { start: 'go', stop: 'end' }, log)
  page.emit('console-message', { message: '[airi-plugin-vrm-gestures] ready on AIRI\'s stage' })
  watchWindows(electron(contents()), { start: 'go', stop: 'end' }, log).end()
  t.mock.timers.tick(600_000)
  assert.deepEqual(lines, ['ready on AIRI\'s stage'])
})

test('run asks every live window and gathers the answers', async () => {
  const stage = contents({ says: { ok: true, seconds: 2 } }), settings = contents({ says: { ok: false, why: 'no VRM on the stage' } }), frame = contents({ type: 'webview', says: 'not asked' })
  const windows = watchWindows(electron(stage, settings, frame), { start: 'go', stop: 'end' }, () => {})
  assert.deepEqual(await windows.run('ask'), [{ ok: true, seconds: 2 }, { ok: false, why: 'no VRM on the stage' }])
  assert.deepEqual([stage.ran, frame.ran], [['go', 'ask'], []])
})

test('a window that does not answer in time is left out', async () => {
  const stage = contents({ says: 'here' }), stuck = contents({ never: true }), began = Date.now()
  const windows = watchWindows(electron(stuck, stage), { start: 'go', stop: 'end' }, () => {})
  assert.deepEqual(await windows.run('ask', 30), ['here'])
  assert.ok(Date.now() - began < 1000)
})

test('a window that refuses, is gone or was stopped is left out', async () => {
  const stage = contents({ says: 'here' }), parts = electron(contents({ fails: true }), contents({ gone: true, says: 'gone' }), stage)
  const windows = watchWindows(parts, { start: 'go', stop: 'end' }, () => {})
  assert.deepEqual(await windows.run('ask'), ['here'])
  windows.end()
  assert.deepEqual(await windows.run('ask'), [])
})

test('the real page and effects sources start together, with a character\'s abilities in them', async () => {
  const { readFile } = await import('node:fs/promises'), read = file => readFile(new URL(`../extension/${file}`, import.meta.url), 'utf8')
  const abilities = { wings: { shows: 'Wings.', seconds: 2, fadeIn: 0.3, fadeOut: 0.8, strength: 1, face: {}, motion: { duration: 2, bones: {} }, cues: [], assets: { 'wings.glb': { images: {} } } } }
  const script = pageScript(await read('page.js'), await read('effects.js'), { happy: { strength: 1, fadeIn: 0.4, fadeOut: 0.6, face: {} } }, abilities)
  const window = {}, timers = []
  const run = code => new Function('window', 'document', 'performance', 'setInterval', 'clearInterval', 'console', code)(window, { querySelector: () => null }, { now: () => 0 }, (tick) => { timers.push(tick); return timers.length }, () => {}, { warn() {} })
  run(script.start)
  assert.deepEqual(Object.keys(window.__airiGestures), ['play', 'cast', 'stop', 'threeOf'])
  assert.deepEqual(window.__airiGestures.cast('wings'), { ok: false, why: 'no VRM on the stage' })
  assert.deepEqual(window.__airiGestures.cast('storm'), { ok: false, why: 'no such ability' })
  run(script.stop)
  assert.equal(window.__airiGestures, undefined)
})

test('an asset that two abilities share goes into the page once, and is one thing there', () => {
  const wing = { bones: [], marker: 'only-once-in-the-page' }, other = { marker: 'another-wing' }
  const abilities = { clap: { seconds: 3, assets: { 'wings.glb': wing } }, uppercut: { seconds: 3, assets: { '../clap/wings.glb': wing, 'more.glb': other } }, hop: { seconds: 1 } }
  const script = pageScript('(function (gestures, abilities) { window.got = abilities; return { stop() {} } })', '(function () {})', {}, abilities)
  assert.equal(script.start.split('only-once-in-the-page').length - 1, 1)
  const window = {}
  new Function('window', 'document', script.start)(window, {})
  assert.deepEqual(window.got, abilities)
  assert.equal(window.got.clap.assets['wings.glb'], window.got.uppercut.assets['../clap/wings.glb'])
  assert.notEqual(window.got.uppercut.assets['more.glb'], window.got.clap.assets['wings.glb'])
})
