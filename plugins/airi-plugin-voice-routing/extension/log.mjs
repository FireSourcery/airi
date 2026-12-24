// AIRI's own log file takes only what AIRI's logger writes, so the extension keeps a file beside it.
import { appendFileSync, mkdirSync, rmSync } from 'node:fs'
import { dirname } from 'node:path'

/** Starts an empty log and returns the function that adds a line. A log that can't be written is not worth a crash. */
export function openLog(file) {
  const quietly = (work) => {
    try { work() }
    catch { /* There is no better place to say it. */ }
  }
  quietly(() => { mkdirSync(dirname(file), { recursive: true }); rmSync(file, { force: true }) })
  return line => quietly(() => appendFileSync(file, `${new Date().toISOString()} ${line}\n`))
}
