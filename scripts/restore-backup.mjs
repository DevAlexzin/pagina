// Restaura un respaldo del panel en una carpeta nueva y privada.
import { randomBytes } from 'node:crypto'
import { lstat, mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { validIdentity } from '../accounts.mjs'

const [backupPath, destinationPath] = process.argv.slice(2)
if (!backupPath || !destinationPath) {
  throw new Error('Uso: node scripts/restore-backup.mjs respaldo.json carpeta-nueva')
}
const destination = resolve(destinationPath)
const backup = JSON.parse(await readFile(backupPath, 'utf8'))
if (backup?.version !== 1 || !Array.isArray(backup.accounts) || !Array.isArray(backup.profiles)) {
  throw new Error('El archivo no es un respaldo compatible de Panel Princess.')
}

const users = new Set()
const identities = new Set()
const accounts = backup.accounts.map(account => {
  if (typeof account?.username !== 'string' || !/^[a-z0-9][a-z0-9_.-]{2,31}$/.test(account.username) ||
      account.username === 'admin' || users.has(account.username)) {
    throw new Error('El respaldo contiene un usuario inválido o duplicado.')
  }
  users.add(account.username)
  let identity = {}
  if (account.oauth !== undefined) {
    if (!validIdentity(account.oauth)) throw new Error('El respaldo contiene una identidad externa inválida.')
    const { provider, subject } = account.oauth
    const id = provider + ':' + subject
    if (identities.has(id)) throw new Error('El respaldo contiene una identidad externa duplicada.')
    identities.add(id)
    identity = { oauth: { provider, subject } }
  }
  if (account.deleted === true) return { username: account.username, deleted: true, ...identity }
  const { username, salt, hash, botLimit, expiresAt, suspended, sellerLimit = 0 } = account
  const password = typeof salt === 'string' && /^[a-f0-9]{32}$/.test(salt) &&
    typeof hash === 'string' && /^[a-f0-9]{128}$/.test(hash)
  if ((!password && (!identity.oauth || salt !== undefined || hash !== undefined)) ||
      !Number.isSafeInteger(expiresAt) || expiresAt <= 0 || !Number.isInteger(botLimit) || botLimit < 1 || botLimit > 100 ||
      typeof suspended !== 'boolean' || !Number.isInteger(sellerLimit) || sellerLimit < 0 || sellerLimit > 1000) {
    throw new Error('El respaldo contiene un plan o una credencial inválida.')
  }
  return { username, ...identity, ...(password && { salt, hash }), botLimit, expiresAt, suspended, sellerLimit, version: randomBytes(16).toString('hex') }
})

const ids = new Set()
for (const profile of backup.profiles) {
  if (typeof profile?.id !== 'string' || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(profile.id) ||
      ids.has(profile.id) || typeof profile.name !== 'string' || !profile.name.trim() ||
      (profile.account != null && !users.has(profile.account))) {
    throw new Error('El respaldo contiene un perfil inválido, duplicado o sin su cuenta.')
  }
  ids.add(profile.id)
}

const premiumTokens = backup.premiumTokens ?? []
const tokenIds = new Set()
const validAccount = name => name === 'admin' || users.has(name)
if (!Array.isArray(premiumTokens)) throw new Error('La lista de tokens Premium es inválida.')
for (const { id, record } of premiumTokens) {
  if (typeof id !== 'string' || !/^[0-9a-f]{64}$/.test(id) || tokenIds.has(id) ||
      !validAccount(record?.username) || typeof record.suffix !== 'string' || !/^[A-Za-z0-9_-]{6}$/.test(record.suffix) ||
      !Number.isSafeInteger(record.createdAt) ||
      ![record.usedAt, record.revokedAt].every(value => value === null || Number.isSafeInteger(value))) {
    throw new Error('El respaldo contiene un token Premium inválido.')
  }
  if (record.design && (!validAccount(record.seller) || typeof record.design.name !== 'string' ||
      !Array.isArray(record.design.commandStyles) || !Number.isSafeInteger(record.price) || record.price < 1 ||
      !['USD', 'PEN', 'CLP', 'MXN', 'COP', 'EUR'].includes(record.currency) ||
      typeof record.requestId !== 'string' || !/^[a-f0-9-]{36}$/.test(record.requestId))) {
    throw new Error('El respaldo contiene una venta inválida.')
  }
  tokenIds.add(id)
}
async function requireNewDestination() {
  try {
    await lstat(destination)
  } catch (error) {
    if (error.code === 'ENOENT') return
    throw error
  }
  throw new Error('Elige una carpeta que todavía no exista.')
}

await requireNewDestination()
const temporary = await mkdtemp(join(dirname(destination), '.princess-restore-'))
try {
  const options = { mode: 0o600 }
  await writeFile(join(temporary, 'accounts.json'), JSON.stringify(accounts), options)
  if (premiumTokens.length) {
    const directory = join(temporary, 'premium-tokens')
    await mkdir(directory, { mode: 0o700 })
    for (const { id, record } of premiumTokens) await writeFile(join(directory, id + '.json'), JSON.stringify(record), options)
  }
  for (const { expiresAt, ...profile } of backup.profiles) {
    const directory = join(temporary, profile.id)
    await mkdir(directory, { mode: 0o700 })
    await writeFile(join(directory, 'profile.json'), JSON.stringify({ ...profile, enabled: false }), options)
    if (Number.isSafeInteger(expiresAt) && expiresAt > 0) {
      await writeFile(join(directory, 'deadline.json'), String(expiresAt), options)
    }
  }
  await requireNewDestination()
  await rename(temporary, destination)
} finally {
  await rm(temporary, { recursive: true, force: true })
}
console.log(`Respaldo restaurado en ${destination}. Configura DATA_DIR con esa ruta.`)
