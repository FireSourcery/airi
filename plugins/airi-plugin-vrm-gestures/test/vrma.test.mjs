import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readVrma, writeVrma } from '../extension/vrma.mjs'
import { glb } from './glb.mjs'

const near = (actual, expected, within = 1e-6) => {
  assert.equal(actual.length, expected.length)
  actual.forEach((x, i) => assert.ok(Math.abs(x - expected[i]) <= within, `value ${i}: ${x}, not ${expected[i]}`))
}
const s = Math.SQRT1_2

test('a written motion reads back the same', () => {
  const motion = { duration: 1.5, bones: {
    head: { times: [0, 0.5, 1.5], values: [0, 0, 0, 1, 0.6, 0, 0, 0.8, 0, s, 0, s] },
    leftUpperArm: { times: [0, 1, 1.5], values: [0, 0, s, s, 0, 0, 0, 1, 0, 0, -0.6, 0.8] },
  } }
  const back = readVrma(writeVrma(motion, [
    { name: 'hips', parent: null, position: [0, 0.9, 0] },
    { name: 'head', parent: 'hips', position: [0, 0.5, 0] },
    { name: 'leftUpperArm', parent: 'hips', position: [0.1, 0.4, 0] },
  ]))
  assert.equal(back.duration, 1.5)
  assert.deepEqual(Object.keys(back.bones).sort(), ['head', 'leftUpperArm'])
  for (const [name, track] of Object.entries(motion.bones)) {
    near(back.bones[name].times, track.times)
    near(back.bones[name].values, track.values)
  }
})

// A quarter turn about Z at rest, animated to that same quarter turn: the arm does not move.
const resting = (rotation, extra = {}) => glb({
  asset: { version: '2.0' },
  extensions: { VRMC_vrm_animation: { specVersion: '1.0', humanoid: { humanBones: { hips: { node: 0 }, leftUpperArm: { node: 1 } } } } },
  nodes: [{ name: 'Hips', children: [1] }, { name: 'Arm', rotation: [0, 0, s, s] }],
  bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: 4 }, { buffer: 0, byteOffset: 4, byteLength: 16 }],
  accessors: [{ bufferView: 0, componentType: 5126, count: 1, type: 'SCALAR' }, { bufferView: 1, componentType: 5126, count: 1, type: 'VEC4' }],
  animations: [{ channels: [{ sampler: 0, target: { node: 1, path: 'rotation' } }], samplers: [{ input: 0, output: 1, ...extra }] }],
}, new Float32Array([0, ...rotation]))

test('rest rotations are taken out', () => {
  near(readVrma(resting([0, 0, s, s])).bones.leftUpperArm.values, [0, 0, 0, 1])
})

test('a stepped motion holds each pose until the next', () => {
  const file = glb({
    asset: { version: '2.0' },
    extensions: { VRMC_vrm_animation: { specVersion: '1.0', humanoid: { humanBones: { hips: { node: 0 }, head: { node: 1 } } } } },
    nodes: [{ children: [1] }, {}],
    bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: 12 }, { buffer: 0, byteOffset: 12, byteLength: 48 }],
    accessors: [{ bufferView: 0, componentType: 5126, count: 3, type: 'SCALAR' }, { bufferView: 1, componentType: 5126, count: 3, type: 'VEC4' }],
    animations: [{ channels: [{ sampler: 0, target: { node: 1, path: 'rotation' } }], samplers: [{ input: 0, output: 1, interpolation: 'STEP' }] }],
  }, new Float32Array([0, 1, 2, 0, 0, 0, 1, 1, 0, 0, 0, 0, 1, 0, 0]))
  const { times, values } = readVrma(file).bones.head
  assert.deepEqual(times, [0, 1, 1, 2, 2])
  assert.deepEqual(values, [0, 0, 0, 1, 0, 0, 0, 1, 1, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0])
})

const FIGURE = [{ name: 'hips', parent: null, position: [0, 0.9, 0] }, { name: 'head', parent: 'hips', position: [0, 0.5, 0] }]

test('a motion\'s hip movement survives writing and reading', () => {
  const motion = { duration: 1, bones: {}, hips: { height: 0.9, times: [0, 0.5, 1], values: [0, 0, 0, 0, 0.15, 0, 0, 0, 0] } }
  const back = readVrma(writeVrma(motion, FIGURE))
  assert.equal(back.duration, 1)
  near([back.hips.height], [0.9])
  near(back.hips.times, motion.hips.times)
  near(back.hips.values, motion.hips.values)
})

// The hips hang under a node of twice the size, as exporters write them.
const moved = keys => glb({
  asset: { version: '2.0' },
  extensions: { VRMC_vrm_animation: { specVersion: '1.0', humanoid: { humanBones: { hips: { node: 1 } } } } },
  nodes: [{ children: [1], scale: [2, 2, 2] }, { translation: [0, 0.45, 0] }],
  bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: 8 }, { buffer: 0, byteOffset: 8, byteLength: 24 }],
  accessors: [{ bufferView: 0, componentType: 5126, count: 2, type: 'SCALAR' }, { bufferView: 1, componentType: 5126, count: 2, type: 'VEC3' }],
  animations: [{ channels: [{ sampler: 0, target: { node: 1, path: 'translation' } }], samplers: [{ input: 0, output: 1 }] }],
}, new Float32Array([0, 1, ...keys]))

test('hips under a scaled node are read in meters', () => {
  const { hips, duration } = readVrma(moved([0, 0.45, 0, 0, 0.5, 0]))
  assert.equal(duration, 1)
  near([hips.height], [0.9])
  near(hips.times, [0, 1])
  near(hips.values, [0, 0, 0, 0, 0.1, 0])
})

test('a motion that keeps the hips still has no hips', () => {
  assert.equal(readVrma(moved([0, 0.45, 0, 0, 0.45, 0])).hips, undefined)
  assert.equal(readVrma(writeVrma({ duration: 1, bones: { head: { times: [0, 1], values: [0, 0, 0, 1, 0, 0, 0, 1] } } }, FIGURE)).hips, undefined)
})

test('a file that is not a VRM animation is refused', () => {
  assert.throws(() => readVrma(glb({ asset: { version: '2.0' } }, new Float32Array(1))), /VRMC_vrm_animation/)
  assert.throws(() => readVrma(new Uint8Array(10)), /VRMC_vrm_animation/)
})
