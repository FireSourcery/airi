// Opens binary glTF files, which .vrm, .vrma and the abilities' assets are: https://registry.khronos.org/glTF/specs/2.0/glTF-2.0.html
export const JSON_CHUNK = 0x4E4F534A, BIN_CHUNK = 0x004E4942, MAGIC = 0x46546C67

/** The JSON and the numbers of a binary glTF file. `what` names the kind of file in the refusal. */
export function openGlb(bytes, what = 'glTF') {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  if (bytes.byteLength < 20 || view.getUint32(0, true) !== MAGIC) throw new Error(`not a ${what} file`)
  const found = {}
  for (let at = 12; at + 8 <= bytes.byteLength;) {
    const size = view.getUint32(at, true)
    found[view.getUint32(at + 4, true)] = bytes.subarray(at + 8, at + 8 + size)
    at += 8 + size
  }
  return { json: JSON.parse(new TextDecoder().decode(found[JSON_CHUNK])), bin: found[BIN_CHUNK] }
}

// The number formats that glTF allows: bytes each, how to read one, and what one step is worth as a fraction.
const FORMATS = { 5126: [4, 'getFloat32', 1], 5120: [1, 'getInt8', 127], 5121: [1, 'getUint8', 255], 5122: [2, 'getInt16', 32767], 5123: [2, 'getUint16', 65535], 5125: [4, 'getUint32', 1] }
const WIDTHS = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 }

/** The numbers of one accessor, `width` to an item. Whole numbers become fractions only when `normalized`. */
export function accessor(json, bin, index, { normalized = json.accessors[index].normalized } = {}) {
  const { bufferView, byteOffset = 0, componentType, count, type } = json.accessors[index], source = json.bufferViews[bufferView]
  const [size, read, step] = FORMATS[componentType], width = WIDTHS[type], unit = normalized ? step : 1
  const view = new DataView(bin.buffer, bin.byteOffset, bin.byteLength), start = (source.byteOffset ?? 0) + byteOffset, stride = source.byteStride ?? size * width
  return { width, count, values: Array.from({ length: count * width }, (_, i) => view[read](start + Math.floor(i / width) * stride + i % width * size, true) / unit) }
}

/** The keys of one animation sampler: their times, and `width` numbers for each key. */
export function track(json, bin, { input, output, interpolation }, width) {
  const at = accessor(json, bin, input).values, raw = accessor(json, bin, output, { normalized: true }).values
  // A cubic spline stores a tangent on each side of every value. The values alone are close enough.
  const value = i => interpolation === 'CUBICSPLINE' ? raw.slice((i * 3 + 1) * width, (i * 3 + 2) * width) : raw.slice(i * width, (i + 1) * width)
  // A stepped track holds each value until the next key: there, the old and the new value share one moment.
  const keys = at.flatMap((time, i) => interpolation === 'STEP' && i > 0 ? [[time, i - 1], [time, i]] : [[time, i]])
  return { times: keys.map(([time]) => time), keys: keys.map(([, i]) => value(i)) }
}
