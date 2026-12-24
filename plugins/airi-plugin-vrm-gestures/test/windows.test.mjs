import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { test } from 'node:test'
import { pageScript, watchWindows } from '../extension/windows.mjs'

function contents({ type = 'window', loading = false, frameLoading = false, fails = false } = {}) {
  const it = Object.assign(new EventEmitter(), { ran: [], getType: () => type, isLoading: () => loading || frameLoading, isLoadingMainFrame: () => loading, isDestroyed: () => false })
  it.executeJavaScript = async (code) => { it.ran.push(code); if (fails) throw new Error('refused') }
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
  watchWindows(parts, { start: 'go', stop: 'end' }, () => {})()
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
  const calls = [], window = {}, script = pageScript('(function (gestures, env) { calls.push([gestures, env.added.includes("head")]); return { stop: () => calls.push("stop") } })\n', { happy: { strength: 1 } })
  const run = code => new Function('window', 'calls', 'document', code)(window, calls, {})
  run(script.start)
  run(script.start)
  run(script.stop)
  run(script.stop)
  assert.deepEqual(calls, [[{ happy: { strength: 1 } }, true], 'stop', [{ happy: { strength: 1 } }, true], 'stop'])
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
  watchWindows(electron(contents()), { start: 'go', stop: 'end' }, log)()
  t.mock.timers.tick(600_000)
  assert.deepEqual(lines, ['ready on AIRI\'s stage'])
})
