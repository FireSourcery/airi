// The smallest asset with every part in it, for tests.
import { glb } from './glb.mjs'

export const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64')
const s = Math.SQRT1_2
const WIDTH = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 }, KIND = new Map([[Float32Array, 5126], [Uint16Array, 5123], [Uint8Array, 5121]])

// One triangle on two bones, with a clip that turns the second bone and a picture on its material.
// The skin lists the child before its parent, as a file may.
export function strip(armature = {}) {
  const parts = [], bufferViews = [], accessors = []
  let size = 0
  const view = (bytes) => {
    bufferViews.push({ buffer: 0, byteOffset: size, byteLength: bytes.length })
    parts.push(bytes, new Uint8Array((4 - bytes.length % 4) % 4))
    size += Math.ceil(bytes.length / 4) * 4
    return bufferViews.length - 1
  }
  const add = (array, type) => accessors.push({ bufferView: view(new Uint8Array(array.buffer)), componentType: KIND.get(array.constructor), count: array.length / WIDTH[type], type }) - 1
  const json = {
    asset: { version: '2.0' },
    nodes: [{ name: 'Armature', children: [1, 3], ...armature }, { name: 'root', children: [2] }, { name: 'tip', translation: [0, 1, 0], rotation: [0, 0, 0, 1] }, { name: 'Strip', mesh: 0, skin: 0 }],
    skins: [{ joints: [2, 1] }],
    meshes: [{ primitives: [{
      attributes: {
        POSITION: add(new Float32Array([0, 0, 0, 0, 1, 0, 0, 2, 0]), 'VEC3'),
        TEXCOORD_0: add(new Float32Array([0, 0, 0.5, 0, 1, 1]), 'VEC2'),
        JOINTS_0: add(new Uint8Array([1, 0, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0]), 'VEC4'),
        WEIGHTS_0: add(new Float32Array([1, 0, 0, 0, 1, 0, 0, 0, 0.5, 0.5, 0, 0]), 'VEC4'),
      },
      indices: add(new Uint16Array([0, 1, 2]), 'SCALAR'),
      material: 0,
    }] }],
    materials: [{ name: 'core', pbrMetallicRoughness: { baseColorTexture: { index: 0 } } }],
    textures: [{ source: 0 }],
    animations: [{ name: 'open', channels: [{ sampler: 0, target: { node: 2, path: 'rotation' } }], samplers: [{ input: add(new Float32Array([0, 0.5]), 'SCALAR'), output: add(new Float32Array([0, 0, 0, 1, 0, 0, s, s]), 'VEC4') }] }],
    bufferViews, accessors,
  }
  json.images = [{ name: 'shape', mimeType: 'image/png', bufferView: view(new Uint8Array(PNG)) }]
  return glb(json, new Uint8Array(Buffer.concat(parts)))
}
