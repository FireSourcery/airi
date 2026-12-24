// Reads and writes VRM Animation files (.vrma): https://github.com/vrm-c/vrm-specification, VRMC_vrm_animation-1.0.
// A motion is { duration, bones: { [human bone]: { times, values } } }. The values are quaternions x, y, z, w as
// turns away from the T-pose in the model's own axes, which is how three-vrm's normalized bones count.
const KIND = 'VRMC_vrm_animation'
const JSON_CHUNK = 0x4E4F534A, BIN_CHUNK = 0x004E4942, MAGIC = 0x46546C67

const times = ([ax, ay, az, aw], [bx, by, bz, bw]) => [
  aw * bx + ax * bw + ay * bz - az * by,
  aw * by - ax * bz + ay * bw + az * bx,
  aw * bz + ax * by - ay * bx + az * bw,
  aw * bw - ax * bx - ay * by - az * bz,
]
const inverse = ([x, y, z, w]) => [-x, -y, -z, w]

/** The JSON and the numbers of a binary glTF file, which .vrm and .vrma files are. */
export function openGlb(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  if (bytes.byteLength < 20 || view.getUint32(0, true) !== MAGIC) throw new Error(`not a ${KIND} file`)
  const found = {}
  for (let at = 12; at + 8 <= bytes.byteLength;) {
    const size = view.getUint32(at, true)
    found[view.getUint32(at + 4, true)] = bytes.subarray(at + 8, at + 8 + size)
    at += 8 + size
  }
  return { json: JSON.parse(new TextDecoder().decode(found[JSON_CHUNK])), bin: found[BIN_CHUNK] }
}

// The number formats that glTF allows for rotations, and what one step of each is worth.
const FORMATS = { 5126: [4, 'getFloat32', 1], 5120: [1, 'getInt8', 127], 5121: [1, 'getUint8', 255], 5122: [2, 'getInt16', 32767], 5123: [2, 'getUint16', 65535] }

function numbers(json, bin, index) {
  const accessor = json.accessors[index], source = json.bufferViews[accessor.bufferView]
  const [size, read, unit] = FORMATS[accessor.componentType], width = accessor.type === 'VEC4' ? 4 : 1
  const view = new DataView(bin.buffer, bin.byteOffset, bin.byteLength), start = (source.byteOffset ?? 0) + (accessor.byteOffset ?? 0), stride = source.byteStride ?? size * width
  return Array.from({ length: accessor.count * width }, (_, i) => view[read](start + Math.floor(i / width) * stride + i % width * size, true) / unit)
}

/** Reads a .vrma file. Hip movement, faces and gaze in it are left out. */
export function readVrma(bytes) {
  const { json, bin } = openGlb(bytes), human = json.extensions?.[KIND]?.humanoid?.humanBones
  if (!human) throw new Error(`not a ${KIND} file`)
  const parent = new Map(json.nodes.flatMap((node, i) => (node.children ?? []).map(child => [child, i])))
  const rest = i => i === undefined ? [0, 0, 0, 1] : times(rest(parent.get(i)), json.nodes[i].rotation ?? [0, 0, 0, 1])
  const names = new Map(Object.entries(human).map(([name, { node }]) => [node, name])), animation = json.animations?.[0], motion = { duration: 0, bones: {} }
  for (const { sampler, target } of animation?.channels ?? []) {
    if (target.path !== 'rotation' || !names.has(target.node)) continue
    const { input, output, interpolation } = animation.samplers[sampler], at = numbers(json, bin, input), raw = numbers(json, bin, output)
    const before = rest(parent.get(target.node)), after = inverse(rest(target.node))
    // A cubic spline stores a tangent on each side of every value. The values alone are close enough.
    const value = i => interpolation === 'CUBICSPLINE' ? raw.slice(i * 12 + 4, i * 12 + 8) : raw.slice(i * 4, i * 4 + 4)
    // A stepped track holds each value until the next key: there, the old and the new value share one moment.
    const keys = at.flatMap((time, i) => interpolation === 'STEP' && i > 0 ? [[time, i - 1], [time, i]] : [[time, i]])
    motion.bones[names.get(target.node)] = { times: keys.map(([time]) => time), values: keys.flatMap(([, i]) => times(times(before, value(i)), after)) }
    motion.duration = Math.max(motion.duration, at.at(-1))
  }
  return motion
}

/** Writes a motion for a skeleton in its T-pose: bones is [{ name, parent, position from the parent }]. */
export function writeVrma(motion, bones) {
  const index = new Map(bones.map(({ name }, i) => [name, i])), parts = [], json = {
    asset: { version: '2.0', generator: 'airi-plugin-vrm-gestures' },
    extensionsUsed: [KIND],
    extensions: { [KIND]: { specVersion: '1.0', humanoid: { humanBones: Object.fromEntries(bones.map(({ name }, i) => [name, { node: i }])) } } },
    scene: 0,
    scenes: [{ nodes: bones.flatMap(({ parent }, i) => parent === null ? [i] : []) }],
    nodes: bones.map(({ name, position }) => {
      const children = bones.flatMap(({ parent }, i) => parent === name ? [i] : [])
      return { name, translation: position, ...(children.length && { children }) }
    }),
    accessors: [], bufferViews: [], animations: [{ channels: [], samplers: [] }],
  }
  let offset = 0
  const add = (list, type) => {
    const data = new Uint8Array(new Float32Array(list).buffer)
    json.bufferViews.push({ buffer: 0, byteOffset: offset, byteLength: data.length })
    json.accessors.push({ bufferView: json.bufferViews.length - 1, componentType: 5126, count: list.length / (type === 'VEC4' ? 4 : 1), type, ...(type === 'SCALAR' && { min: [Math.fround(list[0])], max: [Math.fround(list.at(-1))] }) })
    parts.push(data)
    offset += data.length
    return json.accessors.length - 1
  }
  const [{ channels, samplers }] = json.animations
  for (const [name, track] of Object.entries(motion.bones)) {
    samplers.push({ input: add(track.times, 'SCALAR'), output: add(track.values, 'VEC4'), interpolation: 'LINEAR' })
    channels.push({ sampler: samplers.length - 1, target: { node: index.get(name), path: 'rotation' } })
  }
  json.buffers = [{ byteLength: offset }]
  const text = new TextEncoder().encode(JSON.stringify(json)), room = Math.ceil(text.length / 4) * 4, file = new Uint8Array(28 + room + offset), view = new DataView(file.buffer)
  ;[MAGIC, 2, file.length, room, JSON_CHUNK].forEach((n, i) => view.setUint32(i * 4, n, true))
  file.fill(0x20, 20, 20 + room).set(text, 20)
  view.setUint32(20 + room, offset, true)
  view.setUint32(24 + room, BIN_CHUNK, true)
  let at = 28 + room
  for (const part of parts) { file.set(part, at); at += part.length }
  return file
}
