import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { readAsset } from '../extension/asset.mjs'
import { PNG, strip } from './strip.mjs'

const s = Math.SQRT1_2
const near = (actual, expected, within = 1e-6) => {
  assert.equal(actual.length, expected.length)
  actual.forEach((x, i) => assert.ok(Math.abs(x - expected[i]) <= within, `value ${i}: ${x}, not ${expected[i]}`))
}

test('reads a skinned mesh as plain numbers', () => {
  const { meshes: [mesh, ...more] } = readAsset(strip())
  assert.equal(more.length, 0)
  assert.equal(mesh.material, 'core')
  assert.deepEqual(mesh.positions, [0, 0, 0, 0, 1, 0, 0, 2, 0])
  assert.deepEqual(mesh.uvs, [0, 0, 0.5, 0, 1, 1])
  assert.deepEqual(mesh.indices, [0, 1, 2])
  assert.equal(mesh.joints.length, 12)
  assert.deepEqual(mesh.weights, [1, 0, 0, 0, 1, 0, 0, 0, 0.5, 0.5, 0, 0])
})

test('reads bones parents first, with their rest pose', () => {
  const { bones, meshes: [{ joints }] } = readAsset(strip())
  assert.deepEqual(bones, [
    { name: 'root', parent: null, position: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] },
    { name: 'tip', parent: 'root', position: [0, 1, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] },
  ])
  // The first corner hangs on the root, the second on the tip, the third on both.
  assert.deepEqual([joints[0], joints[4], joints[8], joints[9]], [0, 1, 1, 0])
})

test('reads each clip by name, with its tracks by bone', () => {
  const { clips } = readAsset(strip())
  assert.deepEqual(Object.keys(clips), ['open'])
  assert.equal(clips.open.duration, 0.5)
  assert.deepEqual(Object.keys(clips.open.bones), ['tip'])
  assert.deepEqual(clips.open.bones.tip.rotation.times, [0, 0.5])
  near(clips.open.bones.tip.rotation.values, [0, 0, 0, 1, 0, 0, s, s])
})

test('reads an image as base64 under the role its material gives it', () => {
  const { materials, images } = readAsset(strip())
  assert.deepEqual(materials, { core: { shape: 'shape' } })
  assert.equal(images.shape.mime, 'image/png')
  assert.deepEqual(Buffer.from(images.shape.base64, 'base64'), PNG)
})

test('an asset survives JSON', () => {
  const asset = readAsset(strip())
  assert.deepEqual(JSON.parse(JSON.stringify(asset)), asset)
})

test('a file that is not glTF is refused', () => {
  assert.throws(() => readAsset(new Uint8Array(10)), /not a glTF asset/)
})

test('an armature with a transform of its own is refused', () => {
  assert.throws(() => readAsset(strip({ rotation: [0, 0, s, s] })), /transform of its own/)
  assert.throws(() => readAsset(strip({ translation: [0, 1, 0] })), /transform of its own/)
})

test('Blender builds an asset that the reader reads', { skip: !process.env.BLENDER && 'BLENDER is not set' }, () => {
  const folder = mkdtempSync(join(tmpdir(), 'asset-')), out = join(folder, 'strip.glb'), here = file => fileURLToPath(new URL(file, import.meta.url))
  try {
    const said = execFileSync(process.env.BLENDER, ['-b', '--factory-startup', '--python-exit-code', '1', '-P', here('../tools/build_asset.py'), '--', '--shape', here('./fixtures/strip.py'), '--out', out, '--set', 'length=2'], { encoding: 'utf8', timeout: 180_000 })
    assert.match(said, /strip\.glb: 1 mesh, 2 bones, open 0\.5 s/)
    const asset = readAsset(readFileSync(out))
    assert.deepEqual(asset.bones.map(bone => [bone.name, bone.parent]), [['root', null], ['tip', 'root']])
    near([asset.clips.open.duration], [0.5], 1e-4)
    assert.ok(asset.clips.open.bones.tip.rotation.times.length >= 2)
    assert.deepEqual(asset.materials, { core: { shape: 'shape', noise: 'noise' } })
    assert.equal(asset.images.shape.mime, 'image/png')
    // The strip runs along her left, which is x in Blender and in glTF, as long as --set said.
    const xs = asset.meshes[0].positions.filter((_, i) => i % 3 === 0)
    near([Math.min(...xs), Math.max(...xs)], [0, 2], 1e-5)
    assert.equal(asset.meshes[0].joints.length / 4, asset.meshes[0].positions.length / 3)
    assert.equal(existsSync(here('./fixtures/__pycache__')), false, 'the runner leaves nothing beside the shape')
  }
  finally {
    rmSync(folder, { recursive: true, force: true })
  }
})
