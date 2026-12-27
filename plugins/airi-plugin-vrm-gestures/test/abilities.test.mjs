import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { loadAbilities } from '../extension/abilities.mjs'
import { loadGestures } from '../extension/config.mjs'
import { writeVrma } from '../extension/vrma.mjs'
import { strip } from './strip.mjs'

const rise = writeVrma({ duration: 4.5, bones: { head: { times: [0, 4.5], values: [0, 0, 0, 1, 0.6, 0, 0, 0.8] } }, hips: { height: 1, times: [0, 4.5], values: [0, 0, 0, 0, 0.15, 0] } },
  [{ name: 'hips', parent: null, position: [0, 1, 0] }, { name: 'head', parent: 'hips', position: [0, 0.5, 0] }])
const WINGS = { kind: 'wings', from: 0.8, to: 4.5, bone: 'upperChest', asset: 'wings.glb' }, GLOW = { kind: 'glow', from: 0.2, to: 4.3, bone: 'leftEye', size: 0.05 }
const FLAME = { shows: 'Flame wings unfurl from her back.', seconds: 4.5, fadeIn: 0.3, fadeOut: 0.8, phases: [{ name: 'gather', from: 0, to: 0.8 }, { name: 'rise', from: 0.8, to: 4.5 }], cues: [WINGS, GLOW] }
const whole = (file = FLAME) => ({ 'ability.json': file, 'motion.vrma': rise, 'wings.glb': strip() })

/** A character's folder: its settings, and under abilities/ one folder for each ability with its files. */
async function character(t, config, abilities = {}) {
  const folder = await mkdtemp(join(tmpdir(), 'airi-plugin-vrm-gestures-')), file = join(folder, 'airi-vrm-gestures.json')
  t.after(() => rm(folder, { recursive: true }))
  await mkdir(join(folder, 'motions'))
  for (const [name, files] of Object.entries(abilities)) {
    await mkdir(join(folder, 'abilities', name), { recursive: true })
    for (const [as, content] of Object.entries(files)) await writeFile(join(folder, 'abilities', name, as), content instanceof Uint8Array || typeof content === 'string' ? content : JSON.stringify(content))
  }
  await writeFile(file, JSON.stringify(config))
  return { file, ...await loadAbilities(file) }
}

test('an ability is its folder: file, motion and assets', async (t) => {
  const { abilities, problems } = await character(t, { abilities: 'abilities' }, { flame_wings: whole() })
  assert.deepEqual(problems, [])
  assert.deepEqual(Object.keys(abilities), ['flame_wings'])
  const { shows, seconds, fadeIn, fadeOut, strength, face, motion, cues, assets, ...more } = abilities.flame_wings
  assert.deepEqual([shows, seconds, fadeIn, fadeOut, strength, face, more], [FLAME.shows, 4.5, 0.3, 0.8, 1, {}, {}])
  assert.equal(motion.duration, 4.5)
  assert.ok(Math.abs(motion.hips.values[4] - 0.15) < 1e-6)
  assert.deepEqual(cues, [WINGS, GLOW])
  assert.deepEqual(Object.keys(assets), ['wings.glb'])
  assert.equal(assets['wings.glb'].bones.length, 2)
})

test('an ability file can name its motion, and leaves its fades to the defaults', async (t) => {
  const { shows, seconds, phases } = FLAME
  const { abilities, problems } = await character(t, { abilities: 'abilities' }, { hover: { 'ability.json': { shows, seconds, phases, motion: 'up.vrma' }, 'up.vrma': rise } })
  assert.deepEqual(problems, [])
  assert.deepEqual([abilities.hover.fadeIn, abilities.hover.fadeOut, abilities.hover.cues, abilities.hover.assets], [0.4, 0.6, [], {}])
  assert.equal(abilities.hover.motion.duration, 4.5)
})

test('no abilities setting means none, and no problem', async (t) => {
  const { abilities, note, problems } = await character(t, { motions: 'motions' })
  assert.deepEqual([abilities, note, problems], [{}, '', []])
})

test('an abilities folder that is not there is one problem', async (t) => {
  const { abilities, problems } = await character(t, { abilities: 'gone' })
  assert.deepEqual(abilities, {})
  assert.equal(problems.length, 1)
  assert.match(problems[0], /gone/)
})

test('a broken ability file is named and the others load', async (t) => {
  const { abilities, problems } = await character(t, { abilities: 'abilities' }, { flame_wings: whole(), spark: { 'ability.json': '{ not json' }, notes: { 'readme.txt': 'no ability here' } })
  assert.deepEqual(Object.keys(abilities), ['flame_wings'])
  assert.equal(problems.length, 1)
  assert.match(problems[0], /^spark: /)
})

test('an ability that cannot play is left out and named', async (t) => {
  const { abilities, problems } = await character(t, { abilities: 'abilities' }, {
    silent: whole({ ...FLAME, shows: '' }),
    endless: whole({ ...FLAME, seconds: 0 }),
    still: { 'ability.json': FLAME, 'wings.glb': strip() },
    torn: { ...whole(), 'motion.vrma': new Uint8Array(10) },
    flame_wings: whole(),
  })
  assert.deepEqual(Object.keys(abilities), ['flame_wings'])
  assert.deepEqual(problems.map(line => line.split(':')[0]).sort(), ['endless', 'silent', 'still', 'torn'])
  assert.match(problems.find(line => line.startsWith('still')), /motion\.vrma/)
})

test('phases must cover the cast from 0 to its end', async (t) => {
  const { abilities, problems } = await character(t, { abilities: 'abilities' }, {
    gap: whole({ ...FLAME, phases: [{ name: 'gather', from: 0, to: 0.8 }, { name: 'rise', from: 1, to: 4.5 }] }),
    short: whole({ ...FLAME, phases: [{ name: 'gather', from: 0, to: 0.8 }] }),
    late: whole({ ...FLAME, phases: [{ name: 'rise', from: 0.8, to: 4.5 }] }),
    none: whole({ ...FLAME, phases: undefined }),
    flame_wings: whole(),
  })
  assert.deepEqual(Object.keys(abilities), ['flame_wings'])
  assert.equal(problems.length, 4)
  problems.forEach(line => assert.match(line, /phases/))
})

test('a cue with an unknown kind, a time outside the cast or a missing asset is left out and named', async (t) => {
  const cues = [{ ...GLOW, kind: 'smoke' }, { ...GLOW, from: 4, to: 5 }, { ...GLOW, from: 1, to: 1 }, { ...GLOW, bone: undefined }, { ...WINGS, asset: 'gone.glb' }, { ...WINGS, asset: undefined }, 'glow', GLOW]
  const { abilities, problems } = await character(t, { abilities: 'abilities' }, { flame_wings: whole({ ...FLAME, cues }) })
  assert.deepEqual(abilities.flame_wings.cues, [GLOW])
  assert.equal(problems.length, 7)
  problems.forEach(line => assert.match(line, /^flame_wings: cue \d/))
  assert.match(problems[4], /gone\.glb/)
})

test('the cast note comes from the settings', async (t) => {
  assert.equal((await character(t, { abilities: 'abilities', castNote: 'Cast rarely.' })).note, 'Cast rarely.')
  const { note, problems } = await character(t, { abilities: 'abilities', castNote: 7 })
  assert.equal(note, '')
  assert.equal(problems.filter(line => /castNote/.test(line)).length, 1)
})

test('a motion in an ability folder never becomes a feeling', async (t) => {
  const { file } = await character(t, { motions: 'motions', abilities: 'abilities' }, { flame_wings: whole() })
  const { feelings, problems } = await loadGestures(file)
  assert.deepEqual([feelings, problems], [{}, []])
})

test('an abilities setting that is not a folder name is one problem, and nothing throws', async (t) => {
  for (const abilities of [5, null, ['abilities'], {}]) {
    const { abilities: found, problems } = await character(t, { abilities })
    assert.deepEqual(found, {})
    assert.equal(problems.length, 1)
    assert.match(problems[0], /abilities must name a folder/)
  }
})

test('an asset that two abilities name is read once, and is one thing for both', async (t) => {
  const { shows, seconds, phases } = FLAME, cue = { ...WINGS, asset: '../shared/wings.glb' }
  const { abilities, problems } = await character(t, { abilities: 'abilities' }, {
    shared: { 'wings.glb': strip(), 'motion.vrma': rise },
    clap: { 'ability.json': { shows, seconds, phases, motion: '../shared/motion.vrma', cues: [cue] } },
    uppercut: { 'ability.json': { shows, seconds, phases, motion: '../shared/motion.vrma', cues: [cue] } },
  })
  assert.deepEqual(problems, [])
  assert.deepEqual(Object.keys(abilities), ['clap', 'uppercut'])
  assert.equal(abilities.clap.assets['../shared/wings.glb'], abilities.uppercut.assets['../shared/wings.glb'])
  assert.equal(abilities.clap.assets['../shared/wings.glb'].bones.length, 2)
})
