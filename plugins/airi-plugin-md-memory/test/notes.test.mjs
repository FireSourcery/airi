// Run: node --test
import assert from 'node:assert/strict'
import { cp, mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, test } from 'node:test'
import { pathToFileURL } from 'node:url'
import { loadConfig, openNotes } from '../extension/notes.mjs'

let base, root, notes
const get = path => readFile(join(root, path), 'utf8')

beforeEach(async () => {
  base = await mkdtemp(join(tmpdir(), 'airi-plugin-md-memory-'))
  root = join(base, 'home')
  await mkdir(join(root, 'vault/wiki/concepts'), { recursive: true })
  await mkdir(join(root, 'vault/raw'), { recursive: true })
  await mkdir(join(root, '.git'))
  await mkdir(join(base, 'home-other'))
  await writeFile(join(base, 'secret.md'), 'secret')
  await writeFile(join(base, 'home-other/a.md'), 'other')
  await writeFile(join(root, '.git/config.md'), 'git')
  await writeFile(join(root, 'SOUL.md'), 'Be kind.\n<!-- for people -->\n')
  await writeFile(join(root, 'vault/raw/me.md'), 'Likes trains')
  await writeFile(join(root, 'vault/MEMORY.md'), '---\ntype: index\n---\n\n# Memory\n\n## Topics\n\n## To Do\n\n- Call Sam\n')
  await writeFile(join(root, 'airi-md-memory.json'), JSON.stringify({ root: '.', instructions: ['SOUL.md', 'vault/MEMORY.md', 'gone.md'], writable: ['vault/MEMORY.md', 'vault/wiki'] }))
  notes = await openNotes(await loadConfig(join(root, 'airi-md-memory.json')))
})
afterEach(() => rm(base, { recursive: true, force: true }))

test('creates, reads, adds, edits and finds a note', async () => {
  const path = 'vault/wiki/concepts/Tea.md'
  await notes.create({ path, text: '- 2026-12-22: Likes green tea.' })
  await notes.add({ path, text: '- 2026-12-23: Drinks it cold.' })
  await notes.edit({ path, old_text: 'cold', new_text: 'hot, $& and all' })
  assert.equal((await notes.read({ path })).text, '- 2026-12-22: Likes green tea.\n- 2026-12-23: Drinks it hot, $& and all.\n')
  assert.deepEqual((await notes.search({ query: 'GREEN tea' })).results.map(r => r.path), [path])
  assert.ok((await notes.list({ folder: 'vault/wiki' })).notes.includes(path))
  assert.ok(!(await notes.list({ folder: null })).notes.some(n => n.includes('.git')))
})

test('adds under a heading, and leaves the other sections alone', async () => {
  await notes.add({ path: 'vault/MEMORY.md', heading: '## topics', text: '- [[Tea]]: green' })
  await notes.add({ path: 'vault/MEMORY.md', heading: 'Topics', text: '- [[Rust]]: learning' })
  assert.equal(await get('vault/MEMORY.md'), '---\ntype: index\n---\n\n# Memory\n\n## Topics\n\n- [[Tea]]: green\n- [[Rust]]: learning\n\n## To Do\n\n- Call Sam\n')
  await assert.rejects(notes.add({ path: 'vault/MEMORY.md', heading: 'Nope', text: 'x' }), /Topics; To Do/)
})

test('keeps Windows line endings', async () => {
  await writeFile(join(root, 'vault/wiki/w.md'), 'one\r\ntwo\r\n')
  await notes.edit({ path: 'vault/wiki/w.md', old_text: 'one\ntwo', new_text: 'one\n2' })
  assert.equal(await get('vault/wiki/w.md'), 'one\r\n2\r\n')
})

test('loses no change when calls overlap', async () => {
  await notes.create({ path: 'vault/wiki/n.md', text: '- start' })
  await Promise.all(Array.from({ length: 25 }, (_, i) => notes.add({ path: 'vault/wiki/n.md', text: `- line ${i}` })))
  assert.equal((await get('vault/wiki/n.md')).trim().split('\n').length, 26)
  assert.ok(!(await readdir(join(root, 'vault/wiki'))).some(name => name.endsWith('.tmp')))
})

test('never overwrites, empties or guesses', async () => {
  await notes.create({ path: 'vault/wiki/a.md', text: 'same same' })
  await assert.rejects(notes.create({ path: 'vault/wiki/a.md', text: 'new' }), /already exists/)
  await assert.rejects(notes.edit({ path: 'vault/wiki/a.md', old_text: 'same', new_text: 'x' }), /2 times/)
  await assert.rejects(notes.edit({ path: 'vault/wiki/a.md', old_text: 'gone', new_text: 'x' }), /not in/)
  await assert.rejects(notes.edit({ path: 'vault/wiki/a.md', old_text: 'same same\n', new_text: '' }), /empty/)
  assert.equal(await get('vault/wiki/a.md'), 'same same\n')
})

test('refuses to write outside the writable paths', async () => {
  for (const path of ['SOUL.md', 'airi-md-memory.json', 'new.md', 'vault/raw/me.md', 'vault/raw/x.md', 'vault/SCHEMA.md', 'vault/wiki/../raw/x.md', 'vault/wiki/run.ps1', 'vault/wiki', 'vault/wikis/x.md', 'vault/MEMORY.md/x.md', '../secret.md']) {
    await assert.rejects(notes.create({ path, text: 'x' }), undefined, path)
    await assert.rejects(notes.edit({ path, old_text: 'Be kind', new_text: 'x' }), undefined, path)
  }
  assert.match(await get('SOUL.md'), /Be kind/)
})

test('refuses to read outside the folder', async () => {
  for (const path of ['../secret.md', join(base, 'secret.md'), '../home-other/a.md', '.git/config.md', 'vault/../../secret.md', 'SOUL.md::$DATA', 'SOUL.md.', '\\\\server\\share\\a.md', '', null])
    await assert.rejects(notes.read({ path }), undefined, String(path))
})

test('follows no link out of the folder', async () => {
  await symlink(base, join(root, 'vault/wiki/link'), 'junction')
  await assert.rejects(notes.read({ path: 'vault/wiki/link/secret.md' }), /Outside/)
  await assert.rejects(notes.create({ path: 'vault/wiki/link/x.md', text: 'x' }), /Read only/)
  await symlink(join(root, 'vault/raw'), join(root, 'vault/wiki/raw'), 'junction')
  await assert.rejects(notes.create({ path: 'vault/wiki/raw/x.md', text: 'x' }), /Read only/)
  assert.deepEqual((await notes.search({ query: 'secret' })).results, [])
})

test('reads a reference folder in its place, and changes nothing in it', async () => {
  const meta = join(base, 'Meta')
  await mkdir(join(meta, 'Templates'), { recursive: true })
  await mkdir(join(meta, '.git'))
  await writeFile(join(meta, 'Templates/Concept.md'), 'live template')
  await writeFile(join(meta, '.git/config.md'), 'git')
  await mkdir(join(root, 'vault/Meta/Templates'), { recursive: true })
  await writeFile(join(root, 'vault/Meta/Templates/Concept.md'), 'stale template')
  await writeFile(join(root, 'airi-md-memory.json'), JSON.stringify({ writable: ['vault'], reference: { 'vault/Meta': '../Meta', 'gone': '../nowhere' } }))
  notes = await openNotes(await loadConfig(join(root, 'airi-md-memory.json')))
  const path = 'vault/Meta/Templates/Concept.md'
  assert.deepEqual(notes.references, ['vault/Meta'])
  assert.deepEqual(await notes.read({ path }), { path, text: 'live template' })
  assert.equal((await notes.read({ path: join(meta, 'Templates/Concept.md') })).path, path)
  assert.deepEqual((await notes.search({ query: 'template', folder: 'vault/Meta' })).results, [{ path, line: 'live template' }])
  assert.deepEqual((await notes.search({ query: 'template' })).results, [])
  assert.deepEqual((await notes.list({ folder: 'vault/Meta' })).notes, [path])
  for (const target of [path, join(meta, 'Templates/Concept.md'), 'vault/wiki/../Meta/Templates/Concept.md', 'VAULT/meta/Templates/Concept.md'])
    await assert.rejects(notes.edit({ path: target, old_text: 'template', new_text: 'x' }), /Read only/, target)
  await assert.rejects(notes.create({ path: 'vault/Meta/new.md', text: 'x' }), /Read only/)
  for (const bad of ['vault/Meta/.git/config.md', 'vault/Meta/../../../secret.md', join(meta, '..', 'secret.md')])
    await assert.rejects(notes.read({ path: bad }), undefined, bad)
  await symlink(base, join(meta, 'link'), 'junction')
  await assert.rejects(notes.read({ path: 'vault/Meta/link/secret.md' }), /Outside/)
  assert.equal(await readFile(join(meta, 'Templates/Concept.md'), 'utf8'), 'live template')
})

test('sends the newest dated notes after the instructions, cut to fit', async () => {
  await mkdir(join(root, 'vault/wiki/daily'))
  const day = (name, text) => writeFile(join(root, 'vault/wiki/daily', name), `---\ntype: daily\n---\n\n${text}\n`)
  await day('2026-12-20.md', 'oldest day')
  await day('2026-12-21.md', `first line ${'x'.repeat(9000)} last line`)
  await day('2026-12-22.md', 'newest day')
  await day('ideas.md', 'undated')
  const open = config => openNotes({ root, writable: [], instructions: ['SOUL.md'], ...config })
  const text = await (await open({ recent: { folder: 'vault/wiki/daily', count: 2 } })).instructions()
  assert.doesNotMatch(text, /oldest day|undated|first line|type: daily/)
  assert.match(text, /<\/file>[\s\S]*2026-12-21\.md[\s\S]*beginning is left out[\s\S]*last line[\s\S]*2026-12-22\.md[\s\S]*newest day/)
  await writeFile(join(root, 'long.md'), 'y'.repeat(39_000))
  const full = await (await open({ instructions: ['long.md'], recent: { folder: 'vault/wiki/daily', count: 2 } })).instructions()
  assert.ok(full.length <= 40_000)
  assert.match(full, /newest day/)
  assert.doesNotMatch(full, /last line/)
  assert.match(await (await open({ recent: { folder: 'vault/none', count: 2 } })).instructions(), /Be kind/)
})

test('leaves skipped folders out until one is named', async () => {
  notes = await openNotes({ root, instructions: [], writable: [], skip: ['vault/raw'] })
  assert.deepEqual(notes.leftOut, ['vault/raw'])
  assert.deepEqual((await notes.search({ query: 'trains' })).results, [])
  assert.deepEqual((await notes.search({ query: 'trains', folder: 'vault' })).results, [])
  assert.ok(!(await notes.list({ folder: null })).notes.includes('vault/raw/me.md'))
  assert.equal((await notes.search({ query: 'trains', folder: 'vault/raw' })).results.length, 1)
  assert.equal((await notes.read({ path: 'vault/raw/me.md' })).text, 'Likes trains')
})

test('reads, lists and finds source code, and changes none of it', async () => {
  const code = join(base, 'code')
  await mkdir(join(code, 'src'), { recursive: true })
  await writeFile(join(code, 'src/Motor.C'), 'void foc_update(void) {}\n')
  await writeFile(join(code, 'Makefile'), 'all: foc_update\n')
  await writeFile(join(code, 'server.pem'), 'foc_update')
  await writeFile(join(code, 'motor.hex'), 'foc_update')
  await writeFile(join(root, 'vault/wiki/tool.py'), 'print(1)\n')
  notes = await openNotes({ root, instructions: [], writable: ['vault/wiki'], reference: { Firmware: code } })
  const found = ['Firmware/Makefile', 'Firmware/src/Motor.C']
  assert.deepEqual((await notes.list({ folder: 'Firmware' })).notes, found)
  assert.deepEqual((await notes.search({ query: 'foc_update', folder: 'Firmware' })).results.map(r => r.path), found)
  assert.equal((await notes.read({ path: 'Firmware/src/Motor.C' })).text, 'void foc_update(void) {}\n')
  for (const path of ['Firmware/server.pem', 'Firmware/motor.hex'])
    await assert.rejects(notes.read({ path }), /Not a text or source code file/, path)
  await assert.rejects(notes.edit({ path: 'vault/wiki/tool.py', old_text: '1', new_text: '2' }), /end the name in \.md/)
  await assert.rejects(notes.edit({ path: 'Firmware/src/Motor.C', old_text: 'void', new_text: 'int' }), /Read only/)
})

test('leaves skipped folders of a reference folder out until one is named', async () => {
  const code = join(base, 'code')
  await mkdir(join(code, 'src'), { recursive: true })
  await mkdir(join(code, 'External/sdk'), { recursive: true })
  await writeFile(join(code, 'src/main.c'), 'int main(void)')
  await writeFile(join(code, 'External/sdk/main.c'), 'int main(void)')
  notes = await openNotes({ root, instructions: [], writable: [], reference: { Firmware: code }, skip: ['Firmware/External'] })
  assert.deepEqual(notes.leftOut, ['Firmware', 'Firmware/External'])
  assert.deepEqual((await notes.list({ folder: 'Firmware' })).notes, ['Firmware/src/main.c'])
  assert.deepEqual((await notes.search({ query: 'main', folder: 'Firmware' })).results.map(r => r.path), ['Firmware/src/main.c'])
  assert.deepEqual((await notes.list({ folder: 'Firmware/External' })).notes, ['Firmware/External/sdk/main.c'])
})

test('reads a dot folder in `unhide` once it is named, and no other', async () => {
  const code = join(base, 'code')
  for (const folder of ['src', '.claude/memory', '.claude/worktrees/copy', '.claude/.git', '.vscode'])
    await mkdir(join(code, folder), { recursive: true })
  await writeFile(join(code, 'src/main.c'), 'torque')
  await writeFile(join(code, '.claude/memory/a.md'), 'torque')
  await writeFile(join(code, '.claude/worktrees/copy/main.c'), 'torque')
  await writeFile(join(code, '.claude/.git/config.md'), 'torque')
  await writeFile(join(code, '.vscode/settings.json'), 'torque')
  const config = { root, instructions: [], writable: [], reference: { Firmware: code }, skip: ['Firmware/.claude/worktrees'] }
  await assert.rejects((await openNotes(config)).read({ path: 'Firmware/.claude/memory/a.md' }), /not allowed/)
  notes = await openNotes({ ...config, unhide: ['Firmware/.claude'] })
  const path = 'Firmware/.claude/memory/a.md'
  assert.deepEqual(await notes.read({ path }), { path, text: 'torque' })
  assert.deepEqual((await notes.list({ folder: 'Firmware/.claude' })).notes, [path])
  assert.deepEqual((await notes.search({ query: 'torque', folder: 'Firmware' })).results.map(r => r.path), ['Firmware/src/main.c'])
  assert.ok(notes.leftOut.includes('Firmware/.claude'))
  for (const hidden of ['Firmware/.claude/.git/config.md', 'Firmware/.vscode/settings.json', '.git/config.md'])
    await assert.rejects(notes.read({ path: hidden }), /not allowed/, hidden)
})

test('never writes in a dot folder', async () => {
  await mkdir(join(root, 'vault/.claude'))
  await writeFile(join(root, 'vault/.claude/CLAUDE.md'), 'rules')
  notes = await openNotes({ root, instructions: [], writable: ['vault'], unhide: ['vault/.claude'] })
  assert.equal((await notes.read({ path: 'vault/.claude/CLAUDE.md' })).text, 'rules')
  await assert.rejects(notes.edit({ path: 'vault/.claude/CLAUDE.md', old_text: 'rules', new_text: 'x' }), /Read only/)
  await assert.rejects(notes.create({ path: 'vault/.claude/new.md', text: 'x' }), /Read only/)
})

test('takes `unhide` from the config file', async () => {
  const file = join(root, 'airi-md-memory.json')
  await writeFile(file, JSON.stringify({ unhide: ['Firmware/.claude'] }))
  assert.deepEqual((await loadConfig(file)).unhide, ['Firmware/.claude'])
  await writeFile(file, JSON.stringify({ unhide: '.claude' }))
  await assert.rejects(loadConfig(file), /"unhide".*must be a list/)
})

test('leaves skipped folders out when the case of a name differs', { skip: process.platform !== 'win32' }, async () => {
  notes = await openNotes({ root, instructions: [], writable: [], skip: ['vault/raw'] })
  assert.deepEqual((await notes.search({ query: 'trains', folder: 'VAULT' })).results, [])
})

test('rejects a config that makes everything writable', async () => {
  await assert.rejects(openNotes({ root, instructions: [], writable: ['.'] }), /not the folder itself/)
  await assert.rejects(openNotes({ root, instructions: [], writable: ['..'] }), /inside/)
})

test('the extension registers its instructions and tools, and answers a refusal', async () => {
  const copy = join(base, 'extension')
  await cp(new URL('../extension', import.meta.url), copy, { recursive: true })
  await writeFile(join(copy, 'instance.json'), JSON.stringify({ config: join(root, 'airi-md-memory.json') }))
  const { default: extension } = await import(pathToFileURL(join(copy, 'index.mjs')).href)
  const prompts = []; const tools = new Map()
  const kit = { registerToolsetPrompt: async p => prompts.push(p), registerTool: async t => tools.set(t.id, t) }
  await extension.setup({ kits: { use: async (ref) => { assert.equal(ref.id, 'kit.tool'); return kit } } })
  const { content } = prompts[0].prompt
  assert.match(content, /Be kind\./); assert.match(content, /Call Sam/); assert.match(content, /gone\.md.*Could not be read/)
  assert.doesNotMatch(content, /for people|type: index/)
  assert.equal(tools.size, 6)
  const refused = await tools.get('edit_note').execute({ path: 'SOUL.md', old_text: 'Be kind.', new_text: '' })
  assert.match(refused.error, /Read only/); assert.match(refused.now, /^\d{4}-\d\d-\d\d \d\d:\d\d$/)
  assert.match((await tools.get('read_note').execute({ path: 'SOUL.md', start: null })).text, /Be kind/)
})
