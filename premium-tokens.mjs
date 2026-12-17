import { createHash, randomBytes } from 'node:crypto'
import { mkdir, readFile, readdir, rename, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

const hash = value => createHash('sha256').update(value).digest('hex')
const digestPattern = /^[a-f0-9]{64}$/
const codePattern = /^PRN-[A-Za-z0-9_-]{32}$/
const summary = (id, { username, suffix, createdAt, usedAt, revokedAt }) =>
  ({ id, username, suffix, createdAt, usedAt, revokedAt })

export async function openPremiumTokens(data, fault) {
  const directory = join(data, 'premium-tokens')
  await mkdir(directory, { recursive: true, mode: 0o700 })
  const busy = new Set()

  async function read(id) {
    try {
      return JSON.parse(await readFile(join(directory, id + '.json'), 'utf8'))
    } catch (error) {
      if (error.code === 'ENOENT') return null
      throw error
    }
  }

  async function write(id, record) {
    const name = join(directory, id + '.json')
    await writeFile(name + '.tmp', JSON.stringify(record), { mode: 0o600 })
    await rename(name + '.tmp', name)
  }

  async function available(code, username) {
    code = typeof code === 'string' ? code.trim() : ''
    if (!codePattern.test(code)) throw fault(400, 'Ingresa un token Premium válido.')
    const id = hash(code)
    const record = await read(id)
    if (!record || record.username !== username || record.revokedAt || record.usedAt) {
      throw fault(409, 'El token Premium no está disponible para esta cuenta.')
    }
    return { id, record }
  }

  async function exclusive(id, run) {
    if (busy.has(id)) throw fault(409, 'El token se está procesando. Intenta de nuevo.')
    busy.add(id)
    try { return await run() }
    finally { busy.delete(id) }
  }

  return {
    async issue(username) {
      const code = 'PRN-' + randomBytes(24).toString('base64url')
      const id = hash(code)
      const record = { username, suffix: code.slice(-6), createdAt: Date.now(), usedAt: null, revokedAt: null }
      await write(id, record)
      return { ...summary(id, record), code }
    },
    async list(username) {
      const files = await readdir(directory)
      const records = await Promise.all(files.filter(name => name.endsWith('.json') && digestPattern.test(name.slice(0, -5))).map(async name => {
        const id = name.slice(0, -5)
        const record = await read(id)
        return record && (username == null || username === record.username) ? summary(id, record) : null
      }))
      return records.filter(Boolean).sort((a, b) => b.createdAt - a.createdAt)
    },
    async verify(code, username) {
      await available(code, username)
    },
    async redeem(code, username, saveProfile) {
      const { id } = await available(code, username)
      return exclusive(id, async () => {
        const { record } = await available(code, username)
        await write(id, { ...record, usedAt: Date.now() })
        try { await saveProfile() }
        catch (error) {
          await write(id, record)
          throw error
        }
      })
    },
    async revoke(id) {
      if (typeof id !== 'string' || !digestPattern.test(id)) throw fault(400, 'Elige un token válido.')
      return exclusive(id, async () => {
        const record = await read(id)
        if (!record) throw fault(404, 'Token no encontrado.')
        if (record.usedAt) throw fault(409, 'El token ya fue canjeado.')
        await write(id, { ...record, revokedAt: record.revokedAt ?? Date.now() })
      })
    }
  }
}
