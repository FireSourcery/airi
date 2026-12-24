import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { openLog } from '../extension/log.mjs'

test('every line lands in the file with its time, and a new start begins afresh', async (t) => {
  const folder = await mkdtemp(join(tmpdir(), 'airi-plugin-vrm-gestures-')), file = join(folder, 'logs', 'airi-vrm-gestures.log')
  t.after(() => rm(folder, { recursive: true }))
  openLog(file)('from the last start')
  const log = openLog(file)
  log('8 motions')
  log('gestures are off')
  const lines = (await readFile(file, 'utf8')).trimEnd().split('\n')
  assert.equal(lines.length, 2)
  assert.match(lines[0], /^\d{4}-\d\d-\d\dT[\d:.]+Z 8 motions$/)
  assert.match(lines[1], / gestures are off$/)
})

test('a log that cannot be written does no harm', async (t) => {
  const folder = await mkdtemp(join(tmpdir(), 'airi-plugin-vrm-gestures-'))
  t.after(() => rm(folder, { recursive: true }))
  await writeFile(join(folder, 'logs'), 'a file where the folder should be')
  assert.doesNotThrow(() => openLog(join(folder, 'logs', 'airi-vrm-gestures.log'))('a line'))
})
