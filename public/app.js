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
let currentAccount = null
let botCount = 0
const states = {
  offline: 'Desconectado', connecting: 'Conectando', code: 'Esperando vínculo',
  connected: 'Conectado', expired: 'Vencido'
}
const expirationFormat = new Intl.DateTimeFormat('es', { dateStyle: 'medium', timeStyle: 'short' })

const themeButtons = document.querySelectorAll('[data-theme-choice]')
function applyTheme(theme) {
  document.documentElement.dataset.theme = theme
  document.querySelector('meta[name="theme-color"]').content = theme === 'dark' ? '#10101a' : '#f7f5fc'
  for (const button of themeButtons) {
    button.setAttribute('aria-pressed', String(button.dataset.themeChoice === theme))
  }
}
let savedTheme
try { savedTheme = localStorage.getItem('princess-theme') } catch {}
applyTheme(savedTheme === 'light' ? 'light' : 'dark')
for (const button of themeButtons) {
  button.addEventListener('click', () => {
    const theme = button.dataset.themeChoice
    applyTheme(theme)
    try { localStorage.setItem('princess-theme', theme) } catch {}
  })
}

const palette = $('color-palette')
const plane = $('palette-plane')
const hueInput = $('palette-hue')
const hexInput = $('panel-hex')
const slots = document.querySelectorAll('[data-palette-slot]')
const swatches = document.querySelectorAll('[data-panel-color]')
const defaultColors = ['#884fee', '#4e54d9']
const hexPattern = /^#[0-9a-f]{6}$/i
const clampUnit = value => Math.max(0, Math.min(1, value))
let paletteColors = [...defaultColors]
let customColors = false
let selectedColor = 0

function hexToHsv(hex) {
  const [red, green, blue] = hex.slice(1).match(/../g).map(value => parseInt(value, 16) / 255)
  const maximum = Math.max(red, green, blue)
  const delta = maximum - Math.min(red, green, blue)
  let hue = 0
  if (delta) {
    if (maximum === red) hue = (green - blue) / delta
    else if (maximum === green) hue = 2 + (blue - red) / delta
    else hue = 4 + (red - green) / delta
  }
  return { hue: (hue * 60 + 360) % 360, saturation: maximum ? delta / maximum : 0, value: maximum }
}

function hsvToHex({ hue, saturation, value }) {
  const channel = offset => {
    const sector = (offset + hue / 60) % 6
    const intensity = value * (1 - saturation * Math.max(0, Math.min(sector, 4 - sector, 1)))
    return Math.round(intensity * 255).toString(16).padStart(2, '0')
  }
  return '#' + channel(5) + channel(3) + channel(1)
}

try {
  const saved = localStorage.getItem('princess-panel-color')
  const colors = saved && hexPattern.test(saved) ? [saved, saved] : JSON.parse(saved)
  if (Array.isArray(colors) && colors.length === 2 && colors.every(color => typeof color === 'string' && hexPattern.test(color))) {
    paletteColors = colors.map(color => color.toLowerCase())
    customColors = true
  }
} catch {}

let hsv = hexToHsv(paletteColors[selectedColor])

function renderPalette() {
  const root = document.documentElement
  root.style.setProperty('--panel-accent', paletteColors[0])
  root.style.setProperty('--panel-secondary', paletteColors[1])
  root.toggleAttribute('data-custom-color', customColors)
  hueInput.value = Math.round(hsv.hue) % 360
  hexInput.value = paletteColors[selectedColor]
  plane.style.setProperty('--pick-hue', hsv.hue)
  plane.style.setProperty('--pick-x', hsv.saturation * 100 + '%')
  plane.style.setProperty('--pick-y', (1 - hsv.value) * 100 + '%')
  for (const [index, slot] of slots.entries()) {
    slot.style.setProperty('--swatch', paletteColors[index])
    slot.setAttribute('aria-pressed', String(index === selectedColor))
  }
  for (const swatch of swatches) {
    swatch.setAttribute('aria-pressed', String(swatch.dataset.panelColor === paletteColors[selectedColor]))
  }
}

function updatePalette({ reset = false } = {}) {
  if (reset) {
    paletteColors = [...defaultColors]
    customColors = false
    hsv = hexToHsv(paletteColors[selectedColor])
  } else {
    paletteColors[selectedColor] = hsvToHex(hsv)
    customColors = true
  }
  renderPalette()
  try {
    if (customColors) localStorage.setItem('princess-panel-color', JSON.stringify(paletteColors))
    else localStorage.removeItem('princess-panel-color')
  } catch {}
}

function useHex(color) {
  hsv = hexToHsv(color)
  updatePalette()
}

for (const [index, slot] of slots.entries()) {
  slot.addEventListener('click', () => {
    selectedColor = index
    hsv = hexToHsv(paletteColors[index])
    renderPalette()
  })
}
hueInput.addEventListener('input', () => {
  hsv.hue = Number(hueInput.value)
  updatePalette()
})
function pointColor(event) {
  const bounds = plane.getBoundingClientRect()
  hsv.saturation = clampUnit((event.clientX - bounds.left) / bounds.width)
  hsv.value = 1 - clampUnit((event.clientY - bounds.top) / bounds.height)
  updatePalette()
}
plane.addEventListener('pointerdown', event => {
  if (event.button !== 0) return
  plane.setPointerCapture(event.pointerId)
  pointColor(event)
})
plane.addEventListener('pointermove', event => {
  if (plane.hasPointerCapture(event.pointerId)) pointColor(event)
})
plane.addEventListener('keydown', event => {
  const step = event.shiftKey ? .1 : .02
  if (event.key === 'ArrowLeft') hsv.saturation = clampUnit(hsv.saturation - step)
  else if (event.key === 'ArrowRight') hsv.saturation = clampUnit(hsv.saturation + step)
  else if (event.key === 'ArrowDown') hsv.value = clampUnit(hsv.value - step)
  else if (event.key === 'ArrowUp') hsv.value = clampUnit(hsv.value + step)
  else return
  event.preventDefault()
  updatePalette()
})
hexInput.addEventListener('change', () => {
  const value = '#' + hexInput.value.trim().replace(/^#/, '').toLowerCase()
  if (hexPattern.test(value)) useHex(value)
  else hexInput.value = paletteColors[selectedColor]
})
for (const swatch of swatches) {
  swatch.style.setProperty('--swatch', swatch.dataset.panelColor)
  swatch.addEventListener('click', () => useHex(swatch.dataset.panelColor))
}
$('reset-panel-color').addEventListener('click', () => updatePalette({ reset: true }))
document.addEventListener('pointerdown', event => {
  if (palette.open && !palette.contains(event.target)) palette.open = false
})
palette.addEventListener('keydown', event => {
  if (event.key !== 'Escape') return
  palette.open = false
  palette.querySelector('summary').focus()
})
renderPalette()

async function request(path, body) {
  const headers = token ? { Authorization: 'Bearer ' + token } : {}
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
    if (response.status === 401) {
      showLogin()
      status('login-status', data.error, true)
    }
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
  document.body.removeAttribute('data-panel-open')
  setMenu(false)
  $('navigation').hidden = true
  $('menu-toggle').hidden = true
  $('session-button').hidden = true
  $('access').hidden = false
  $('users-nav').hidden = true
  for (const view of document.querySelectorAll('[data-panel-view]')) view.hidden = true
  $('user-form').reset()
  $('user-list').replaceChildren()
  renderBotList('active-bots', 'active-empty', [], true)
  renderBotList('bots', 'bots-empty', [], false)
  status('active-status')
  status('bots-status')
  botCount = 0
  profile = null
  currentAccount = null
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
  $('reset-session').hidden = !profile?.phone || active
  $('phone').disabled = active
  $('join-client-group').disabled = active
  status('group-join-status', {
    joined: 'El bot se unió al grupo de clientes.',
    unconfirmed: 'WhatsApp no confirmó el ingreso. Revisa si el grupo requiere aprobación.',
    failed: 'WhatsApp no pudo completar el ingreso automático al grupo.'
  }[profile?.groupJoinStatus] ?? '')
  $('stop').hidden = !active
  $('restart-bot').hidden = !profile?.phone || !['offline', 'connected'].includes(state)
  $('bot-activity').hidden = !profile
  const history = (profile?.history || []).map(entry => {
    const item = document.createElement('li')
    item.textContent = `${expirationFormat.format(entry.at)} · ${entry.event}`
    return item
  })
  if (!history.length) {
    const empty = document.createElement('li')
    empty.textContent = 'Aún no hay actividad registrada.'
    history.push(empty)
  }
  $('bot-history').replaceChildren(...history)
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

const originalReply = '{respuesta}'

function addCommandStyle({ command = '', template = '', find = '', replace = '' } = {}) {
  const row = $('command-style-row').content.firstElementChild.cloneNode(true)
  const commandInput = row.querySelector('.command-name')
  const templateInput = row.querySelector('textarea')
  const preview = row.querySelector('.command-style-preview p')
  commandInput.value = command ? '.' + command : ''
  templateInput.value = template
  row.querySelector('[data-find]').value = find
  row.querySelector('[data-replace]').value = replace

  function renderPreview() {
    preview.replaceChildren()
    const sample = row.querySelector('[data-original-sample]').value
    const search = row.querySelector('[data-find]').value
    const replacement = row.querySelector('[data-replace]').value
    const original = search ? sample.replaceAll(search, () => replacement) : sample
    const text = (templateInput.value || (sample ? originalReply : 'Tu mensaje aparecerá aquí.'))
      .replace(/[{](respuesta|usuario)[}]/g, (token, variable) =>
        variable === 'usuario' ? '@TuNombre' : sample ? original : token)
    for (const part of text.split(/(\{respuesta\}|\*[^*\n]+\*|_[^_\n]+_)/g)) {
      if (part === originalReply) {
        const original = document.createElement('span')
        original.textContent = 'Respuesta original del bot'
        original.className = 'command-preview-original'
        preview.append(original)
      } else if (part.length > 2 && (part.startsWith('*') && part.endsWith('*') || part.startsWith('_') && part.endsWith('_'))) {
        const format = document.createElement(part.startsWith('*') ? 'strong' : 'em')
        format.textContent = part.slice(1, -1)
        preview.append(format)
      } else {
        preview.append(part)
      }
    }
  }

  templateInput.addEventListener('input', renderPreview)
  for (const input of row.querySelectorAll('[data-original-sample], [data-find], [data-replace]')) {
    input.addEventListener('input', renderPreview)
  }
  const favoriteKey = () => `princess-design:${currentAccount?.username ?? 'admin'}:${commandInput.value.trim().replace(/^\./, '').toLowerCase()}`
  row.querySelector('[data-favorite-save]').addEventListener('click', () => {
    if (!commandInput.reportValidity()) return
    try {
      localStorage.setItem(favoriteKey(), JSON.stringify({
        template: templateInput.value,
        find: row.querySelector('[data-find]').value,
        replace: row.querySelector('[data-replace]').value
      }))
      status('commands-status', 'Diseño favorito guardado en este navegador.')
    } catch { status('commands-status', 'No se pudo guardar el diseño favorito.', true) }
  })
  row.querySelector('[data-favorite-load]').addEventListener('click', () => {
    if (!commandInput.reportValidity()) return
    try {
      const favorite = JSON.parse(localStorage.getItem(favoriteKey()))
      if (!favorite) return status('commands-status', 'Aún no hay un favorito para este comando.')
      templateInput.value = favorite.template
      row.querySelector('[data-find]').value = favorite.find
      row.querySelector('[data-replace]').value = favorite.replace
      renderPreview()
      status('commands-status', 'Favorito cargado. Pulsa «Guardar comandos» para aplicarlo.')
    } catch { status('commands-status', 'No se pudo cargar el diseño favorito.', true) }
  })
  function insertVariable(variable, newLine = false) {
    const { selectionStart, selectionEnd, value, maxLength } = templateInput
    const separator = newLine && selectionStart && value[selectionStart - 1] !== '\n' ? '\n' : ''
    const insertion = separator + variable
    if (value.length - (selectionEnd - selectionStart) + insertion.length > maxLength) {
      templateInput.setCustomValidity('Deja espacio para insertar esta variable.')
      templateInput.reportValidity()
      templateInput.setCustomValidity('')
      return
    }
    templateInput.setRangeText(insertion, selectionStart, selectionEnd, 'end')
    templateInput.focus()
    renderPreview()
  }
  row.querySelector('[data-insert-original]').addEventListener('click', () => insertVariable(originalReply, true))
  row.querySelector('[data-insert-user]').addEventListener('click', () => insertVariable('{usuario}'))
  row.querySelector('[data-remove-style]').addEventListener('click', () => row.remove())
  renderPreview()
  $('command-styles').append(row)
  return commandInput
}

let commandCatalog = []
let commandLoad = 0

function openCommandStyle(command = '') {
  if ($('command-fields').disabled) return
  const existing = [...$('command-styles').querySelectorAll('.command-name')]
    .find(input => input.value.trim().toLowerCase() === '.' + command)
  if (command && existing) {
    existing.closest('.command-style-row').querySelector('textarea').focus()
    return
  }
  if ($('command-styles').childElementCount < 100) addCommandStyle({ command }).focus()
}

function searchWords(value) {
  return value.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').match(/[a-z0-9]+/g) || []
}

function renderCommandResults() {
  const results = $('command-results')
  results.replaceChildren()
  const ignored = new Set(['quiero', 'como', 'para', 'el', 'la', 'un', 'una', 'de', 'mi', 'que', 'comando', 'buscar'])
  const words = searchWords($('command-search').value).filter(word => !ignored.has(word))
  const matches = commandCatalog.map(item => {
    const haystack = searchWords(item.command + ' ' + item.description)
    const score = words.reduce((total, word) => total + (item.command === word ? 5 :
      haystack.some(term => term.startsWith(word) || word.startsWith(term) && term.length >= 4) ? 1 : 0), 0)
    return { ...item, score }
  }).filter(item => !words.length || item.score).sort((a, b) => b.score - a.score)
  for (const item of matches.slice(0, 24)) {
    const button = document.createElement('button')
    button.type = 'button'
    button.className = 'secondary'
    button.textContent = '.' + item.command
    button.title = item.description
    button.addEventListener('click', () => openCommandStyle(item.command))
    results.append(button)
  }
  if (matches.length > 24 || !matches.length) {
    const hint = document.createElement('small')
    hint.textContent = matches.length ? `24 de ${matches.length} resultados. Escribe más para acotar.` : 'Sin coincidencias. Si conoces el nombre, usa «Editar por nombre».'
    results.append(hint)
  }
}

async function loadCommandBot() {
  const version = ++commandLoad
  const id = $('command-bot').value
  $('command-fields').disabled = true
  $('add-command-style').disabled = true
  $('command-styles').replaceChildren()
  if (!id) return
  try {
    const bot = await request('/' + id)
    if (version !== commandLoad) return
    for (const style of bot.commandStyles || []) addCommandStyle(style)
    $('command-fields').disabled = false
    $('add-command-style').disabled = false
    status('commands-status')
  } catch (error) {
    if (version === commandLoad) status('commands-status', error.message, true)
  }
}

async function showCommands(version) {
  const select = $('command-bot')
  commandCatalog = []
  $('command-results').replaceChildren()
  status('commands-status')
  select.disabled = true
  select.replaceChildren(new Option('Cargando bots…', ''))
  await loadCommandBot()
  const bots = await request('')
  if (version !== selection) return
  select.replaceChildren(new Option(bots.length ? 'Elige un bot' : 'No hay bots guardados', ''))
  select.disabled = bots.length === 0
  for (const bot of bots) select.add(new Option(bot.name, bot.id))
  if (bots.length === 1) {
    select.value = bots[0].id
    await loadCommandBot()
  }
  if (!bots.length) status('commands-status', 'Crea un bot para poder personalizar sus comandos.')
  const catalog = await request('/commands')
  if (version !== selection) return
  commandCatalog = catalog
  renderCommandResults()
}

$('command-search').addEventListener('input', renderCommandResults)
$('command-bot').addEventListener('change', loadCommandBot)
$('add-command-style').addEventListener('click', () => openCommandStyle())
$('command-form').addEventListener('submit', async event => {
  event.preventDefault()
  const id = $('command-bot').value
  const version = commandLoad
  $('save-command-styles').disabled = true
  try {
    const commandStyles = [...$('command-styles').children].map(row => ({
      command: row.querySelector('.command-name').value.trim().replace(/^\./, '').toLowerCase(),
      template: row.querySelector('textarea').value.trim() || originalReply,
      find: row.querySelector('[data-find]').value,
      replace: row.querySelector('[data-replace]').value
    }))
    await request('/' + id + '/commands', { commandStyles })
    if (version === commandLoad) status('commands-status', 'Cambios guardados. Vuelve a iniciar el bot para aplicarlos.')
  } catch (error) {
    if (version === commandLoad) status('commands-status', error.message, true)
  } finally { $('save-command-styles').disabled = false }
})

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

function setMenu(open) {
  $('navigation').toggleAttribute('data-open', open)
  $('menu-toggle').setAttribute('aria-expanded', String(open))
  $('menu-toggle').setAttribute('aria-label', open ? 'Cerrar menú' : 'Abrir menú')
}

function showView(id) {
  for (const view of document.querySelectorAll('[data-panel-view]')) view.hidden = view.id !== id
  for (const button of $('navigation').querySelectorAll('[data-view]')) {
    if (button.dataset.view === id) button.setAttribute('aria-current', 'page')
    else button.removeAttribute('aria-current')
  }
  setMenu(false)
  window.scrollTo(0, 0)
  $(id).querySelector('h1').focus({ preventScroll: true })
}

async function openBot(id, statusId) {
  const version = ++selection
  try {
    const next = await request('/' + id)
    if (version !== selection) return
    showProfile(next)
    status(statusId)
    showView('editor-view')
  } catch (error) {
    if (version === selection) status(statusId, error.message, true)
  }
}

function renderBotList(id, empty, bots, activeOnly) {
  const list = $(id)
  list.replaceChildren()
  list.hidden = bots.length === 0
  $(empty).hidden = bots.length > 0
  for (const bot of bots) {
    const item = document.createElement('li')
    const icon = document.createElement('span')
    icon.className = 'bot-initial'
    icon.setAttribute('aria-hidden', 'true')
    icon.textContent = bot.name.trim().match(/^./u)?.[0].toUpperCase() || 'P'
    const detail = document.createElement('div')
    detail.className = 'bot-list-detail'
    const name = document.createElement('strong')
    name.textContent = bot.name
    detail.append(name)
    if (bot.state === 'connected') {
      const description = document.createElement('small')
      description.textContent = bot.expiresAt ? 'Se apaga el ' + expirationFormat.format(bot.expiresAt) : 'Sin límite de tiempo'
      detail.append(description)
    }
    const stateLabel = document.createElement('span')
    stateLabel.className = 'pill'
    stateLabel.dataset.state = bot.state
    stateLabel.textContent = states[bot.state] || states.offline
    const button = document.createElement('button')
    button.type = 'button'
    button.className = 'secondary'
    button.textContent = 'Ver perfil'
    button.setAttribute('aria-label', 'Ver perfil de ' + bot.name)
    button.addEventListener('click', () => openBot(bot.id, activeOnly ? 'active-status' : 'bots-status'))
    item.append(icon, detail, stateLabel, button)
    list.append(item)
  }
}

async function refreshList() {
  const session = token
  const bots = await request('')
  if (session !== token) return
  botCount = bots.length
  const soon = timestamp => timestamp != null && timestamp > Date.now() && timestamp - Date.now() <= 3 * 86_400_000
  const notices = bots.filter(bot => soon(bot.expiresAt))
    .map(bot => `${bot.name} se apaga el ${expirationFormat.format(bot.expiresAt)}.`)
  if (soon(currentAccount?.expiresAt)) notices.unshift(`Tu plan vence el ${expirationFormat.format(currentAccount.expiresAt)}.`)
  const noticeList = $('panel-notices')
  noticeList.hidden = !notices.length
  noticeList.replaceChildren(...notices.map(message => {
    const item = document.createElement('li')
    item.textContent = message
    return item
  }))
  renderAccountSummary()
  const stamp = JSON.stringify(bots.map(({ id, name, state, expiresAt }) => [id, name, state, expiresAt]))
  if (stamp === listStamp) return
  listStamp = stamp
  const active = bots.filter(bot => bot.state === 'connected')
  $('active-count').textContent = String(active.length)
  $('saved-count').textContent = String(bots.length)
  $('pending-count').textContent = String(bots.filter(bot => ['connecting', 'code'].includes(bot.state)).length)
  renderBotList('active-bots', 'active-empty', active, true)
  renderBotList('bots', 'bots-empty', bots, false)
}

function renderAccountSummary() {
  const account = currentAccount
  const username = account?.username ?? 'admin'
  $('account-name').textContent = username
  $('session-name').textContent = username
  $('session-initial').textContent = username[0].toUpperCase()
  $('account-quota').textContent = account ? `${botCount}/${account.botLimit}` : `${botCount} · Sin límite`
  $('account-expiration').textContent = account ? 'Vence el ' + expirationFormat.format(account.expiresAt) : ''
  if (!account) {
    $('account-time').textContent = 'Sin vencimiento'
    return
  }
  const remaining = account.expiresAt - Date.now()
  const hours = Math.max(0, Math.ceil(remaining / 3_600_000))
  const days = Math.floor(hours / 24)
  $('account-time').textContent = remaining <= 0 ? 'Vencido'
    : remaining < 3_600_000 ? 'Menos de 1 hora'
    : days ? `${days} ${days === 1 ? 'día' : 'días'} y ${hours % 24} h`
    : `${hours} h`
}

async function openPanel() {
  const { admin, account } = await request('/account')
  currentAccount = account
  await refreshList()
  $('users-nav').hidden = !admin
  showProfile(null)
  $('access').hidden = true
  document.body.setAttribute('data-panel-open', '')
  $('navigation').hidden = false
  $('menu-toggle').hidden = false
  $('session-button').hidden = false
  $('dashboard').hidden = false
  showView('active-view')
}

$('login').addEventListener('submit', async event => {
  event.preventDefault()
  const button = $('login-submit')
  if (button.disabled) return
  const username = $('username').value.trim()
  const password = $('token').value
  token = ''
  button.disabled = true
  button.textContent = 'Conectando…'
  $('render-access').hidden = true
  status('login-status', 'Esperando al servidor. Si estaba inactivo, puede tardar alrededor de un minuto.')
  try {
    const session = await request('/login', { username, password })
    token = session.admin ? password : session.token
    await openPanel()
    sessionStorage.setItem('princess-panel-key', token)
    $('login').reset()
    status('login-status')
  } catch (error) {
    status('login-status', error.message, true)
    $('render-access').hidden = !apiOrigin || !/servidor|HTTP/.test(error.message)
  } finally {
    button.disabled = false
    button.textContent = 'Entrar'
  }
})
function renderUserAction() {
  const action = $('user-action').value
  const withPassword = action === 'create' || action === 'password'
  const withDays = action === 'create' || action === 'renew'
  const withPlan = withDays || action === 'limit'
  $('user-days-field').hidden = !withDays
  $('user-days').labels[0].textContent = action === 'renew' ? 'Días a añadir' : 'Días de acceso'
  $('user-password-field').hidden = !withPassword
  $('user-password').required = withPassword
  $('user-password').disabled = !withPassword
  $('user-plan').hidden = !withPlan
  $('user-days').required = withDays
  $('user-limit').required = withPlan
  $('user-days').disabled = !withDays
  $('user-limit').disabled = !withPlan
}

let userDirectory = []
let userBots = []

async function refreshUsers() {
  const session = token
  const [users, bots] = await Promise.all([request('/users'), request('')])
  if (session !== token) return
  userDirectory = users.sort((a, b) => a.username.localeCompare(b.username))
  userBots = bots
  renderUsers()
}

function renderUsers() {
  const search = $('user-search').value.trim().toLowerCase()
  const filter = $('user-filter').value
  const stateOf = user => user.suspended ? 'Suspendido' : user.expiresAt <= Date.now() ? 'Vencido' : 'Activo'
  const users = userDirectory.filter(user => user.username.includes(search) && (!filter || stateOf(user) === filter))
  $('user-list').replaceChildren()
  $('users-empty').hidden = users.length > 0
  $('users-empty').textContent = userDirectory.length ? 'No hay usuarios que coincidan.' : 'Aún no has creado usuarios.'
  for (const user of users) {
    const button = document.createElement('button')
    button.type = 'button'
    button.className = 'secondary'
    const name = document.createElement('strong')
    name.textContent = user.username
    const info = document.createElement('small')
    const owned = userBots.filter(bot => bot.account === user.username)
    info.textContent = `${stateOf(user)} · ${owned.length}/${user.botLimit} bots · ${expirationFormat.format(user.expiresAt)}`
    const row = document.createElement('li')
    row.append(name, info, button)
    button.textContent = 'Editar'
    button.setAttribute('aria-label', `Editar ${user.username}`)
    button.addEventListener('click', () => {
      $('user-action').value = user.suspended ? 'resume' : 'renew'
      $('user-name').value = user.username
      $('user-limit').value = user.botLimit
      renderUserAction()
      $('user-action').focus()
    })
    const remove = document.createElement('button')
    remove.type = 'button'
    remove.className = 'secondary danger'
    remove.textContent = 'Eliminar'
    remove.setAttribute('aria-label', `Eliminar ${user.username}`)
    remove.addEventListener('click', async () => {
      if (!confirm(`¿Eliminar a ${user.username}? Perderá el acceso y sus bots se detendrán. Sus perfiles seguirán disponibles para el administrador.`)) return
      remove.disabled = true
      try {
        await request('/users', { action: 'delete', username: user.username })
        if ($('user-name').value.trim().toLowerCase() === user.username) {
          $('user-form').reset()
          renderUserAction()
        }
        await refreshUsers()
        status('user-status', 'Usuario eliminado.')
      } catch (error) {
        status('user-status', error.message, true)
      } finally { remove.disabled = false }
    })
    const details = document.createElement('details')
    const summary = document.createElement('summary')
    summary.textContent = 'Ver bots'
    details.append(summary)
    for (const bot of owned) {
      const link = document.createElement('button')
      link.type = 'button'
      link.className = 'link-button'
      link.textContent = bot.name
      link.addEventListener('click', () => openBot(bot.id, 'user-status'))
      details.append(link)
    }
    if (!owned.length) details.append('Este usuario aún no tiene bots.')
    row.append(remove, details)
    $('user-list').append(row)
  }
}

$('user-search').addEventListener('input', renderUsers)
$('user-filter').addEventListener('change', renderUsers)
$('export-backup').addEventListener('click', async () => {
  const button = $('export-backup')
  button.disabled = true
  try {
    const backup = await request('/backup')
    const url = URL.createObjectURL(new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json' }))
    const link = document.createElement('a')
    link.href = url
    link.download = `princess-respaldo-${backup.createdAt.slice(0, 10)}.json`
    link.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
    status('backup-status', 'Respaldo preparado.')
  } catch (error) {
    status('backup-status', error.message, true)
  } finally { button.disabled = false }
})

$('user-action').addEventListener('change', renderUserAction)
renderUserAction()
$('user-form').addEventListener('submit', async event => {
  event.preventDefault()
  const action = $('user-action').value
  const body = { action, username: $('user-name').value }
  if (action === 'create' || action === 'password') body.password = $('user-password').value
  if (action === 'create' || action === 'renew') {
    body.days = Number($('user-days').value)
  }
  if (action === 'create' || action === 'renew' || action === 'limit') body.botLimit = Number($('user-limit').value)
  $('user-submit').disabled = true
  try {
    await request('/users', body)
    $('user-password').value = ''
    status('user-status', 'Usuario actualizado.')
    await refreshUsers()
  } catch (error) {
    status('user-status', error.message, true)
  } finally { $('user-submit').disabled = false }
})

$('menu-toggle').addEventListener('click', () => setMenu(!$('navigation').hasAttribute('data-open')))
const mobileNavigation = window.matchMedia('(max-width: 800px)')
mobileNavigation.addEventListener('change', () => setMenu(false))
document.addEventListener('pointerdown', event => {
  const nav = $('navigation')
  if (nav.hasAttribute('data-open') && !nav.contains(event.target) && !$('menu-toggle').contains(event.target)) setMenu(false)
})
document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && $('navigation').hasAttribute('data-open')) {
    setMenu(false)
    $('menu-toggle').focus()
  }
})
$('logout').addEventListener('click', showLogin)
for (const button of document.querySelectorAll('[data-view]')) {
  button.addEventListener('click', async () => {
    const id = button.dataset.view
    const version = ++selection
    if (id === 'editor-view') showProfile(null)
    showView(id)
    try {
      if (id === 'users-view') {
        await refreshUsers()
      } else if (id === 'commands-view') {
        await showCommands(version)
      } else if (id === 'account-view') {
        const { account } = await request('/account')
        if (version !== selection) return
        currentAccount = account
        await refreshList()
        if (version === selection) status('account-status')
      }
    } catch (error) {
      if (version === selection) status(id === 'commands-view' ? 'commands-status' : id === 'users-view' ? 'user-status' : 'account-status', error.message, true)
    }
  })
}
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

async function pairBot(resetSession = false) {
  if (!profile || $('request-code').disabled) return
  const version = selection
  $('request-code').disabled = true
  $('reset-session').disabled = true
  status('pair-status', 'Iniciando la vinculación…')
  try {
    const next = await request('/' + profile.id + '/pair', {
      phone: $('phone').value,
      joinClientGroup: $('join-client-group').checked,
      resetSession
    })
    if (version === selection) showProfile(next)
  } catch (error) {
    if (version === selection) {
      renderState()
      status('pair-status', error.message, true)
    }
  } finally {
    $('reset-session').disabled = false
  }
}
$('pair').addEventListener('submit', event => {
  event.preventDefault()
  void pairBot()
})
$('reset-session').addEventListener('click', () => {
  if (!$('pair').reportValidity()) return
  if (window.confirm('¿Reemplazar la sesión de WhatsApp de este bot? Su perfil y su tiempo de conexión se conservarán.')) {
    void pairBot(true)
  }
})

async function pauseBot() {
  const version = selection
  const next = await request('/' + profile.id + '/stop', {})
  if (version !== selection) return false
  showProfile(next)
  return true
}

$('restart-bot').addEventListener('click', async () => {
  if (!profile) return
  const version = selection
  $('restart-bot').disabled = true
  try {
    const next = await request('/' + profile.id + '/restart', {})
    if (version === selection) showProfile(next)
  } catch (error) {
    if (version === selection) status('pair-status', error.message, true)
  } finally { $('restart-bot').disabled = false }
})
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
