// Reads a character's abilities. Each is a folder of its own name with an ability file, a motion and its assets.
import { readdir, readFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { readAsset } from './asset.mjs'
import { readVrma } from './vrma.mjs'

const KINDS = ['wings', 'embers', 'glow'], FADES = { fadeIn: 0.4, fadeOut: 0.6 }, CLOSE = 1e-6
const said = value => JSON.stringify(value) ?? 'nothing'
const why = error => error.code ?? error.message

/** One ability from its folder and its file. A fault that stops it from playing throws; a lesser one goes to `say`. `read` holds the assets read so far, by path. */
async function ability(folder, file, say, read) {
  const { shows, seconds } = file
  if (typeof shows !== 'string' || !shows.trim()) throw new Error(`shows must say what the ability shows, not ${said(shows)}`)
  if (!Number.isFinite(seconds) || seconds <= 0) throw new Error(`seconds must be a number above 0, not ${said(seconds)}`)
  const fades = Object.fromEntries(Object.entries(FADES).map(([key, fallback]) => {
    const value = file[key]
    if (value === undefined || (Number.isFinite(value) && value >= 0)) return [key, value ?? fallback]
    say(`${key} must be a number from 0 up, not ${said(value)}`)
    return [key, fallback]
  }))
  const phases = Array.isArray(file.phases) ? file.phases : [], joined = (a, b) => Math.abs(a - b) <= CLOSE
  const whole = phases.length > 0 && phases.every((phase, i) => Number.isFinite(phase?.from) && phase.from < phase.to && joined(phase.from, i ? phases[i - 1].to : 0)) && joined(phases.at(-1).to, seconds)
  if (!whole) throw new Error(`phases must run from 0 to ${seconds} with no gap and no overlap`)
  const name = file.motion ?? 'motion.vrma'
  const motion = await readFile(join(folder, name)).then(readVrma).catch((error) => { throw new Error(`the motion ${name} could not be read (${why(error)})`) })

  const cues = [], assets = {}
  for (const [i, cue] of (Array.isArray(file.cues) ? file.cues : []).entries()) {
    const out = reason => say(`cue ${i + 1} is left out: ${reason}`)
    if (!KINDS.includes(cue?.kind)) { out(`its kind must be one of ${KINDS.join(', ')}, not ${said(cue?.kind)}`); continue }
    if (!(cue.from >= 0 && cue.from < cue.to && cue.to <= seconds + CLOSE)) { out(`its time must lie inside the cast, from 0 to ${seconds}, not from ${said(cue.from)} to ${said(cue.to)}`); continue }
    if (typeof cue.bone !== 'string') { out(`its bone must name a bone, not ${said(cue.bone)}`); continue }
    if (cue.kind === 'wings') {
      if (typeof cue.asset !== 'string') { out(`its asset must name a file in the folder, not ${said(cue.asset)}`); continue }
      try {
        // An asset that several abilities name is read once, and is one thing for all of them.
        const path = resolve(folder, cue.asset)
        if (!read.has(path)) read.set(path, readAsset(await readFile(path)))
        assets[cue.asset] = read.get(path)
      }
      catch (error) { out(`its asset ${cue.asset} could not be read (${why(error)})`); continue }
    }
    cues.push(cue)
  }
  // Strength and face make it a thing the page plays as it plays a gesture.
  return { shows, seconds, ...fades, strength: 1, face: {}, motion, cues, assets }
}

/** Every ability the page can play, the note on when to cast, and one line for each thing that could not be used. */
export async function loadAbilities(configFile) {
  const config = JSON.parse(await readFile(configFile, 'utf8')), problems = [], abilities = {}, read = new Map()
  const note = typeof config.castNote === 'string' ? config.castNote : ''
  if (config.castNote !== undefined && !note) problems.push(`castNote must be text, not ${said(config.castNote)}`)
  if (config.abilities === undefined) return { abilities, note, problems }
  if (typeof config.abilities !== 'string' || !config.abilities) {
    problems.push(`abilities must name a folder, not ${said(config.abilities)}`)
    return { abilities, note, problems }
  }
  const root = resolve(dirname(configFile), config.abilities)
  const folders = await readdir(root, { withFileTypes: true }).catch((error) => {
    problems.push(`The abilities folder could not be read: ${root} (${why(error)})`)
    return []
  })
  for (const { name } of folders.filter(entry => entry.isDirectory())) {
    const folder = join(root, name), text = await readFile(join(folder, 'ability.json'), 'utf8').catch(() => undefined)
    // A folder without an ability file is not an ability.
    if (text === undefined) continue
    try {
      abilities[name] = await ability(folder, JSON.parse(text), line => problems.push(`${name}: ${line}`), read)
    }
    catch (error) {
      problems.push(`${name}: left out, ${error.message}`)
    }
  }
  return { abilities, note, problems }
}
