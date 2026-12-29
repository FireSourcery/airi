// The notes folder: which paths a character may read and write, and the operations on them.
// Every path from the model is checked here, on its text and again on the real path behind links.
import { randomUUID } from 'node:crypto'
import { mkdir, readdir, readFile, realpath, rename, rm, stat, writeFile } from 'node:fs/promises'
import { basename, dirname, extname, isAbsolute, join, relative, resolve, sep } from 'node:path'

// An allow list, so binaries and key files such as .pem stay unreadable.
const READABLE = new Set(`
  md txt base json
  c h cc cpp cxx hh hpp hxx ino s asm ld lds icf scf svd
  js mjs cjs jsx ts mts cts tsx vue svelte astro html css scss less
  py pyi rb lua pl r jl m php sql graphql proto
  java kt kts groovy gradle scala cs fs vb go rs zig swift dart ex exs erl hs ml clj
  glsl vert frag hlsl wgsl v sv vhd vhdl
  sh bash zsh ps1 psm1 bat cmd cmake mk toml yaml yml xml ini cfg
  makefile dockerfile
`.trim().split(/\s+/))
const MAX_READ_CHARS = 40_000
const MAX_WRITE_CHARS = 100_000
const MAX_INSTRUCTION_CHARS = 40_000
const MAX_RECENT_CHARS = 8_000
const MAX_RESULTS = 40
const MAX_SEARCH_BYTES = 2_000_000

const inside = (base, path) => {
  const rel = relative(base, path)
  return rel === '' || (!isAbsolute(rel) && rel !== '..' && !rel.startsWith(`..${sep}`))
}
const isMissing = error => error?.code === 'ENOENT' || error?.code === 'ENOTDIR'
/** By the extension, or by the whole name when there is none, such as Makefile. */
const isReadable = path => READABLE.has((extname(path).slice(1) || basename(path)).toLowerCase())
const isSame = (one, other) => relative(one, other) === ''
const toLf = text => text.replace(/^\uFEFF/, '').replaceAll('\r\n', '\n')

/** Reads the instance's config. Relative paths in it start at the config file's own folder. */
export async function loadConfig(file) {
  const raw = JSON.parse(toLf(await readFile(file, 'utf8')))
  const list = (key) => {
    const value = raw[key] ?? []
    if (!Array.isArray(value) || value.some(item => typeof item !== 'string' || !item.trim()))
      throw new Error(`"${key}" in ${file} must be a list of paths.`)
    return value
  }
  const reference = raw.reference ?? {}
  if (typeof reference !== 'object' || reference === null || Array.isArray(reference) || Object.values(reference).some(value => typeof value !== 'string' || !value.trim()))
    throw new Error(`"reference" in ${file} must map a name to a folder.`)
  const recent = raw.recent ?? null
  if (recent !== null && (typeof recent.folder !== 'string' || !recent.folder.trim() || !Number.isInteger(recent.count) || recent.count < 1))
    throw new Error(`"recent" in ${file} needs a folder and a count of 1 or more.`)
  return {
    root: resolve(dirname(file), raw.root ?? '.'),
    instructions: list('instructions'),
    writable: list('writable'),
    skip: list('skip'),
    unhide: list('unhide'),
    recent,
    reference: Object.fromEntries(Object.entries(reference).map(([name, folder]) => [name, resolve(dirname(file), folder)])),
  }
}

export async function openNotes(config) {
  const root = await realpath(config.root)
  const writable = config.writable.map(path => resolve(root, path))
  for (const path of writable) {
    if (path === root || !inside(root, path))
      throw new Error(`A writable path must be inside the notes folder, not the folder itself: ${path}`)
  }

  // A reference folder sits elsewhere on disk and appears at `at` in the notes folder, read only. It hides a real folder
  // at that place.
  const references = []
  for (const [name, folder] of Object.entries(config.reference ?? {})) {
    const at = resolve(root, name)
    if (at === root || !inside(root, at))
      throw new Error(`A reference folder needs a name inside the notes folder: ${name}`)
    try {
      references.push({ at, dir: await realpath(folder) })
    }
    catch (error) {
      if (!isMissing(error))
        throw error
      // The character still works without it.
      console.warn(`[airi-plugin-md-memory] The reference folder ${name} is missing: ${folder}`)
    }
  }

  /** Where a named path is on disk, and `base`, the folder that must hold it. */
  function place(name) {
    const path = resolve(root, name)
    const reference = references.find(({ at, dir }) => inside(at, path) || inside(dir, path))
    if (!reference)
      return { path, base: root }
    return { path: inside(reference.at, path) ? join(reference.dir, relative(reference.at, path)) : path, base: reference.dir }
  }

  // Folders that listing or searching a folder above them leaves out, such as originals that a note already sums up, or
  // the build output and outside libraries of a code project.
  const skipped = (config.skip ?? []).map(name => place(name).path)

  // Names that start with a dot are out of reach, except these folders. Each is read only, and left out like a skipped one.
  const unhidden = (config.unhide ?? []).map(name => place(name).path)

  /** The part of a path in `base` that starts with a dot, and that `allowed` does not hold. */
  function hiddenPart(base, path, allowed = []) {
    const parts = relative(base, path).split(sep)
    return parts.find((part, index) => part.startsWith('.') && !allowed.some(folder => isSame(folder, join(base, ...parts.slice(0, index + 1)))))
  }

  const slashed = path => relative(root, path).split(sep).join('/')
  /** The name the model sees for a file on disk. */
  const nameOf = (path) => {
    const reference = references.find(({ dir }) => inside(dir, path))
    return slashed(reference ? join(reference.at, relative(reference.dir, path)) : path)
  }

  /** The file a model named: `base` is the folder that must hold it, by its text and by its real location. */
  async function locate(input) {
    if (typeof input !== 'string' || !input.trim())
      throw new Error('Give a path, such as vault/MEMORY.md.')
    const { path, base } = place(input.trim())
    if (!inside(base, path))
      throw new Error(`Outside the notes folder: ${input}`)
    // `:` names an alternate data stream on Windows, and Windows drops a trailing dot or space, so the checked name
    // would differ from the opened one.
    if (hiddenPart(base, path, unhidden) || nameOf(path).split('/').some(part => /[:*?"<>|]|[. ]$/.test(part)))
      throw new Error(`This path is not allowed: ${input}`)
    let existing = path
    for (;;) {
      try {
        const real = await realpath(existing)
        return { path, base, real: join(real, relative(existing, path)) }
      }
      catch (error) {
        if (!isMissing(error))
          throw error
        existing = dirname(existing)
      }
    }
  }

  async function readablePath(input) {
    const { path, base, real } = await locate(input)
    if (!inside(base, real))
      throw new Error(`Outside the notes folder: ${input}`)
    return path
  }

  async function writablePath(input) {
    const { path, base, real } = await locate(input)
    if (base !== root || hiddenPart(base, path) || !writable.some(allowed => inside(allowed, path) && inside(allowed, real)))
      throw new Error(`Read only: ${nameOf(path)}. You can write to: ${writable.map(nameOf).join(', ')}.`)
    if (!/\.md$/i.test(path))
      throw new Error('Notes are Markdown files: end the name in .md.')
    return path
  }

  async function readText(path) {
    if (!isReadable(path))
      throw new Error(`Not a text or source code file: ${nameOf(path)}`)
    try {
      return await readFile(path, 'utf8')
    }
    catch (error) {
      throw isMissing(error) ? new Error(`There is no file at ${nameOf(path)}.`) : error
    }
  }

  function checkText(text, label) {
    if (typeof text !== 'string' || !text.trim())
      throw new Error(`Give the ${label}.`)
    if (text.length > MAX_WRITE_CHARS)
      throw new Error(`The ${label} is too long.`)
    return toLf(text)
  }

  /** Replaces a note whole, through a temporary file, so a crash never leaves half a note. */
  async function replace(path, before, after) {
    const temporary = `${path}.${randomUUID()}.tmp`
    try {
      await writeFile(temporary, before.includes('\r\n') ? after.replaceAll('\n', '\r\n') : after, { flag: 'wx' })
      await rename(temporary, path)
    }
    finally {
      await rm(temporary, { force: true })
    }
  }

  // One change at a time: a model can call several tools at once, and two edits of one note would lose one of them.
  let queue = Promise.resolve()
  const inTurn = (work) => {
    const result = queue.then(work)
    queue = result.catch(() => {})
    return result
  }

  async function files(folder) {
    const found = []
    for (const entry of await readdir(folder, { withFileTypes: true })) {
      if (entry.name.startsWith('.'))
        continue
      const path = join(folder, entry.name)
      if (references.some(({ at }) => isSame(at, path)) || skipped.some(folder => isSame(folder, path)))
        continue
      if (entry.isDirectory())
        found.push(...await files(path))
      else if (entry.isFile() && isReadable(entry.name))
        found.push(path)
    }
    return found
  }

  async function filesUnder(input) {
    const folder = input ? await readablePath(input) : root
    try {
      return (await files(folder)).sort()
    }
    catch (error) {
      throw isMissing(error) ? new Error(`There is no folder at ${input}.`) : error
    }
  }

  // Comments are for the people who edit the file.
  const plain = text => toLf(text).replace(/^---\n[\s\S]*?\n---\n/, '').replace(/<!--[\s\S]*?-->/g, '').replace(/\n{3,}/g, '\n\n').trim()

  /** The last notes of a folder by name, newest first, for names that start with a date. */
  async function newest(recent) {
    if (!recent)
      return []
    const folder = await readablePath(recent.folder)
    try {
      const dated = (await readdir(folder, { withFileTypes: true })).filter(entry => entry.isFile() && /^\d{4}-\d\d-\d\d.*\.md$/i.test(entry.name))
      return dated.map(entry => join(folder, entry.name)).sort().reverse().slice(0, recent.count)
    }
    catch (error) {
      if (isMissing(error))
        return []
      throw error
    }
  }

  return {
    /** Folders outside the notes folder, read only. */
    references: references.map(({ at }) => slashed(at)),
    /** What listing or searching a folder above leaves out. Naming one of these folders looks in it. */
    leftOut: [...references.map(({ at }) => slashed(at)), ...[...skipped, ...unhidden].map(nameOf)],

    async read({ path, start }) {
      const file = await readablePath(path)
      const text = toLf(await readText(file))
      const from = Math.max(0, Math.trunc(Number(start) || 0))
      const end = from + MAX_READ_CHARS
      return { path: nameOf(file), text: text.slice(from, end), ...(end < text.length ? { next_start: end, total: text.length } : {}) }
    },

    async list({ folder }) {
      const all = (await filesUnder(folder)).map(nameOf)
      return { notes: all.slice(0, 200), ...(all.length > 200 ? { more: all.length - 200 } : {}) }
    },

    async search({ query, folder }) {
      const words = checkText(query, 'words to look for').toLowerCase().split(/\s+/).filter(Boolean)
      const results = []
      for (const file of await filesUnder(folder)) {
        if ((await stat(file)).size > MAX_SEARCH_BYTES)
          continue
        const text = toLf(await readFile(file, 'utf8'))
        const name = nameOf(file)
        const whole = `${name}\n${text}`.toLowerCase()
        if (!words.every(word => whole.includes(word)))
          continue
        const line = text.split('\n').find(l => words.some(word => l.toLowerCase().includes(word))) ?? ''
        results.push({ path: name, line: line.trim().slice(0, 200) })
        if (results.length === MAX_RESULTS)
          break
      }
      return { results }
    },

    create: ({ path, text }) => inTurn(async () => {
      const file = await writablePath(path)
      const body = checkText(text, 'text')
      await mkdir(dirname(file), { recursive: true })
      try {
        await writeFile(file, body.endsWith('\n') ? body : `${body}\n`, { flag: 'wx' })
      }
      catch (error) {
        throw error?.code === 'EEXIST' ? new Error(`${nameOf(file)} already exists. Read it, then use add_to_note or edit_note.`) : error
      }
      return { saved: nameOf(file) }
    }),

    add: ({ path, text, heading }) => inTurn(async () => {
      const file = await writablePath(path)
      const addition = checkText(text, 'text').trimEnd()
      const before = await readText(file)
      const lines = toLf(before).trimEnd().split('\n')
      let at = lines.length
      if (heading?.trim()) {
        const wanted = heading.replace(/^#+\s*/, '').trim().toLowerCase()
        const level = line => /^(#{1,6})\s/.exec(line)?.[1].length ?? 0
        const start = lines.findIndex(line => level(line) && line.replace(/^#+\s*/, '').trim().toLowerCase() === wanted)
        if (start < 0)
          throw new Error(`${nameOf(file)} has no heading "${heading}". Its headings: ${lines.filter(level).map(l => l.replace(/^#+\s*/, '')).join('; ')}`)
        const next = lines.findIndex((line, index) => index > start && level(line) && level(line) <= level(lines[start]))
        at = next < 0 ? lines.length : next
        while (at > start + 1 && !lines[at - 1].trim())
          at--
      }
      const isItem = line => /^\s*([-*+]|\d+\.)\s/.test(line ?? '')
      const gap = isItem(lines[at - 1]) && isItem(addition) ? [] : ['']
      const after = lines.slice(at)
      lines.splice(at, after.length, ...gap, addition, ...after)
      await replace(file, before, `${lines.join('\n')}\n`)
      return { saved: nameOf(file) }
    }),

    edit: ({ path, old_text, new_text }) => inTurn(async () => {
      const file = await writablePath(path)
      const old = checkText(old_text, 'text to replace')
      if (typeof new_text !== 'string' || new_text.length > MAX_WRITE_CHARS)
        throw new Error('Give the new text.')
      const before = await readText(file)
      const text = toLf(before)
      const count = text.split(old).length - 1
      if (count !== 1)
        throw new Error(count ? `That text is in ${nameOf(file)} ${count} times. Give a longer piece.` : `That text is not in ${nameOf(file)}. Read it and copy the text exactly.`)
      const after = text.replace(old, () => toLf(new_text))
      if (!after.trim())
        throw new Error('An edit cannot empty a note.')
      await replace(file, before, after)
      return { saved: nameOf(file) }
    }),

    /**
     * The instruction files as one text, then the newest notes of the `recent` folder, oldest first. A missing file is
     * named rather than failing the whole set. Recent notes give way when the text is full: the character can read them.
     */
    async instructions() {
      const parts = []
      for (const name of config.instructions) {
        try {
          const file = await readablePath(name)
          parts.push(`<file path="${nameOf(file)}">\n${plain(await readText(file))}\n</file>`)
        }
        catch (error) {
          parts.push(`<file path="${name}">Could not be read: ${error.message}</file>`)
        }
      }
      const all = parts.join('\n\n')
      if (all.length > MAX_INSTRUCTION_CHARS)
        throw new Error(`The instruction files hold ${all.length} characters; the limit is ${MAX_INSTRUCTION_CHARS}.`)

      const recent = []
      let left = MAX_INSTRUCTION_CHARS - all.length
      for (const file of await newest(config.recent)) {
        const text = plain(await readText(file))
        const part = `<recent path="${nameOf(file)}">\n${text.length > MAX_RECENT_CHARS ? `(The beginning is left out. Read the note for all of it.)\n${text.slice(-MAX_RECENT_CHARS)}` : text}\n</recent>`
        if (part.length > left)
          break
        left -= part.length + 2
        recent.unshift(part)
      }
      return [all, ...recent].filter(Boolean).join('\n\n')
    },
  }
}
