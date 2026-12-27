import assert from 'node:assert/strict'
import { test } from 'node:test'
import { accessor, openGlb } from '../extension/glb.mjs'
import { glb } from './glb.mjs'

test('accessor reads floats, unsigned int indices and plain bytes', () => {
  // Three floats, three unsigned ints, four bytes.
  const bytes = new Uint8Array(28), view = new DataView(bytes.buffer)
  ;[0.5, -1, 2].forEach((x, i) => view.setFloat32(i * 4, x, true))
  ;[0, 70000, 2].forEach((x, i) => view.setUint32(12 + i * 4, x, true))
  bytes.set([0, 1, 2, 255], 24)
  const { json, bin } = openGlb(glb({
    asset: { version: '2.0' },
    bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: 12 }, { buffer: 0, byteOffset: 12, byteLength: 12 }, { buffer: 0, byteOffset: 24, byteLength: 4 }],
    accessors: [{ bufferView: 0, componentType: 5126, count: 1, type: 'VEC3' }, { bufferView: 1, componentType: 5125, count: 3, type: 'SCALAR' }, { bufferView: 2, componentType: 5121, count: 1, type: 'VEC4' }],
  }, bytes))
  assert.deepEqual(accessor(json, bin, 0), { width: 3, count: 1, values: [0.5, -1, 2] })
  assert.deepEqual(accessor(json, bin, 1), { width: 1, count: 3, values: [0, 70000, 2] })
  assert.deepEqual(accessor(json, bin, 2).values, [0, 1, 2, 255])
  assert.deepEqual(accessor(json, bin, 2, { normalized: true }).values, [0, 1 / 255, 2 / 255, 1])
})

test('an accessor that says it is normalized is read as fractions', () => {
  const { json, bin } = openGlb(glb({
    asset: { version: '2.0' },
    bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: 4 }],
    accessors: [{ bufferView: 0, componentType: 5121, count: 2, type: 'VEC2', normalized: true }],
  }, new Uint8Array([255, 0, 0, 255])))
  assert.deepEqual(accessor(json, bin, 0), { width: 2, count: 2, values: [1, 0, 0, 1] })
})

test('a file that is not binary glTF is refused', () => {
  assert.throws(() => openGlb(new Uint8Array(10)), /not a glTF file/)
  assert.throws(() => openGlb(new Uint8Array(10), 'wing'), /not a wing file/)
})
