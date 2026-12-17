import { createHash, createHmac, randomBytes, scrypt, timingSafeEqual } from 'node:crypto'
import { readFile, rename, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { promisify } from 'node:util'

const derive = promisify(scrypt)
const day = 86_400_000
export const freeTrialDays = 30
export const freeSocketLimit = 1
export const validIdentity = value => value && ['google', 'github'].includes(value.provider) &&
  typeof value.subject === 'string' && /^\d{1,64}$/.test(value.subject)
const usernamePattern = /^[a-z0-9][a-z0-9_.-]{2,31}$/
const salt = randomBytes(16).toString('hex')

export async function openAccounts(data, secret, fault) {
  const file = join(data, 'accounts.json')
  let accounts
  try {
    accounts = new Map(JSON.parse(await readFile(file, 'utf8')).map(account => [account.username, account]))
  } catch (error) {
    if (error.code !== 'ENOENT') throw error
    accounts = new Map()
  }
  const attempts = new Map()
  let pending = 0
  let writing = false

  function sign(payload) {
    return createHmac('sha256', secret).update('princess-session:' + payload).digest('base64url')
  }
  function active(account) {
    return Boolean(account && !account.deleted && !account.suspended && account.expiresAt > Date.now())
  }
  function summary(account) {
    const { username, expiresAt, botLimit, suspended } = account
    return { username, expiresAt, botLimit, suspended, sellerLimit: account.sellerLimit ?? 0, hasPassword: Boolean(account.hash), provider: account.oauth?.provider ?? null }
  }
  function bounded(value, maximum, label) {
    if (!Number.isInteger(value) || value < 1 || value > maximum) throw fault(400, label)
    return value
  }
  async function persist(account) {
    const next = new Map(accounts)
    const { username, oauth } = account
    next.set(username, account.deleted ? { username, deleted: true, ...(oauth && { oauth }) } : account)
    await writeFile(file + '.tmp', JSON.stringify([...next.values()]), { mode: 0o600 })
    await rename(file + '.tmp', file)
    accounts = next
  }
  function session(account) {
    if (!active(account)) throw fault(403, account?.deleted || account?.suspended
      ? 'Tu acceso está suspendido. Contacta al administrador.'
      : 'Tu acceso venció. Contacta al administrador.')
    const payload = Buffer.from(JSON.stringify([account.username, account.version, Math.min(account.expiresAt, Date.now() + 12 * 3_600_000)])).toString('base64url')
    return payload + '.' + sign(payload)
  }
  async function register(username, password) {
    const account = await update(username, { action: 'create', password, days: freeTrialDays, botLimit: freeSocketLimit })
    return session(accounts.get(account.username))
  }
  async function socialLogin(identity) {
    if (!validIdentity(identity)) throw fault(502, 'El proveedor no confirmó tu identidad.')
    const { provider, subject } = identity
    const find = () => [...accounts.values()].find(account => account.oauth?.provider === provider && account.oauth.subject === subject)
    const existing = find()
    if (existing) return session(existing)
    if (writing) throw fault(409, 'Hay otro cambio de usuarios en curso. Intenta de nuevo.')
    writing = true
    try {
      const suffix = createHash('sha256').update(provider + ':' + subject).digest('hex').slice(0, 18)
      let username = provider + '_' + suffix
      while (accounts.has(username)) username = provider + '_' + randomBytes(9).toString('hex')
      const account = {
        username, oauth: { provider, subject }, suspended: false, version: randomBytes(16).toString('hex'),
        botLimit: freeSocketLimit, expiresAt: Date.now() + freeTrialDays * day
      }
      await persist(account)
      return session(account)
    } finally { writing = false }
  }
  async function update(username, body) {
    username = normalize(username)
    if (!usernamePattern.test(username)) throw fault(400, 'Usa de 3 a 32 caracteres: letras, números, punto, guion o guion bajo.')
    if (writing) throw fault(409, 'Hay otro cambio de usuarios en curso. Intenta de nuevo.')
    writing = true
    try {
      const old = accounts.get(username)
      if (body.action === 'create' && username === 'admin') throw fault(400, 'El nombre admin está reservado.')
      if (body.action === 'create' && old) throw fault(409, 'Ese usuario ya existe.')
      if (body.action !== 'create' && (!old || old.deleted)) throw fault(404, 'Usuario no encontrado.')
      const account = old ? { ...old } : { username, suspended: false, version: randomBytes(16).toString('hex') }
      switch (body.action) {
        case 'create': case 'password': {
          const password = body.password
          if (typeof password !== 'string' || password.length < 10 || password.length > 128) throw fault(400, 'La contraseña debe tener entre 10 y 128 caracteres.')
          account.salt = randomBytes(16).toString('hex')
          account.hash = (await derive(password, account.salt, 64)).toString('hex')
          account.version = randomBytes(16).toString('hex')
          if (old) break
          account.botLimit = bounded(body.botLimit, 100, 'El límite debe estar entre 1 y 100 sockets.')
          account.expiresAt = Date.now() + bounded(body.days, 365, 'Indica entre 1 y 365 días.') * day
          break
        }
        case 'renew':
          account.expiresAt = Math.max(Date.now(), old.expiresAt) + bounded(body.days, 365, 'Indica entre 1 y 365 días.') * day
          if (body.botLimit !== undefined) account.botLimit = bounded(body.botLimit, 100, 'El límite debe estar entre 1 y 100 sockets.')
          break
        case 'limit':
          account.botLimit = bounded(body.botLimit, 100, 'El límite debe estar entre 1 y 100 sockets.')
          break
        case 'seller-start':
          if (!active(account)) throw fault(409, 'Elige una cuenta activa para habilitar las ventas.')
          if (account.sellerLimit > 0) return summary(account)
          account.sellerLimit = 5
          break
        case 'seller':
          if (!Number.isInteger(body.sellerLimit) || body.sellerLimit < 0 || body.sellerLimit > 1000) {
            throw fault(400, 'Indica un cupo de venta entre 0 y 1000 tokens.')
          }
          account.sellerLimit = body.sellerLimit
          break
        case 'delete':
          account.deleted = true
          break
        case 'suspend': case 'resume':
          account.suspended = body.action === 'suspend'
          account.version = randomBytes(16).toString('hex')
          break
        default: throw fault(400, 'Acción desconocida.')
      }
      await persist(account)
      return summary(account)
    } finally { writing = false }
  }
  function normalize(value) {
    return typeof value === 'string' ? value.trim().toLowerCase() : ''
  }
  async function login(body) {
    const username = normalize(body.username)
    if (!usernamePattern.test(username) || typeof body.password !== 'string' || body.password.length > 128) {
      throw fault(401, 'Usuario o contraseña incorrectos.')
    }
    if (pending >= 4) throw fault(429, 'Demasiados intentos. Espera un momento.')
    const now = Date.now()
    for (const [name, record] of attempts) if (record.until <= now) attempts.delete(name)
    const attempt = attempts.get(username) ?? { count: 0, until: now + 60_000 }
    if (attempt.count >= 6 || attempts.size >= 2000) throw fault(429, 'Demasiados intentos. Espera un minuto.')
    attempt.count++
    attempts.set(username, attempt)
    const account = accounts.get(username)
    let hash
    pending++
    try { hash = await derive(body.password, account?.salt || salt, 64) } finally { pending-- }
    if (!account?.hash || account.deleted || !timingSafeEqual(hash, Buffer.from(account.hash, 'hex')) || accounts.get(username) !== account) {
      throw fault(401, 'Usuario o contraseña incorrectos.')
    }
    if (!active(account)) throw fault(401, account.suspended ? 'Tu acceso está suspendido.' : 'Tu acceso venció. Contacta al administrador.')
    if (!active(account)) throw fault(401, account.suspended ? 'Tu acceso está suspendido.' : 'Tu acceso venció. Contacta al administrador.')
    attempts.delete(username)
    return session(account)
  }
  function authenticate(token) {
    const [payload, signature, extra] = token.split('.')
    if (!payload || !signature || extra !== undefined || signature.length !== 43 || payload.length > 300) return null
    if (Buffer.byteLength(signature) !== 43 || !timingSafeEqual(Buffer.from(signature), Buffer.from(sign(payload)))) return null
    try {
      const [username, version, until] = JSON.parse(Buffer.from(payload, 'base64url').toString())
      const account = accounts.get(username)
      if (!(until > Date.now()) || account?.version !== version) return null
      if (!active(account)) throw fault(401, account.suspended ? 'Tu acceso está suspendido.' : 'Tu acceso venció. Contacta al administrador.')
      return summary(account)
    } catch (error) {
      if (error.status) throw error
      return null
    }
  }
  async function updateSelf(username, body) {
    const valid = await login({ username, password: body.currentPassword })
    if (!authenticate(valid)) throw fault(409, 'La cuenta cambió. Vuelve a iniciar sesión.')
    return update(username, { action: body.action, password: body.password })
  }
  return {
    login, authenticate, update, updateSelf, register, socialLogin,
    list: () => [...accounts.values()].filter(account => !account.deleted).map(summary),
    canRun: username => !username || active(accounts.get(username)),
    sellerLimit: username => active(accounts.get(username)) ? accounts.get(username).sellerLimit ?? 0 : 0
  }
}
