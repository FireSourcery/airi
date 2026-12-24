import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { loadGestures } from '../extension/config.mjs'
import { writeVrma } from '../extension/vrma.mjs'

const nod = writeVrma({ duration: 1, bones: { head: { times: [0, 1], values: [0, 0, 0, 1, 0.6, 0, 0, 0.8] } } },
  [{ name: 'hips', parent: null, position: [0, 1, 0] }, { name: 'head', parent: 'hips', position: [0, 0.5, 0] }])

async function character(t, config, files) {
  const folder = await mkdtemp(join(tmpdir(), 'airi-plugin-vrm-gestures-'))
  t.after(() => rm(folder, { recursive: true }))
  await mkdir(join(folder, 'motions'))
  for (const [name, bytes] of Object.entries(files)) await writeFile(join(folder, 'motions', name), bytes)
  await writeFile(join(folder, 'airi-vrm-gestures.json'), JSON.stringify(config))
  return loadGestures(join(folder, 'airi-vrm-gestures.json'))
}

test('every motion in the folder belongs to the feeling it is named after', async (t) => {
  const { feelings, problems } = await character(t, { motions: 'motions' }, { 'happy.vrma': nod, 'notes.txt': nod })
  assert.deepEqual(Object.keys(feelings), ['happy'])
  assert.equal(feelings.happy.motion.duration, 1)
  assert.deepEqual([feelings.happy.strength, feelings.happy.fadeIn, feelings.happy.fadeOut, feelings.happy.face], [1, 0.4, 0.6, {}])
  assert.deepEqual(problems, [])
})

test('a missing motion leaves the others', async (t) => {
  const { feelings, problems } = await character(t, { motions: 'motions', feelings: { sad: { file: 'gone.vrma' } } }, { 'happy.vrma': nod })
  assert.ok(feelings.happy.motion)
  assert.equal(feelings.sad.motion, undefined)
  assert.equal(problems.length, 1)
  assert.match(problems[0], /gone\.vrma/)
})

test('a broken motion leaves the others', async (t) => {
  const { feelings, problems } = await character(t, { motions: 'motions' }, { 'happy.vrma': nod, 'sad.vrma': new Uint8Array(10) })
  assert.ok(feelings.happy.motion)
  assert.equal(feelings.sad.motion, undefined)
  assert.equal(problems.length, 1)
  assert.match(problems[0], /sad\.vrma/)
})

test('a motions folder that is not there is a problem, not a crash', async (t) => {
  const { feelings, problems } = await character(t, { motions: 'elsewhere' }, {})
  assert.deepEqual(feelings, {})
  assert.match(problems[0], /elsewhere/)
})

test('a feeling with only a face needs no motion', async (t) => {
  const { feelings, problems } = await character(t, { motions: 'motions', feelings: { awkward: { face: { awkward: 0.7 } } } }, {})
  assert.deepEqual(feelings.awkward.face, { awkward: 0.7 })
  assert.deepEqual(problems, [])
})

test('a feeling\'s own setting wins', async (t) => {
  const { feelings } = await character(t, { motions: 'motions', fadeIn: 0.4, feelings: { awkward: { fadeIn: 0.7 } } }, { 'happy.vrma': nod, 'awkward.vrma': nod })
  assert.equal(feelings.awkward.fadeIn, 0.7)
  assert.equal(feelings.happy.fadeIn, 0.4)
})

test('a setting that is not a number falls back and is named', async (t) => {
  const { feelings, problems } = await character(t, { motions: 'motions', strength: 'full' }, { 'happy.vrma': nod })
  assert.equal(feelings.happy.strength, 1)
  assert.match(problems[0], /strength/)
})

test('a face that is not a number is left out and named', async (t) => {
  const { feelings, problems } = await character(t, { motions: 'motions', feelings: { awkward: { face: { awkward: 'strong', think: 0.5 } }, sad: { face: 'sad' } } }, { 'sad.vrma': nod })
  assert.deepEqual(feelings.awkward.face, { think: 0.5 })
  assert.deepEqual(feelings.sad.face, {})
  assert.equal(problems.length, 2)
  assert.ok(problems.some(line => /awkward.*strong/.test(line)))
  assert.ok(problems.some(line => /sad.*face/.test(line)))
})
