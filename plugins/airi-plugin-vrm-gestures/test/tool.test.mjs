import assert from 'node:assert/strict'
import { test } from 'node:test'
import { castTool } from '../extension/tool.mjs'

const abilities = { flame_wings: { shows: 'Flame wings unfurl from her back.', seconds: 4.5 }, ember_step: { shows: 'She steps through embers.', seconds: 2 } }
const NO_STAGE = { ok: false, why: 'no VRM on the stage' }
/** The tool, with windows that give these answers. `asked` holds what they were asked. */
function tool(...answers) {
  const asked = [], { tool: made, prompt } = castTool({ abilities, note: 'Cast rarely.' }, async (code) => { asked.push(code); return answers })
  return { ...made, prompt, asked }
}

test('the tool lists each ability with what it shows', () => {
  const { id, title, description, inputSchema, prompt } = tool()
  assert.deepEqual([id, title], ['cast_ability', 'Cast an ability'])
  assert.match(description, /flame_wings: Flame wings unfurl from her back\./)
  assert.match(description, /ember_step: She steps through embers\./)
  assert.deepEqual(inputSchema.properties.name.enum, ['flame_wings', 'ember_step'])
  assert.deepEqual([inputSchema.type, inputSchema.required], ['object', ['name']])
  assert.deepEqual(prompt, { id: 'abilities', prompt: { id: 'abilities', title: 'Your abilities', content: 'Cast rarely.' } })
  assert.equal(castTool({ abilities, note: '' }, async () => []).prompt, undefined)
})

test('a cast that a window accepts is answered with its length', async () => {
  const wings = tool(NO_STAGE, { ok: true, seconds: 4.5 })
  assert.deepEqual(await wings.execute({ name: 'flame_wings' }), { cast: true, ability: 'flame_wings', seconds: 4.5 })
  assert.deepEqual(wings.asked, ['window.__airiGestures?.cast("flame_wings")'])
})

test('Flame Wings, flame-wings and FLAME_WINGS all cast flame_wings', async () => {
  for (const name of ['Flame Wings', 'flame-wings', ' FLAME_WINGS ', 'flame  wings']) {
    const wings = tool({ ok: true, seconds: 4.5 })
    assert.deepEqual(await wings.execute({ name }), { cast: true, ability: 'flame_wings', seconds: 4.5 }, name)
    assert.deepEqual(wings.asked, ['window.__airiGestures?.cast("flame_wings")'])
  }
})

test('an unknown name is refused, with the names she has', async () => {
  for (const input of [{ name: 'storm' }, { name: 'toString' }, { name: 7 }, {}, undefined]) {
    const wings = tool({ ok: true, seconds: 4.5 })
    assert.deepEqual(await wings.execute(input), { cast: false, why: 'no such ability', abilities: ['flame_wings', 'ember_step'] })
    assert.deepEqual(wings.asked, [])
  }
})

test('already casting wins over no VRM on the stage', async () => {
  assert.deepEqual(await tool(NO_STAGE, { ok: false, why: 'already casting' }).execute({ name: 'flame_wings' }), { cast: false, why: 'already casting' })
  assert.deepEqual(await tool(NO_STAGE, NO_STAGE).execute({ name: 'flame_wings' }), { cast: false, why: 'no VRM on the stage' })
})

test('a stage whose script is off says so', async () => {
  assert.deepEqual(await tool(NO_STAGE, { ok: false, why: 'abilities are off' }).execute({ name: 'flame_wings' }), { cast: false, why: 'abilities are off' })
})

test('no window at all, or one that says nothing, is no VRM on the stage', async () => {
  assert.deepEqual(await tool().execute({ name: 'flame_wings' }), { cast: false, why: 'no VRM on the stage' })
  assert.deepEqual(await tool(null, 'what', 0).execute({ name: 'flame_wings' }), { cast: false, why: 'no VRM on the stage' })
})

test('a fault while asking is an answer, not a throw', async () => {
  const { tool: broken } = castTool({ abilities, note: '' }, async () => { throw new Error('the windows are gone') })
  assert.deepEqual(await broken.execute({ name: 'flame_wings' }), { cast: false, why: 'no VRM on the stage' })
})

test('a folder name that is not lower snake case can still be cast, by its own name or loosely', async () => {
  for (const folder of ['flame-wings', 'FlameWings', 'Flame Wings']) {
    const asked = [], { tool: made } = castTool({ abilities: { [folder]: { shows: 'Wings.', seconds: 2 } }, note: '' }, async (code) => { asked.push(code); return [{ ok: true, seconds: 2 }] })
    assert.deepEqual(await made.execute({ name: folder }), { cast: true, ability: folder, seconds: 2 })
    assert.deepEqual(await made.execute({ name: ` ${folder.toUpperCase()} ` }), { cast: true, ability: folder, seconds: 2 })
    assert.deepEqual(asked, Array.from({ length: 2 }, () => `window.__airiGestures?.cast(${JSON.stringify(folder)})`))
  }
})
