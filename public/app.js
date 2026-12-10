const $ = id => document.getElementById(id)
const apiOrigin = location.origin === 'https://pagina-public.vercel.app'
  ? 'https://pagina-dmiv.onrender.com'
  : ''
let token = sessionStorage.getItem('princess-panel-key') || ''
let profile = null
let photo = ''
let refreshTimer
let selection = 0
let listStamp = ''
const states = {
  offline: 'Desconectado', connecting: 'Conectando', code: 'Esperando vínculo',
  connected: 'Conectado', expired: 'Vencido'
}
const expirationFormat = new Intl.DateTimeFormat('es', { dateStyle: 'medium', timeStyle: 'short' })

async function request(path, body) {
  const headers = { Authorization: 'Bearer ' + token }
  if (body !== undefined) headers['Content-Type'] = 'application/json'
  const response = await fetch(apiOrigin + '/api/bots' + path, {
    method: body === undefined ? 'GET' : 'POST', headers, body: JSON.stringify(body),
    signal: AbortSignal.timeout(75_000)
  }).catch(() => {
    throw new Error('No se pudo conectar al servidor. Si estaba inactivo, puede tardar alrededor de un minuto en despertar.')
  })
  const data = await response.json().catch(() => {
    throw new Error(`La API del panel no respondió con el formato esperado (HTTP ${response.status}). Si Render estaba inactivo, espera un minuto y vuelve a intentar.`)
  })
  if (!response.ok) {
    if (response.status === 401) showLogin()
    throw new Error(data.error)
  }
  return data
}

function status(id, message = '', error = false) {
  $(id).textContent = message
  $(id).dataset.error = String(error)
}

function showLogin() {
  ++selection
  clearTimeout(refreshTimer)
  token = ''
  sessionStorage.removeItem('princess-panel-key')
  listStamp = ''
  $('dashboard').hidden = true
  $('navigation').hidden = true
  $('access').hidden = false
}

function preview() {
  $('photo-preview').hidden = !photo
  if (photo) $('photo-preview').src = photo
  else $('photo-preview').removeAttribute('src')
  $('initial').hidden = Boolean(photo)
  $('initial').textContent = $('name').value.trim().slice(0, 1).toUpperCase() || 'P'
  $('remove-photo').hidden = !photo
}

function renderState() {
  const state = profile?.state ?? 'offline'
  const active = ['connecting', 'code', 'connected'].includes(state)
  $('page-title').textContent = profile?.name ?? 'Nuevo bot'
  $('connection-state').dataset.state = state
  $('connection-state').textContent = states[state]
  $('profile-actions').hidden = !profile
  $('expiration').hidden = !profile?.expiresAt
  $('expiration').textContent = profile?.expiresAt
    ? (state === 'expired' ? 'Venció el ' : 'Se apaga el ') + expirationFormat.format(profile.expiresAt)
    : ''
  $('profile-fields').disabled = active
  $('request-code').disabled = !profile || active
  $('phone').disabled = active
  $('join-client-group').disabled = active
  status('group-join-status', {
    joined: 'El bot se unió al grupo de clientes.',
    unconfirmed: 'WhatsApp no confirmó el ingreso. Revisa si el grupo requiere aprobación.',
    failed: 'WhatsApp no pudo completar el ingreso automático al grupo.'
  }[profile?.groupJoinStatus] ?? '')
  $('stop').hidden = !active
  $('pair-code').hidden = !profile?.code
  $('code').textContent = profile?.code || ''
  $('lookup').disabled = !profile?.channel
  $('channel-id').textContent = profile?.channelId || ''
  status('pair-status', profile?.error || (state === 'connecting' ? 'Esperando respuesta de WhatsApp…' : ''), Boolean(profile?.error))
}

function scheduleRefresh() {
  clearTimeout(refreshTimer)
  if (!profile || ['offline', 'expired'].includes(profile.state)) return
  const version = selection
  const id = profile.id
  refreshTimer = setTimeout(async () => {
    try {
      const next = await request('/' + id)
      if (version !== selection) return
      profile = next
      renderState()
    } catch (error) {
      if (version === selection) status('pair-status', error.message, true)
    }
    if (version === selection) scheduleRefresh()
  }, 1700)
}

function showProfile(next) {
  profile = next
  $('name').value = next?.name || ''
  $('owner').value = next?.owner || ''
  $('channel').value = next?.channel || ''
  $('phone').value = next?.phone || ''
  $('join-client-group').checked = next?.joinClientGroup === true
  const minutes = next?.durationMinutes
  const unit = !minutes || minutes % 1440 === 0 ? 1440 : minutes % 60 === 0 ? 60 : 1
  $('duration-unit').value = unit
  $('duration').value = minutes ? minutes / unit : ''
  $('photo').value = ''
  photo = next?.photo || ''
  status('profile-status')
  preview()
  renderState()
  scheduleRefresh()
}

async function refreshList() {
  const bots = await request('')
  const stamp = JSON.stringify([profile?.id, bots.map(({ id, name, state }) => [id, name, state])])
  if (stamp === listStamp) return bots
  listStamp = stamp
  $('bots').replaceChildren()
  for (const bot of bots.sort((a, b) => Number(b.state === 'connected') - Number(a.state === 'connected'))) {
    const button = document.createElement('button')
    button.type = 'button'
    button.className = 'bot'
    button.dataset.state = bot.state
    const name = document.createElement('span')
    name.textContent = bot.name
    const state = document.createElement('small')
    state.textContent = states[bot.state]
    button.append(name, state)
    button.setAttribute('aria-current', String(profile?.id === bot.id))
    button.addEventListener('click', async () => {
      const version = ++selection
      try {
        const next = await request('/' + bot.id)
        if (version !== selection) return
        showProfile(next)
        for (const item of $('bots').children) item.setAttribute('aria-current', String(item === button))
      } catch (error) {
        if (version === selection) status('profile-status', error.message, true)
      }
    })
    $('bots').append(button)
  }
  return bots
}

async function openPanel() {
  const bots = await refreshList()
  if (bots.length) {
    showProfile(await request('/' + bots[0].id))
    $('bots').firstChild.setAttribute('aria-current', 'true')
  } else showProfile(null)
  $('access').hidden = true
  $('navigation').hidden = false
  $('dashboard').hidden = false
}

$('login').addEventListener('submit', async event => {
  event.preventDefault()
  const button = $('login-submit')
  if (button.disabled) return
  const key = $('token').value.trim()
  token = key
  button.disabled = true
  button.textContent = 'Conectando…'
  $('render-access').hidden = true
  status('login-status', 'Esperando al servidor. Si estaba inactivo, puede tardar alrededor de un minuto.')
  try {
    await openPanel()
    sessionStorage.setItem('princess-panel-key', key)
    $('login').reset()
    status('login-status')
  } catch (error) {
    status('login-status', error.message, true)
    $('render-access').hidden = !apiOrigin || !token
  } finally {
    button.disabled = false
    button.textContent = 'Entrar'
  }
})
$('logout').addEventListener('click', showLogin)
$('new-bot').addEventListener('click', () => {
  ++selection
  showProfile(null)
  for (const item of $('bots').children) item.setAttribute('aria-current', 'false')
  $('name').focus()
})
$('name').addEventListener('input', preview)
$('photo').addEventListener('change', async () => {
  const file = $('photo').files[0]
  if (!file) return
  if (file.size > 2_000_000 || !/^image\/(jpeg|png|webp)$/.test(file.type)) {
    $('photo').value = ''
    return status('profile-status', 'Elige una imagen JPG, PNG o WebP de hasta 2 MB.', true)
  }
  const version = selection
  const reader = new FileReader()
  reader.addEventListener('load', () => {
    if (version !== selection) return
    photo = reader.result
    preview()
    status('profile-status')
  })
  reader.readAsDataURL(file)
})
$('remove-photo').addEventListener('click', () => {
  photo = ''
  $('photo').value = ''
  preview()
})

$('profile').addEventListener('submit', async event => {
  event.preventDefault()
  const version = selection
  $('save').disabled = true
  try {
    const next = await request(profile ? '/' + profile.id : '', {
      name: $('name').value, owner: $('owner').value, channel: $('channel').value, photo,
      durationMinutes: $('duration').value === '' ? null : Number($('duration').value) * Number($('duration-unit').value)
    })
    if (version === selection) {
      showProfile(next)
      status('profile-status', 'Perfil guardado.')
    }
    await refreshList()
  } catch (error) {
    if (version === selection) status('profile-status', error.message, true)
  } finally { $('save').disabled = false }
})

$('pair').addEventListener('submit', async event => {
  event.preventDefault()
  if (!profile) return
  const version = selection
  $('request-code').disabled = true
  status('pair-status', 'Iniciando la vinculación…')
  try {
    const next = await request('/' + profile.id + '/pair', { phone: $('phone').value, joinClientGroup: $('join-client-group').checked })
    if (version === selection) {
      showProfile(next)
      renderState()
    }
  } catch (error) {
    if (version === selection) {
      renderState()
      status('pair-status', error.message, true)
    }
  }
})
async function pauseBot() {
  const version = selection
  const next = await request('/' + profile.id + '/stop', {})
  if (version !== selection) return false
  showProfile(next)
  return true
}

$('stop').addEventListener('click', async () => {
  $('stop').disabled = true
  try { await pauseBot() } catch (error) {
    status('pair-status', error.message, true)
  } finally { $('stop').disabled = false }
})
$('edit').addEventListener('click', async () => {
  $('edit').disabled = true
  try {
    if ($('profile-fields').disabled) {
      if (!window.confirm('Para editar el perfil, el bot se detendrá. ¿Continuar?')) return
      if (!await pauseBot()) return
    }
    $('name').focus()
  } catch (error) {
    status('profile-status', error.message, true)
  } finally { $('edit').disabled = false }
})
$('delete').addEventListener('click', async () => {
  if (!window.confirm(`¿Eliminar «${profile.name}» y su sesión guardada?`)) return
  const version = selection
  $('delete').disabled = true
  try {
    await request('/' + profile.id + '/delete', {})
    if (version === selection) {
      ++selection
      showProfile(null)
      status('profile-status', 'Bot eliminado.')
    }
    await refreshList()
  } catch (error) {
    if (version === selection) status('profile-status', error.message, true)
  } finally { $('delete').disabled = false }
})
setInterval(() => {
  if (!$('dashboard').hidden) refreshList().catch(() => {})
}, 5000)
$('lookup').addEventListener('click', async () => {
  const version = selection
  $('lookup').disabled = true
  status('profile-status', 'Consultando a WhatsApp…')
  try {
    const next = await request('/' + profile.id + '/channel', { channel: $('channel').value })
    if (version === selection) {
      profile = next
      status('profile-status', 'ID del canal verificado.')
    }
  } catch (error) {
    if (version === selection) status('profile-status', error.message, true)
  } finally {
    if (version === selection) renderState()
  }
})
$('copy').addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText($('code').textContent.replace('-', ''))
    status('pair-status', 'Código copiado.')
  } catch { status('pair-status', 'Puedes seleccionar y copiar el código manualmente.', true) }
})

if (token) openPanel().catch(error => {
  showLogin()
  status('login-status', error.message, true)
})
