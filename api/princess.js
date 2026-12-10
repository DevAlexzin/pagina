function reply(res, status, message) {
  res.status(status).json({ error: message })
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store')
  if (!['GET', 'POST'].includes(req.method)) return reply(res, 405, 'Método no permitido.')
  const path = req.query.path ?? ''
  if (typeof path !== 'string' || !/^(?:[a-f0-9-]{36}(?:\/(?:pair|channel|stop))?)?$/.test(path)) {
    return reply(res, 404, 'Ruta no encontrada.')
  }

  let origin
  try {
    origin = new URL(process.env.PRINCESS_API_ORIGIN || 'https://pagina-dmiv.onrender.com')
    if (origin.protocol !== 'https:' || origin.username || origin.password ||
        origin.pathname !== '/' || origin.search || origin.hash) throw new Error()
  } catch {
    return reply(res, 503, 'El panel todavía no está conectado al servidor de Princess.')
  }

  try {
    const headers = { Authorization: req.headers.authorization || '' }
    let body
    if (req.method === 'POST') {
      headers['Content-Type'] = 'application/json'
      body = typeof req.body === 'string' ? req.body : JSON.stringify(req.body ?? {})
    }
    const destination = new URL('/api/bots' + (path ? '/' + path : ''), origin)
    const result = await fetch(destination, {
      method: req.method, headers, body, redirect: 'error', signal: AbortSignal.timeout(55_000)
    })
    if (!result.headers.get('content-type')?.includes('application/json')) {
      return reply(res, 502, 'El servidor de Princess devolvió una respuesta inesperada.')
    }
    return res.status(result.status).json(await result.json())
  } catch {
    return reply(res, 502, 'No se pudo contactar con el servidor de Princess.')
  }
}
