import { createHash } from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'

export function sha256(text) {
  return createHash('sha256').update(String(text), 'utf8').digest('hex')
}

export function clampText(value, maxLength) {
  const text = String(value ?? '').replace(/\s+/g, ' ').trim()
  return text.length > maxLength ? text.slice(0, maxLength) : text
}

export async function readJson(file, fallback) {
  try {
    return JSON.parse(await fs.readFile(file, 'utf8'))
  } catch {
    return fallback
  }
}

/**
 * Replace a file with a temp file. On Windows, renaming over a file that a
 * reader currently has open can fail with EPERM/EBUSY; retry briefly and fall
 * back to an in-place write so a UI poll cannot make the translation job fail.
 */
async function replaceFile(temp, file, content) {
  for (let attempt = 0; attempt < 6; attempt += 1) {
    try {
      await fs.rename(temp, file)
      return
    } catch (error) {
      if (!['EPERM', 'EBUSY', 'EACCES'].includes(error.code)) throw error
      if (attempt === 5) {
        await fs.writeFile(file, content, 'utf8')
        await fs.rm(temp, { force: true })
        return
      }
      await new Promise(resolve => setTimeout(resolve, 25 * (attempt + 1)))
    }
  }
}

export async function writeJsonAtomic(file, value) {
  await fs.mkdir(path.dirname(file), { recursive: true })
  const content = `${JSON.stringify(value, null, 2)}\n`
  const temp = `${file}.tmp-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
  await fs.writeFile(temp, content, 'utf8')
  await replaceFile(temp, file, content)
}

export async function writeTextAtomic(file, text) {
  await fs.mkdir(path.dirname(file), { recursive: true })
  const content = String(text ?? '')
  const temp = `${file}.tmp-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
  await fs.writeFile(temp, content, 'utf8')
  await replaceFile(temp, file, content)
}

export function nowIso() {
  return new Date().toISOString()
}
