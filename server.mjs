import { createServer } from 'node:http'
import { createHash, randomUUID, timingSafeEqual } from 'node:crypto'
import { fork } from 'node:child_process'
import { mkdir, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { freeSocketLimit, freeTrialDays, openAccounts } from './accounts.mjs'
import { createPublicAuth } from './public-auth.mjs'
import { listCommands, prepareRuntime } from './runtime.mjs'
import { socketPlan } from './socket-plan.mjs'
import { openPremiumTokens } from './premium-tokens.mjs'
import { catalog, formatPrice } from './public/catalog.js'

const root = fileURLToPath(new URL('.', import.meta.url))
const data = resolve(process.env.DATA_DIR || join(root, 'data'))
const bundledSource = join(root, '.princess2')
const source = resolve(root, process.env.PRINCESS_DIR?.trim() ||
  (process.env.RENDER === 'true' ? bundledSource : '../Princess2'))
const token = process.env.PANEL_TOKEN
if (!token || token.length < 24) throw new Error('Configura PANEL_TOKEN con al menos 24 caracteres.')
const digest = value => createHash('sha256').update(value).digest()
const secret = digest('Bearer ' + token)
const bots = new Map()
const lookups = new Map()
const operations = new Set()
const pairingTimeout = 150_000
const minute = 60_000
const connectionMinutes = 30 * 24 * 60
const phonePattern = /^[1-9]\d{9,14}$/
const channelPattern = /^https:\/\/(?:www\.)?whatsapp\.com\/channel\/([a-z\d]{16,64})\/?(?:\?[^\s#]*)?$/i
await mkdir(data, { recursive: true, mode: 0o700 })

function fault(status, message) {
  return Object.assign(new Error(message), { status })
}

const accounts = await openAccounts(data, secret, fault)
const publicAuth = createPublicAuth(process.env, { accounts, fault })
const premiumTokens = await openPremiumTokens(data, fault)

function phone(value) {
  const parsed = String(value || '').trim().replace(/^[+]|[ ()-]/g, '')
  if (!phonePattern.test(parsed)) throw fault(400, 'Escribe un número válido con el código de país.')
  return parsed
}

function channelUrl(value) {
  if (!value) return ''
  const match = channelPattern.exec(String(value).trim())
  if (!match) throw fault(400, 'Pega un enlace de canal de WhatsApp válido.')
  return 'https://whatsapp.com/channel/' + match[1]
}

function photoData(value) {
  if (!value) return ''
  const match = /^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/]+={0,2})$/.exec(value)
  if (!match) throw fault(400, 'Usa una foto JPG, PNG o WebP.')
  const image = Buffer.from(match[2], 'base64')
  if (image.length > 2_000_000) throw fault(413, 'La foto no puede superar 2 MB.')
  const valid = {
    jpeg: image.subarray(0, 3).equals(Buffer.from([255, 216, 255])),
    png: image.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex')),
    webp: image.toString('ascii', 0, 4) === 'RIFF' && image.toString('ascii', 8, 12) === 'WEBP'
  }
  if (!valid[match[1]]) throw fault(400, 'El archivo no coincide con el formato de imagen.')
  return value
}

async function save(bot, profile) {
  const directory = join(data, profile.id)
  await mkdir(directory, { recursive: true, mode: 0o700 })
  const temp = join(directory, 'profile.tmp')
  await writeFile(temp, JSON.stringify(profile), { mode: 0o600 })
  await rename(temp, join(directory, 'profile.json'))
  bot.profile = profile
}

function sessionPath(id) {
  return join(data, id, 'runtime/sessions')
}

function revokedPath(id) {
  return join(data, id, 'session-revoked')
}

async function isRevoked(id) {
  try {
    await stat(revokedPath(id))
    return true
  } catch (error) {
    if (error.code === 'ENOENT') return false
    throw error
  }
}

async function resetSession(id) {
  const sessions = sessionPath(id)
  const groupAttempt = await readFile(join(sessions, 'client-group-attempt')).catch(error => {
    if (error.code !== 'ENOENT') throw error
    return null
  })
  await rm(sessions, { recursive: true, force: true })
  if (groupAttempt !== null) {
    await mkdir(sessions, { recursive: true, mode: 0o700 })
    await writeFile(join(sessions, 'client-group-attempt'), groupAttempt, { mode: 0o600 })
  }
  await rm(revokedPath(id), { force: true })
}

async function hasSession(id) {
  const path = join(sessionPath(id), 'creds.json')
  try { return JSON.parse(await readFile(path, 'utf8')).registered === true } catch { return false }
}

function deadlinePath(id) {
  return join(data, id, 'deadline.json')
}

async function readDeadline(id) {
  try {
    const expiresAt = Number(await readFile(deadlinePath(id), 'utf8'))
    return Number.isSafeInteger(expiresAt) && expiresAt > 0 ? expiresAt : null
  } catch (error) {
    if (error.code === 'ENOENT') return null
    throw error
  }
}

function record(bot, event) {
  bot.history = [{ at: Date.now(), event }, ...(bot.history ?? [])].slice(0, 30)
  const path = join(data, bot.profile.id, 'history.json')
  const contents = JSON.stringify(bot.history)
  bot.historyWrite = Promise.resolve(bot.historyWrite).then(async () => {
    await writeFile(path + '.tmp', contents, { mode: 0o600 })
    await rename(path + '.tmp', path)
  }).catch(error => console.warn('No se pudo guardar el historial:', error.code))
}

function expired(bot) {
  return bot.expiresAt != null && bot.expiresAt <= Date.now()
}

function scheduleExpiration(bot, worker) {
  clearTimeout(bot.expirationTimer)
  if (bot.expiresAt == null) return
  if (expired(bot)) {
    bot.code = ''
    bot.qr = ''
    bot.error = 'Terminó el tiempo de conexión del socket.'
    record(bot, bot.error)
    worker.kill()
    return
  }
  bot.expirationTimer = setTimeout(() => {
    if (bot.worker === worker) scheduleExpiration(bot, worker)
  }, Math.min(bot.expiresAt - Date.now(), 2_147_483_647))
}

async function stopWorker(bot) {
  const worker = bot.worker
  if (worker) {
    await new Promise(resolve => {
      worker.once('exit', resolve)
      worker.once('error', resolve)
      worker.kill()
    })
  }
  await Promise.all([bot.deadlineWrite, bot.revocationWrite, bot.historyWrite])
}

function view(bot, showPhoto = true) {
  const { photo, enabled, commandStyles, ...profile } = bot.profile
  const plan = socketPlan(profile)
  return { ...profile, ...(showPhoto ? { photo, ...(plan === 'premium' && { commandStyles }), qr: bot.qr ?? '', code: bot.code, history: bot.history ?? [] } : {}), plan, state: expired(bot) ? 'expired' : bot.state, error: bot.error,
    durationMinutes: connectionMinutes, expiresAt: bot.expiresAt ?? null, groupJoinStatus: bot.groupJoinStatus ?? null }
}

async function start(bot) {
  if (bot.worker) throw fault(409, 'El socket ya se está conectando o está conectado.')
  const profile = bot.profile
  const runtime = join(data, profile.id, 'runtime')
  try {
    await Promise.all([
      stat(join(source, 'starlights.js')),
      stat(join(source, 'node_modules/@whiskeysockets/baileys/package.json'))
    ])
  } catch (error) {
    console.warn('Princess2 no está disponible en', source, error.code)
    throw fault(503, 'Render no encontró Princess2 o sus dependencias. Revisa el comando de compilación y la variable PRINCESS_DIR.')
  }
  await prepareRuntime(source, runtime, profile)
  if (!accounts.canRun(profile.account)) throw fault(403, 'La cuenta del cliente ya no está activa.')
  const worker = fork(join(runtime, 'starlights.js'), [], {
    cwd: runtime,
    stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
    env: {
      PATH: process.env.PATH, NODE_ENV: 'production',
      FORCED_COLOR: '0', PAIRING_NUMBER: profile.phone,
      PAIRING_METHOD: profile.pairingMethod || 'code',
      BOT_HAS_PHOTO: profile.photo ? '1' : '',
      BOT_JOIN_CLIENT_GROUP: profile.joinClientGroup ? '1' : '',
      ...(process.env.NODE_EXTRA_CA_CERTS && { NODE_EXTRA_CA_CERTS: process.env.NODE_EXTRA_CA_CERTS }),
      ...Object.fromEntries(Object.entries(process.env).filter(([key]) => /^(https?_proxy|no_proxy|node_use_env_proxy)$/i.test(key)))
    }
  })
  bot.worker = worker
  bot.state = 'connecting'
  bot.error = ''
  bot.code = ''
  bot.qr = ''
  scheduleExpiration(bot, worker)
  const timer = setTimeout(() => {
    bot.error = 'La vinculación agotó el tiempo de espera. Inténtalo de nuevo.'
    worker.kill()
  }, pairingTimeout)
  worker.on('message', message => {
    switch (message.type) {
      case 'code':
        if (/^[A-Z0-9]{8}$/i.test(message.code)) {
          bot.code = message.code.replace(/^(.{4})(.{4})$/, '$1-$2')
          bot.state = 'code'
        }
        break
      case 'qr':
        if (profile.pairingMethod === 'qr' && ['connecting', 'qr'].includes(bot.state) &&
          typeof message.image === 'string' && message.image.length < 50_000 && /^data:image\/png;base64,[A-Za-z0-9+/]+=*$/.test(message.image)) {
          bot.qr = message.image
          bot.state = 'qr'
        }
        break
      case 'connected':
        clearTimeout(timer)
        if (expired(bot)) return scheduleExpiration(bot, worker)
        bot.code = ''
        bot.qr = ''
        bot.error = ''
        bot.state = 'connected'
        record(bot, 'Conectado a WhatsApp.')
        if (bot.expiresAt == null) {
          bot.expiresAt = Date.now() + connectionMinutes * minute
          const path = deadlinePath(profile.id)
          bot.deadlineWrite = writeFile(path + '.tmp', String(bot.expiresAt), { mode: 0o600 })
            .then(() => rename(path + '.tmp', path))
            .catch(() => {
              bot.expiresAt = null
              bot.error = 'No se pudo guardar el vencimiento. El socket se detuvo.'
              worker.kill()
            })
          scheduleExpiration(bot, worker)
        }
        break
      case 'closed': {
        const reason = Number.isInteger(message.reason) ? message.reason : null
        console.warn(`[WhatsApp] Socket ${profile.id} desconectado. Código: ${reason ?? 'desconocido'}.`)
        record(bot, message.loggedOut ? 'WhatsApp cerró la sesión. Requiere vinculación.' :
          `Conexión interrumpida${reason == null ? '.' : ` (código ${reason}).`}`)
        const issuedCode = ['code', 'qr'].includes(bot.state)
        bot.code = ''
        bot.qr = ''
        bot.state = 'connecting'
        if (message.loggedOut) {
          bot.error = issuedCode
            ? 'WhatsApp rechazó ese intento. Genera una vinculación nueva con la cuenta indicada.'
            : 'WhatsApp cerró la sesión anterior (código 401). Genera una vinculación nueva.'
          bot.sessionRevoked = true
          bot.revocationWrite = writeFile(revokedPath(profile.id), '', { mode: 0o600 }).catch(error => {
            console.warn('No se pudo guardar el estado de la sesión revocada:', error.code)
          })
          worker.kill()
        }
        break
      }
      case 'pairing-error':
        bot.error = 'WhatsApp no entregó un código. Revisa el número y la conexión del servidor.'
        worker.kill()
        break
      case 'group-join':
        bot.groupJoinStatus = message.status
        break
      case 'channel-result':
        lookups.get(message.request)?.(message.id)
        break
    }
  })
  function reset() {
    clearTimeout(timer)
    clearTimeout(bot.expirationTimer)
    bot.worker = null
    bot.code = ''
    bot.qr = ''
    bot.state = 'offline'
    bot.error ||= 'El proceso de WhatsApp se detuvo.'
  }
  worker.once('exit', (code, signal) => {
    if (code) record(bot, `El proceso se cerró (código ${code}).`)
    if (code || signal) console.warn(`[WhatsApp] Proceso del socket ${profile.id} finalizado: ${signal ?? code}.`)
    reset()
  })
  worker.once('error', error => {
    console.warn(`[WhatsApp] No se pudo ejecutar el socket ${profile.id}: ${error.code ?? 'error desconocido'}.`)
    reset()
  })
}

function getChannelId(url, canAccess) {
  const active = [...bots.values()].find(bot => canAccess(bot) && bot.state === 'connected' && bot.worker?.connected)
  if (!active) throw fault(409, 'Vincula un socket antes de consultar el ID del canal.')
  const invite = channelPattern.exec(url)?.[1]
  return new Promise((resolve, reject) => {
    const request = randomUUID()
    const timer = setTimeout(() => finish(), 12000)
    function finish(id) {
      clearTimeout(timer)
      lookups.delete(request)
      if (!/^\d+@newsletter$/.test(id ?? '')) reject(fault(502, 'WhatsApp no pudo resolver el ID de ese canal.'))
      else resolve(id)
    }
    lookups.set(request, finish)
    active.worker.send({ type: 'channel', request, invite }, error => { if (error) finish() })
  })
}

function json(res, status, body) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' })
  res.end(JSON.stringify(body))
}

async function readBody(req) {
  if (req.headers['content-type'] !== 'application/json') throw fault(415, 'Se esperaba JSON.')
  let size = 0
  const chunks = []
  for await (const chunk of req) {
    size += chunk.length
    if (size > 2_750_000) { req.resume(); throw fault(413, 'El contenido supera el tamaño permitido.') }
    chunks.push(chunk)
  }
  try {
    const value = JSON.parse(Buffer.concat(chunks))
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error()
    return value
  } catch { throw fault(400, 'Contenido inválido.') }
}

function validateCommandStyles(commandStyles) {
  if (!Array.isArray(commandStyles) || commandStyles.length > 100) throw fault(400, 'Puedes personalizar hasta 100 comandos.')
  const commands = new Set()
  for (const item of commandStyles) {
    if (!item || typeof item.command !== 'string' || !/^[\p{L}\p{N}_-]{1,40}$/u.test(item.command) ||
        item.command !== item.command.toLowerCase() || commands.has(item.command) ||
        typeof item.template !== 'string' || !item.template.trim() || item.template.length > 1000 ||
        (item.find !== undefined && (typeof item.find !== 'string' || item.find.length > 120)) ||
        (item.replace !== undefined && (typeof item.replace !== 'string' || item.replace.length > 120))) {
      throw fault(400, 'Usa nombres de comando distintos y textos de hasta 1000 caracteres.')
    }
    commands.add(item.command)
  }
  return commandStyles.map(({ command, template, find, replace }) => ({
    command, template, ...(find && { find, replace: replace ?? '' })
  }))
}

function socketName(value) {
  const name = String(value || '').trim()
  if (!name || name.length > 60 || /[\u0000-\u001f\u007f,;\\]/.test(name)) throw fault(400, 'Escribe un nombre de entre 1 y 60 caracteres, sin saltos de línea ni separadores de vCard.')
  return name
}

async function api(req, res, path) {
  if (req.method === 'GET' && path === '/api/bots/auth/config') {
    return json(res, 200, { ...publicAuth.config, freeTrialDays, freeSocketLimit })
  }
  if (req.method === 'POST' && path === '/api/bots/auth/register') {
    return json(res, 201, { token: await publicAuth.register(await readBody(req)) })
  }
  if (req.method === 'POST' && path === '/api/bots/auth/start') {
    return json(res, 200, { url: await publicAuth.start(await readBody(req)) })
  }
  if (req.method === 'POST' && path === '/api/bots/auth/exchange') {
    return json(res, 200, { token: await publicAuth.exchange(await readBody(req)) })
  }
  const callback = /^\/api\/bots\/auth\/callback\/(google|github)$/.exec(path)
  if (req.method === 'GET' && callback) {
    const url = await publicAuth.callback(callback[1], new URLSearchParams(req.url.split('?').slice(1).join('?')))
    res.writeHead(303, { Location: url, 'Cache-Control': 'no-store' })
    return res.end()
  }
  if (req.method === 'POST' && path === '/api/bots/login') {
    const body = await readBody(req)
    if (typeof body.username === 'string' && body.username.trim().toLowerCase() === 'admin' &&
        typeof body.password === 'string' && timingSafeEqual(digest('Bearer ' + body.password), secret)) {
      return json(res, 200, { admin: true })
    }
    await publicAuth.verifyCaptcha(body.captcha, 'login')
    return json(res, 200, { token: await accounts.login(body) })
  }
  const authorization = req.headers.authorization || ''
  const admin = timingSafeEqual(digest(authorization), secret)
  const account = admin ? null : accounts.authenticate(authorization.startsWith('Bearer ') ? authorization.slice(7) : '')
  if (!admin && !account) throw fault(401, 'Credenciales de acceso incorrectas.')
  const canAccess = bot => admin || bot.profile.account === account.username
  if (path === '/api/bots/account') {
    if (req.method === 'GET') return json(res, 200, { admin, account })
    if (req.method === 'POST') {
      if (admin) throw fault(403, 'La contraseña del administrador se configura en el servidor.')
      const body = await readBody(req)
      if (!['password', 'delete'].includes(body.action)) throw fault(400, 'Elige una acción de cuenta válida.')
      try { await accounts.updateSelf(account.username, body) }
      catch (error) {
        if (error.status === 401) throw fault(403, 'La contraseña actual es incorrecta.')
        throw error
      }
      enforceAccountAccess()
      return json(res, 200, { updated: true })
    }
  }
  if (path === '/api/bots/users') {
    if (!admin) throw fault(403, 'Solo el administrador puede gestionar usuarios.')
    if (req.method === 'GET') return json(res, 200, accounts.list())
    if (req.method === 'POST') {
      const body = await readBody(req)
      const user = await accounts.update(body.username, body)
      enforceAccountAccess()
      return json(res, 200, user)
    }
  }
  if (req.method === 'GET' && path === '/api/bots') return json(res, 200, [...bots.values()].filter(canAccess).map(bot => view(bot, false)))
  if (path === '/api/bots/premium-tokens') {
    if (req.method === 'GET') return json(res, 200, await premiumTokens.list(account?.username ?? null))
    if (req.method === 'POST') {
      if (!admin) throw fault(403, 'Solo el administrador puede gestionar los tokens Premium.')
      const body = await readBody(req)
      if (body.action === 'revoke') {
        await premiumTokens.revoke(body.id)
        return json(res, 200, { revoked: true })
      }
      const username = typeof body.username === 'string' ? body.username.trim().toLowerCase() : ''
      if (!username || (username !== 'admin' && !accounts.canRun(username))) {
        throw fault(400, 'Elige una cuenta activa para emitir el token.')
      }
      return json(res, 201, await premiumTokens.issue(username))
    }
  }
  if (req.method === 'POST' && path === '/api/bots/premium-tokens/verify') {
    const body = await readBody(req)
    await premiumTokens.verify(body.code, account?.username ?? 'admin')
    return json(res, 200, { valid: true })
  }
  if (path === '/api/bots/sales') {
    const seller = account?.username ?? 'admin'
    const ownsDesign = bot => (bot.profile.account ?? null) === (account?.username ?? null)
    if (req.method === 'GET') {
      const sales = await premiumTokens.listSales(seller, admin)
      const limit = admin ? null : accounts.sellerLimit(seller)
      return json(res, 200, {
        ...sales, limit,
        sources: admin || limit > 0 ? [...bots.values()].filter(ownsDesign).map(({ profile }) => ({ id: profile.id, name: profile.name })) : []
      })
    }
    if (req.method === 'POST') {
      if (!admin && !accounts.sellerLimit(seller)) throw fault(403, 'El administrador debe habilitar tu cuenta como vendedor.')
      const body = await readBody(req)
      const username = typeof body.username === 'string' ? body.username.trim().toLowerCase() : ''
      if (!username || username === seller || !accounts.canRun(username)) {
        throw fault(400, 'Elige otra cuenta activa para recibir el socket.')
      }
      if (!Number.isSafeInteger(body.price) || body.price < 1 || body.price > 100_000_000 ||
        !['USD', 'PEN', 'CLP', 'MXN', 'COP', 'EUR'].includes(body.currency)) {
        throw fault(400, 'Indica el precio acordado y su moneda.')
      }
      if (typeof body.requestId !== 'string' || !/^[a-f0-9-]{36}$/.test(body.requestId)) {
        throw fault(400, 'Vuelve a cargar la tienda e inténtalo otra vez.')
      }
      const source = body.sourceId ? bots.get(body.sourceId) : null
      if (body.sourceId && (!source || !ownsDesign(source))) throw fault(404, 'No se encontró el socket que elegiste como diseño.')
      const design = {
        name: socketName(body.name),
        photo: photoData(source?.profile.photo),
        commandStyles: validateCommandStyles(source?.profile.commandStyles ?? [])
      }
      const sale = await premiumTokens.issueSale(username, {
        seller, requestId: body.requestId, design, price: body.price, currency: body.currency
      }, () => admin ? null : accounts.sellerLimit(seller))
      return json(res, 201, sale)
    }
  }
  if (path === '/api/bots/chat') {
    const file = join(data, 'community.json')
    const readMessages = async () => {
      try { return JSON.parse(await readFile(file, 'utf8')) }
      catch (error) { if (error.code === 'ENOENT') return []; throw error }
    }
    if (req.method === 'GET') return json(res, 200, await readMessages())
    if (req.method === 'POST') {
      const body = await readBody(req)
      const removing = body.action === 'delete'
      if (removing && !admin) throw fault(403, 'Solo el administrador puede retirar mensajes del chat.')
      const text = typeof body.text === 'string' ? body.text.trim() : ''
      if (!removing && (!text || text.length > 500)) throw fault(400, 'Escribe un mensaje de hasta 500 caracteres.')
      if (operations.has('chat')) throw fault(409, 'El chat está ocupado. Intenta de nuevo.')
      operations.add('chat')
      try {
        const messages = await readMessages()
        const author = account?.username ?? 'admin'
        let result, updated
        if (removing) {
          updated = messages.filter(message => message.id !== body.id)
          if (updated.length === messages.length) throw fault(404, 'Mensaje no encontrado.')
          result = { removed: true }
        } else {
          const at = Date.now()
          if (messages.some(message => message.author === author && at - message.at < 3000)) {
            throw fault(429, 'Espera unos segundos antes de enviar otro mensaje.')
          }
          result = { id: randomUUID(), author, text, at }
          updated = [...messages, result].slice(-100)
        }
        await writeFile(file + '.tmp', JSON.stringify(updated), { mode: 0o600 })
        await rename(file + '.tmp', file)
        return json(res, removing ? 200 : 201, result)
      } finally { operations.delete('chat') }
    }
  }
  if (path === '/api/bots/reports') {
    const file = join(data, 'reports.json')
    const readReports = async () => {
      try { return JSON.parse(await readFile(file, 'utf8')) }
      catch (error) { if (error.code === 'ENOENT') return []; throw error }
    }
    const author = account?.username ?? 'admin'
    if (req.method === 'GET') return json(res, 200, (await readReports()).filter(report => admin || report.author === author))
    if (req.method === 'POST') {
      const body = await readBody(req)
      const offer = typeof body.offer === 'string' && Object.hasOwn(catalog, body.offer) ? catalog[body.offer] : null
      if (body.offer !== undefined && (!offer || typeof body.orderId !== 'string' || !/^[a-f0-9-]{36}$/.test(body.orderId))) {
        throw fault(400, 'Revisa el plan seleccionado y vuelve a intentar.')
      }
      if (offer && body.acceptTerms !== true) throw fault(400, 'Acepta los términos de compra para registrar tu pedido.')
      const email = typeof body.email === 'string' ? body.email.trim() : ''
      if (offer && (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/u.test(email))) {
        throw fault(400, 'Escribe un correo válido para recibir las instrucciones de pago.')
      }
      const kind = offer?.kind ?? body.kind
      const message = offer
        ? `Pedido pendiente de pago · ${offer.name} · ${offer.period} · ${formatPrice(offer.cents)}. Correo de contacto: ${email}.`
        : typeof body.message === 'string' ? body.message.trim() : ''
      if (!message || message.length > 1000 || !['problem', 'suggestion', 'premium', 'personalized', 'seller', 'seller-quota'].includes(kind)) {
        throw fault(400, 'Escribe un mensaje válido de hasta 1000 caracteres.')
      }
      if (operations.has('reports')) throw fault(409, 'Ya hay un reporte en curso. Intenta de nuevo.')
      operations.add('reports')
      try {
        const reports = await readReports()
        if (offer) {
          const existing = reports.find(report => report.author === author && report.orderId === body.orderId)
          if (existing) {
            if (existing.offer !== body.offer) throw fault(409, 'Este pedido ya corresponde a otro plan.')
            return json(res, 200, existing)
          }
        }
        if (reports.length >= 1000) throw fault(409, 'La bandeja de reportes está llena.')
        const at = Date.now()
        const report = { id: randomUUID(), kind, message, author, at,
          ...(offer && { orderId: body.orderId, offer: body.offer, acceptedAt: at }) }
        if (reports.some(entry => entry.author === author && report.at - entry.at < 10_000)) {
          throw fault(429, 'Espera unos segundos antes de enviar otro reporte.')
        }
        await writeFile(file + '.tmp', JSON.stringify([report, ...reports]), { mode: 0o600 })
        await rename(file + '.tmp', file)
        return json(res, 201, report)
      } finally { operations.delete('reports') }
    }
  }
  if (req.method === 'GET' && path === '/api/bots/commands') {
    try { return json(res, 200, await listCommands(source)) }
    catch (error) {
      if (error.code !== 'ENOENT') throw error
      throw fault(503, 'Princess2 no está disponible para cargar el buscador.')
    }
  }
  if (req.method === 'GET' && path === '/api/bots/backup') {
    if (!admin) throw fault(403, 'Solo el administrador puede descargar respaldos.')
    const backupAccounts = await readFile(join(data, 'accounts.json'), 'utf8').catch(error => {
      if (error.code !== 'ENOENT') throw error
      return '[]'
    })
    return json(res, 200, {
      version: 1, createdAt: new Date().toISOString(), accounts: JSON.parse(backupAccounts),
      premiumTokens: await premiumTokens.backup(),
      profiles: [...bots.values()].map(bot => ({ ...bot.profile, enabled: false, expiresAt: bot.expiresAt ?? null }))
    })
  }
  const match = /^\/api\/bots\/([a-f0-9-]{36})(?:\/(pair|channel|stop|restart|delete|commands))?$/.exec(path)
  const bot = match && bots.get(match[1])
  if (bot && !canAccess(bot)) throw fault(404, 'Socket no encontrado.')
  if (req.method === 'GET' && bot && !match[2]) return json(res, 200, view(bot))
  if (req.method !== 'POST' || (!bot && path !== '/api/bots')) throw fault(404, 'Ruta no encontrada.')
  const body = await readBody(req)
  const id = bot?.profile.id ?? randomUUID()
  const lock = !bot && account ? 'new:' + account.username : id
  if (operations.has(lock)) throw fault(409, 'Hay otra operación en curso.')
  operations.add(lock)
  try {
    if (account && !accounts.canRun(account.username)) throw fault(403, 'Tu acceso ya no está activo.')
    if (!bot && account && [...bots.values()].filter(canAccess).length >= account.botLimit) {
      throw fault(409, 'Alcanzaste el límite de sockets de tu cuenta.')
    }
    if (bot && bots.get(id) !== bot) throw fault(404, 'El socket ya no existe.')
    if (bot && match[2] === 'commands') {
      if (socketPlan(bot.profile) !== 'premium') throw fault(403, 'Editar comandos requiere un socket Premium.')
      await save(bot, { ...bot.profile, commandStyles: validateCommandStyles(body.commandStyles) })
      return json(res, 200, view(bot))
    }
    if (bot && match[2] === 'delete') {
      await save(bot, { ...bot.profile, enabled: false })
      await stopWorker(bot)
      const removed = join(data, '.deleted-' + id)
      await rename(join(data, id), removed)
      bots.delete(id)
      await rm(removed, { recursive: true, force: true }).catch(() => {
        console.warn('No se pudo limpiar por completo el directorio del socket eliminado.')
      })
      return json(res, 200, { deleted: id })
    }
    if (bot && match[2] === 'pair') {
      if (bot.worker) throw fault(409, 'Este socket ya tiene un proceso activo.')
      const number = phone(body.phone)
      const pairingMethod = body.method ?? 'code'
      if (!['code', 'qr'].includes(pairingMethod)) throw fault(400, 'Elige código o QR para vincular.')
      await bot.revocationWrite
      const revoked = bot.sessionRevoked || await isRevoked(id)
      if (!revoked && await hasSession(id) && number !== bot.profile.phone) throw fault(409, 'Este perfil ya tiene una sesión. Crea otro perfil para otro número.')
      if (revoked || body.resetSession === true) {
        await resetSession(id)
        bot.sessionRevoked = false
      }
      await bot.deadlineWrite
      // Las pausas conservan el plazo. Una activación posterior al vencimiento abre un período nuevo.
      if (expired(bot)) {
        await rm(deadlinePath(id), { force: true })
        bot.expiresAt = null
      }
      const free = socketPlan(bot.profile) === 'free'
      await save(bot, {
        ...bot.profile, phone: number, pairingMethod, enabled: true,
        ...(free && !bot.profile.owner && { owner: number }),
        joinClientGroup: free ? bot.profile.joinClientGroup === true : body.joinClientGroup === true
      })
      await start(bot)
      return json(res, 202, view(bot))
    }
    if (bot && match[2] === 'restart') {
      await bot.revocationWrite
      if (expired(bot)) throw fault(409, 'El plazo del socket venció. Actívalo desde Vincular WhatsApp.')
      if (!accounts.canRun(bot.profile.account)) throw fault(409, 'La cuenta del cliente ya no está activa.')
      if (!bot.profile.phone || bot.sessionRevoked || await isRevoked(id) || !await hasSession(id)) {
        throw fault(409, 'Este socket necesita vincular WhatsApp.')
      }
      if (bot.worker && bot.state !== 'connected') throw fault(409, 'Espera a que termine la conexión.')
      await stopWorker(bot)
      if (bot.sessionRevoked || await isRevoked(id)) throw fault(409, 'WhatsApp cerró la sesión. Vuelve a vincular el socket.')
      await save(bot, { ...bot.profile, enabled: true })
      record(bot, 'Reinicio solicitado desde el panel.')
      await start(bot)
      return json(res, 202, view(bot))
    }
    if (bot && match[2] === 'stop') {
      await save(bot, { ...bot.profile, enabled: false })
      await stopWorker(bot)
      bot.error = ''
      record(bot, 'Detenido desde el panel.')
      return json(res, 200, view(bot))
    }
    if (bot && match[2] === 'channel') {
      if (socketPlan(bot.profile) !== 'premium') throw fault(403, 'El canal personalizado requiere un socket Premium.')
      const url = channelUrl(body.channel)
      if (!url || url !== bot.profile.channel) throw fault(400, 'Guarda primero el enlace del canal.')
      const channelId = await getChannelId(url, canAccess)
      await save(bot, { ...bot.profile, channelId })
      if (bot.worker?.connected) bot.worker.send({ type: 'channel-config', id: channelId }, () => {})
      return json(res, 200, view(bot))
    }
    if (bot?.worker) throw fault(409, 'Detén el socket antes de editar su perfil.')
    const plan = body.plan ?? (bot ? socketPlan(bot.profile) : 'free')
    if (!['free', 'premium'].includes(plan)) throw fault(400, 'Elige un plan válido.')
    const delivery = body.premiumDelivery !== undefined
    if (delivery && (bot || plan !== 'premium' || body.premiumToken !== undefined)) {
      throw fault(400, 'Las entregas Premium se usan para crear un socket nuevo.')
    }
    const redeemToken = !bot && plan === 'premium' && (body.premiumToken !== undefined || !admin || delivery)
    const name = delivery ? '' : socketName(body.name)
    if (bot && socketPlan(bot.profile) === 'free') {
      if (plan !== 'free' || ['owner', 'photo', 'channel', 'durationMinutes', 'commandStyles', 'joinClientGroup'].some(field => body[field] !== undefined)) {
        throw fault(403, 'En el plan Gratis solo puedes cambiar el nombre del socket.')
      }
      await save(bot, { ...bot.profile, name, durationMinutes: connectionMinutes })
      return json(res, 200, view(bot))
    }
    if (!admin && (bot ? plan !== socketPlan(bot.profile) : plan === 'premium' && !body.premiumToken && !delivery)) {
      throw fault(403, 'Necesitas un token para activar un socket Premium.')
    }
    if (body.durationMinutes != null && body.durationMinutes !== '' && body.durationMinutes !== connectionMinutes) {
      throw fault(403, 'El tiempo de conexión está fijado en 30 días.')
    }
    if (!bot && plan === 'free') {
      if (body.photo || body.channel || body.commandStyles?.length || body.joinClientGroup) {
        throw fault(403, 'La personalización del perfil requiere un socket Premium.')
      }
      const entry = { state: 'offline', code: '', error: '' }
      await save(entry, {
        id, name, plan, owner: '', photo: '', channel: '', account: account?.username ?? null,
        channelId: '', phone: '', enabled: false, durationMinutes: connectionMinutes,
        pairingMethod: 'code', commandStyles: [], joinClientGroup: false
      })
      bots.set(id, entry)
      return json(res, 201, view(entry))
    }
    const channel = channelUrl(body.channel)
    const entry = bot ?? { state: 'offline', code: '', error: '' }
    const nextProfile = {
      id, name, owner: phone(body.owner), photo: photoData(body.photo), channel, plan,
      pairingMethod: bot?.profile.pairingMethod ?? 'code',
      account: bot?.profile.account ?? account?.username ?? null,
      channelId: channel === bot?.profile.channel ? bot.profile.channelId : '',
      phone: bot?.profile.phone || '', enabled: false, durationMinutes: connectionMinutes,
      commandStyles: body.commandStyles === undefined ? bot?.profile.commandStyles ?? [] : validateCommandStyles(body.commandStyles), joinClientGroup: bot?.profile.joinClientGroup === true
    }
    if (redeemToken) {
      const buyer = account?.username ?? 'admin'
      const savePremium = async design => {
        if (account && !accounts.canRun(account.username)) throw fault(403, 'Tu acceso ya no está activo.')
        if (design) {
          nextProfile.name = socketName(design.name)
          nextProfile.photo = photoData(design.photo)
          nextProfile.commandStyles = validateCommandStyles(design.commandStyles)
        }
        await save(entry, nextProfile)
      }
      if (delivery) await premiumTokens.redeemDelivery(body.premiumDelivery, buyer, savePremium)
      else await premiumTokens.redeem(body.premiumToken, buyer, savePremium)
    } else await save(entry, nextProfile)
    bots.set(id, entry)
    return json(res, bot ? 200 : 201, view(entry))
  } finally { operations.delete(lock) }
}

for (const id of await readdir(data)) {
  if (!/^[a-f0-9-]{36}$/.test(id)) continue
  try {
    const profile = JSON.parse(await readFile(join(data, id, 'profile.json'), 'utf8'))
    if (profile.id !== id) continue
    profile.durationMinutes = connectionMinutes
    const bot = { profile, state: 'offline', code: '', error: '', expiresAt: await readDeadline(id) }
    bot.history = await readFile(join(data, id, 'history.json'), 'utf8')
      .then(text => JSON.parse(text)).catch(() => [])
    if (!Array.isArray(bot.history)) bot.history = []
    bots.set(id, bot)
    if (accounts.canRun(profile.account) && !expired(bot) && profile.enabled && profile.phone && !await isRevoked(id) && await hasSession(id)) await start(bot).catch(() => { bot.error = 'No se pudo iniciar la sesión guardada.' })
  } catch { console.warn('No se pudo leer un perfil del panel.') }
}

function enforceAccountAccess() {
  for (const bot of bots.values()) {
    if (bot.worker && !accounts.canRun(bot.profile.account)) {
      bot.error = 'El acceso del cliente venció o está suspendido.'
      record(bot, bot.error)
      bot.code = ''
      bot.qr = ''
      bot.worker.kill()
    }
  }
}

setInterval(enforceAccountAccess, 5000).unref()

const assets = {
  '/': ['index.html', 'text/html'],
  '/app.js': ['app.js', 'text/javascript'],
  '/catalog.js': ['catalog.js', 'text/javascript'],
  '/styles.css': ['styles.css', 'text/css'],
  '/countries.json': ['countries.json', 'application/json'],
  '/panel-icons.woff2': ['panel-icons.woff2', 'font/woff2'],
  '/outfit.woff2': ['outfit.woff2', 'font/woff2'],
  '/princess-sticker.webp': ['princess-sticker.webp', 'image/webp'],
  '/princess-menu-sticker.webp': ['princess-menu-sticker.webp', 'image/webp'],
  '/princess.jpg': ['princess.jpg', 'image/jpeg'],
  '/princess-avatar.png': ['princess-avatar.png', 'image/png'],
  '/producto-gratis.webp': ['producto-gratis.webp', 'image/webp'],
  '/producto-premium.webp': ['producto-premium.webp', 'image/webp'],
  '/producto-vendedor.webp': ['producto-vendedor.webp', 'image/webp']
}
const server = createServer(async (req, res) => {
  res.setHeader('X-Content-Type-Options', 'nosniff')
  res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self' https://challenges.cloudflare.com; frame-src https://challenges.cloudflare.com; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'")
  res.setHeader('Referrer-Policy', 'no-referrer')
  const path = req.url.split('?')[0]
  if (path.startsWith('/api/')) {
    res.setHeader('Vary', 'Origin')
    const allowed = Boolean(req.headers.origin) && [publicAuth.frontend, 'https://pagina-public.vercel.app'].includes(req.headers.origin)
    if (allowed) res.setHeader('Access-Control-Allow-Origin', req.headers.origin)
    if (req.method === 'OPTIONS') {
      if (!allowed) return json(res, 403, { error: 'Origen no autorizado.' })
      res.writeHead(204, {
        'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
        'Access-Control-Allow-Headers': 'Authorization, Content-Type',
        'Access-Control-Max-Age': '600'
      })
      return res.end()
    }
  }
  try {
    if (path.startsWith('/api/')) return await api(req, res, path)
    if (req.method !== 'GET' || !Object.hasOwn(assets, path)) throw fault(404, 'Ruta no encontrada.')
    const [file, type] = assets[path]
    const content = await readFile(join(root, 'public', file))
    res.writeHead(200, { 'Content-Type': /^(image|font)\//.test(type) ? type : type + '; charset=utf-8', 'Cache-Control': 'no-cache' })
    res.end(content)
  } catch (error) {
    if (!error.status) console.error(error.message)
    if (!res.destroyed) json(res, error.status || 500, { error: error.status ? error.message : 'No se pudo completar la operación en el servidor.' })
  }
})

const port = Number(process.env.PORT || 3000)
const host = process.env.RENDER === 'true' ? '0.0.0.0' : process.env.HOST || '127.0.0.1'
server.listen(port, host, () => {
  const address = server.address()
  console.log(`Panel Princess listo en ${address.address}:${address.port}`)
})

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.once(signal, () => {
    for (const bot of bots.values()) bot.worker?.disconnect()
    server.close()
  })
}
