import assert from 'node:assert/strict'

import { afterEach, it } from 'node:test'

import { openChat, selectChat } from '../extension/page.mjs'

/** AIRI's page as the two functions see it. */
function page({ chats, visibility = 'visible' } = {}) {
  const stores = new Map(chats ? [['chat-session', chats]] : [])
  globalThis.window = {}
  globalThis.document = { visibilityState: visibility, querySelector: () => ({ __vue_app__: { config: { globalProperties: { $pinia: { _s: stores } } } } }) }
  return stores
}
const store = (activeSessionId = 'own', isReady = true) => ({ activeSessionId, isReady, calls: [], async setActiveSession(id) { this.calls.push(id); this.activeSessionId = id } })
afterEach(() => { delete globalThis.window; delete globalThis.document })

it('selects the chat once', async () => {
  const chats = store()
  page({ chats })
  assert.equal(await selectChat('one'), 'selected')
  await selectChat('one')
  assert.deepEqual(chats.calls, ['one'])
})

it('waits until AIRI has loaded its chats, because loading picks one of its own', async () => {
  const chats = store('', false); const done = (page({ chats }), selectChat('one', 2000, 5))
  await new Promise(resolve => setTimeout(resolve, 20))
  assert.deepEqual(chats.calls, [])
  Object.assign(chats, { activeSessionId: 'own', isReady: true })
  assert.equal(await done, 'selected')
  assert.equal(chats.activeSessionId, 'one')
})

it('a newer choice replaces one that still waits', async () => {
  const chats = store('', false)
  page({ chats })
  const first = selectChat('one', 2000, 5); const second = selectChat('two', 2000, 5)
  chats.isReady = true
  assert.deepEqual([await first, await second], ['replaced', 'selected'])
  assert.deepEqual(chats.calls, ['two'])
})

it('gives up when the page has no chats', async () => {
  page()
  assert.equal(await selectChat('one', 20, 5), 'no chats')
})

it('says which chat is open, and nothing for a hidden page', () => {
  page({ chats: store('one') })
  assert.equal(openChat(), 'one')
  page({ chats: store('one'), visibility: 'hidden' })
  assert.equal(openChat(), '')
  page()
  assert.equal(openChat(), '')
})
