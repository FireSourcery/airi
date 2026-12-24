// A binary glTF file from its JSON and its numbers, for tests that need a file the writer would not make.
export function glb(json, numbers) {
  const bin = Buffer.from(numbers.buffer), text = Buffer.from(JSON.stringify({ ...json, buffers: [{ byteLength: bin.length }] }))
  const pad = Buffer.alloc((4 - text.length % 4) % 4, ' '), body = Buffer.concat([text, pad]), word = (...n) => Buffer.from(new Uint32Array(n).buffer)
  return new Uint8Array(Buffer.concat([word(0x46546C67, 2, 28 + body.length + bin.length, body.length, 0x4E4F534A), body, word(bin.length, 0x004E4942), bin]))
}
