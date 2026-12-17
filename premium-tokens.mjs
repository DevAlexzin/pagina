import { createHash, randomBytes } from 'node:crypto'
import { mkdir, readFile, readdir, rename, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

const hash = value => createHash('sha256').update(value).digest('hex')
const digestPattern = /^[a-f0-9]{64}$/
const codePattern = /^PRN-[A-Za-z0-9_-]{32}$/
const summary = (id, { username, suffix, createdAt, usedAt, revokedAt, design }) =>
  ({ id, username, suffix, createdAt, usedAt, revokedAt, ...(design && { delivery: true }) })
const saleSummary = (id, record) => ({
  ...summary(id, record), seller: record.seller, name: record.design.name,
  price: record.price, currency: record.currency
})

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
    return { id, record: await availableRecord(id, username) }
  }

  async function availableRecord(id, username, delivery = false) {
    const record = await read(id)
    if (!record || record.username !== username || record.revokedAt || record.usedAt || (delivery && !record.design)) {
      throw fault(409, 'El token Premium no está disponible para esta cuenta.')
    }
    return record
  }

  async function exclusive(id, run) {
    if (busy.has(id)) throw fault(409, 'El token se está procesando. Intenta de nuevo.')
    busy.add(id)
    try { return await run() }
    finally { busy.delete(id) }
  }

  async function records() {
    const files = await readdir(directory)
    const ids = files.filter(name => name.endsWith('.json')).map(name => name.slice(0, -5)).filter(id => digestPattern.test(id))
    return (await Promise.all(ids.map(async id => ({ id, record: await read(id) })))).filter(({ record }) => record)
  }

  async function issue(username, details = {}) {
    const code = 'PRN-' + randomBytes(24).toString('base64url')
    const id = hash(code)
    const record = { ...details, username, suffix: code.slice(-6), createdAt: Date.now(), usedAt: null, revokedAt: null }
    await write(id, record)
    return { id, record, code }
  }

  async function use(id, username, saveProfile, delivery = false) {
    return exclusive(id, async () => {
      const record = await availableRecord(id, username, delivery)
      await write(id, { ...record, usedAt: Date.now() })
      try { await saveProfile(record.design) }
      catch (error) {
        await write(id, record)
        throw error
      }
    })
  }

  return {
    async issue(username) {
      const { id, record, code } = await issue(username)
      return { ...summary(id, record), code }
    },
    async issueSale(username, details, sellerLimit) {
      return exclusive('seller:' + details.seller, async () => {
        const sales = (await records()).filter(({ record }) => record.seller === details.seller)
        const previous = sales.find(({ record }) => record.requestId === details.requestId)
        if (previous) return saleSummary(previous.id, previous.record)
        const limit = sellerLimit()
        if (limit === 0) throw fault(403, 'El administrador debe habilitar tu cuenta como vendedor.')
        if (limit !== null && sales.length >= limit) throw fault(409, 'Ya usaste tu cupo de tokens para ventas.')
        const { id, record } = await issue(username, details)
        return saleSummary(id, record)
      })
    },
    async listSales(username, admin) {
      const sales = (await records()).filter(({ record }) => record.design).map(({ id, record }) => saleSummary(id, record))
        .sort((a, b) => b.createdAt - a.createdAt)
      return {
        received: sales.filter(sale => sale.username === username),
        sent: sales.filter(sale => admin || sale.seller === username)
      }
    },
    backup: records,
    async list(username) {
      return (await records()).filter(({ record }) => username == null || username === record.username)
        .map(({ id, record }) => summary(id, record)).sort((a, b) => b.createdAt - a.createdAt)
    },
    async verify(code, username) {
      await available(code, username)
    },
    async redeem(code, username, saveProfile) {
      const { id } = await available(code, username)
      return use(id, username, saveProfile)
    },
    async redeemDelivery(id, username, saveProfile) {
      if (typeof id !== 'string' || !digestPattern.test(id)) throw fault(400, 'Elige una entrega Premium válida.')
      return use(id, username, saveProfile, true)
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
