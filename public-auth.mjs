import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'

const turnstileOrigin = 'https://challenges.cloudflare.com'
const noncePattern = /^[A-Za-z0-9_-]{43}$/
const randomNonce = () => randomBytes(32).toString('base64url')
const challengeFor = value => createHash('sha256').update(value).digest('base64url')
const providerInfo = {
  google: {
    authorize: 'https://accounts.google.com/o/oauth2/v2/auth',
    token: 'https://oauth2.googleapis.com/token',
    user: 'https://openidconnect.googleapis.com/v1/userinfo',
    scope: 'openid'
  },
  github: {
    authorize: 'https://github.com/login/oauth/authorize',
    token: 'https://github.com/login/oauth/access_token',
    user: 'https://api.github.com/user',
    scope: 'read:user'
  }
}

function readOrigin(value) {
  try {
    const url = new URL(value)
    if (url.href !== url.origin + '/' || url.username || url.password) return null
    if (url.protocol === 'https:' || (url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname))) return url.origin
  } catch {}
  return null
}

export function createPublicAuth(settings, { fault, accounts, fetch: get = fetch }) {
  const frontend = readOrigin(settings.PANEL_PUBLIC_ORIGIN)
  const backend = readOrigin(settings.PANEL_AUTH_ORIGIN ?? settings.RENDER_EXTERNAL_URL)
  const hosts = [frontend, backend].filter(Boolean).map(origin => new URL(origin).hostname)
  const captcha = hosts.length > 0 && settings.TURNSTILE_SITE_KEY && settings.TURNSTILE_SECRET_KEY
  const providers = new Map()
  if (captcha && frontend && backend) {
    for (const [id, urls] of Object.entries(providerInfo)) {
      const prefix = id.toUpperCase()
      const clientId = settings[prefix + '_CLIENT_ID']
      const clientSecret = settings[prefix + '_CLIENT_SECRET']
      if (clientId && clientSecret) providers.set(id, { ...urls, clientId, clientSecret, callback: backend + '/api/bots/auth/callback/' + id })
    }
  }

  const pending = new Map()
  const exchanges = new Map()
  let captchaChecks = 0

  async function jsonRequest(url, options) {
    try {
      const response = await get(url, { ...options, signal: AbortSignal.timeout(10_000), redirect: 'error' })
      if (!response.ok) throw new Error()
      return await response.json()
    } catch {
      throw fault(502, 'El servicio de verificación no respondió. Intenta de nuevo.')
    }
  }

  async function verifyCaptcha(value, action) {
    if (!captcha) return
    if (typeof value !== 'string' || !value || value.length > 2048) throw fault(400, 'Completa la verificación de seguridad.')
    if (captchaChecks >= 32) throw fault(429, 'Hay varias verificaciones en curso. Intenta de nuevo.')
    captchaChecks++
    try {
      const result = await jsonRequest(turnstileOrigin + '/turnstile/v0/siteverify', {
        method: 'POST',
        body: new URLSearchParams({ secret: settings.TURNSTILE_SECRET_KEY, response: value })
      })
      if (result?.success !== true || result.action !== action || !hosts.includes(result.hostname)) {
        throw fault(400, 'La verificación de seguridad no es válida. Complétala otra vez.')
      }
    } finally { captchaChecks-- }
  }

  function prune(records) {
    for (const [key, value] of records) {
      if (value.until <= Date.now()) records.delete(key)
    }
  }

  function returnUrl(params) {
    if (!frontend) throw fault(404, 'Acceso externo no disponible.')
    const url = new URL(frontend)
    url.hash = new URLSearchParams(params).toString()
    return url.href
  }

  async function callback(provider, params) {
    const state = params.get('state')
    const entry = pending.get(state)
    if (!entry || entry.provider !== provider || entry.until <= Date.now()) {
      return returnUrl({ oauth_error: 'expired' })
    }
    pending.delete(state)
    const code = params.get('code')
    if (!code || code.length > 1024 || params.has('error')) return returnUrl({ oauth_error: 'cancelled' })
    const config = providers.get(provider)
    try {
      const token = await jsonRequest(config.token, {
        method: 'POST',
        headers: { Accept: 'application/json' },
        body: new URLSearchParams({
          grant_type: 'authorization_code', code, client_id: config.clientId, client_secret: config.clientSecret,
          redirect_uri: config.callback, code_verifier: entry.verifier
        })
      })
      if (typeof token?.access_token !== 'string' || !token.access_token) throw new Error()
      const user = await jsonRequest(config.user, {
        headers: { Accept: 'application/json', Authorization: 'Bearer ' + token.access_token }
      })
      const subject = provider === 'google' ? user?.sub : Number.isSafeInteger(user?.id) ? String(user.id) : null
      if (typeof subject !== 'string' || !/^\d{1,64}$/.test(subject)) throw new Error()
      prune(exchanges)
      if (exchanges.size >= 1000) return returnUrl({ oauth_error: 'unavailable' })
      const exchange = randomNonce()
      const expires = Date.now() + 90_000
      exchanges.set(exchange, { provider, subject, browserChallenge: entry.browserChallenge, until: expires })
      return returnUrl({ oauth_exchange: exchange })
    } catch {
      return returnUrl({ oauth_error: 'failed' })
    }
  }

  return {
    frontend,
    config: { captchaSiteKey: captcha ? settings.TURNSTILE_SITE_KEY : null, registration: Boolean(captcha), providers: [...providers.keys()] },
    verifyCaptcha,
    async register(body) {
      if (!captcha) throw fault(503, 'El registro requiere configurar la verificación de seguridad.')
      if (body.acceptTerms !== true) throw fault(400, 'Acepta los términos para crear una cuenta.')
      await verifyCaptcha(body.captcha, 'register')
      return accounts.register(body.username, body.password)
    },
    async start(body) {
      const config = providers.get(body.provider)
      if (!config) throw fault(503, 'Ese proveedor de acceso aún no está configurado.')
      if (typeof body.challenge !== 'string' || !noncePattern.test(body.challenge)) throw fault(400, 'No se pudo iniciar el acceso en este navegador.')
      await verifyCaptcha(body.captcha, 'login')
      prune(pending)
      if (pending.size >= 1000) throw fault(429, 'Hay varios accesos pendientes. Intenta de nuevo.')
      const state = randomNonce()
      const verifier = randomNonce()
      pending.set(state, { provider: body.provider, browserChallenge: body.challenge, verifier, until: Date.now() + 10 * 60_000 })
      const url = new URL(config.authorize)
      url.search = new URLSearchParams({
        client_id: config.clientId, redirect_uri: config.callback, response_type: 'code', scope: config.scope,
        state, code_challenge: challengeFor(verifier), code_challenge_method: 'S256'
      })
      if (body.provider === 'google') url.searchParams.set('prompt', 'select_account')
      return url.href
    },
    callback,
    async exchange(body) {
      const { code, verifier } = body
      const entry = typeof code === 'string' && noncePattern.test(code) ? exchanges.get(code) : null
      if (!entry || entry.until <= Date.now() || typeof verifier !== 'string' || !noncePattern.test(verifier) ||
          !timingSafeEqual(Buffer.from(challengeFor(verifier)), Buffer.from(entry.browserChallenge))) {
        throw fault(400, 'El enlace de acceso venció o se abrió en otro navegador. Vuelve a iniciar sesión.')
      }
      exchanges.delete(code)
      return accounts.socialLogin({ provider: entry.provider, subject: entry.subject })
    }
  }
}
