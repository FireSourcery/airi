// Reads a character's airi-vrm-gestures.json and the motions it points to.
import { readdir, readFile } from 'node:fs/promises'
import { basename, dirname, extname, resolve } from 'node:path'
import { readVrma } from './vrma.mjs'

const DEFAULTS = { strength: 1, fadeIn: 0.4, fadeOut: 0.6 }

/** Everything the page needs for each feeling, and one line for each thing that could not be used. */
export async function loadGestures(configFile) {
  const config = JSON.parse(await readFile(configFile, 'utf8')), folder = resolve(dirname(configFile), config.motions ?? 'motions'), problems = [], feelings = {}
  const files = await readdir(folder).catch((error) => {
    problems.push(`The motions folder could not be read: ${folder} (${error.code ?? error.message})`)
    return []
  })
  const settings = (from, fallback, where) => Object.fromEntries(Object.keys(DEFAULTS).map((key) => {
    const value = from[key]
    if (value === undefined || (Number.isFinite(value) && value >= 0)) return [key, value ?? fallback[key]]
    problems.push(`${where}${key} must be a number from 0 up, not ${JSON.stringify(value)}`)
    return [key, fallback[key]]
  }))
  const faces = (from = {}, name) => {
    if (typeof from !== 'object' || from === null) { problems.push(`${name}: face must be expressions and numbers, not ${JSON.stringify(from)}`); return {} }
    return Object.fromEntries(Object.entries(from).filter(([face, value]) => {
      const fits = Number.isFinite(value) && value >= 0
      if (!fits) problems.push(`${name}: the face ${face} must be a number from 0 up, not ${JSON.stringify(value)}`)
      return fits
    }))
  }
  const shared = settings(config, DEFAULTS, ''), own = config.feelings ?? {}
  const named = files.filter(file => extname(file) === '.vrma').map(file => basename(file, '.vrma'))
  for (const name of new Set([...named, ...Object.keys(own)])) {
    const mine = own[name] ?? {}, feeling = feelings[name] = { ...settings(mine, shared, `${name}: `), face: faces(mine.face, name) }
    if (!mine.file && !named.includes(name) && mine.face) continue
    const file = mine.file ?? `${name}.vrma`
    try {
      feeling.motion = readVrma(await readFile(resolve(folder, file)))
    }
    catch (error) {
      problems.push(`${name}: the motion ${file} could not be read (${error.code ?? error.message})`)
    }
  }
  return { feelings, problems }
}
