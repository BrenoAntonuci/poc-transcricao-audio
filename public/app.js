const PROVIDERS = [
  {
    id: 'openai',
    name: 'OpenAI',
    cost: seconds => (seconds / 60) * 0.0045,
  },
  {
    id: 'groq',
    name: 'Groq',
    cost: seconds => (Math.max(seconds, 10) / 3600) * 0.04,
  },
  {
    id: 'gemini',
    name: 'Gemini',
    cost: seconds => (seconds / 60) * 0.005,
  },
]

// ponytail: cotação fixa (04/12/2026); atualize aqui quando o dólar mudar bastante.
const USD_TO_BRL = 5.7

const MIME_BY_EXTENSION = {
  ogg: 'audio/ogg',
  opus: 'audio/ogg',
  mp3: 'audio/mpeg',
  m4a: 'audio/mp4',
  wav: 'audio/wav',
  webm: 'audio/webm',
  flac: 'audio/flac',
}

const state = { audio: null, duration: null, recorder: null }

const fileInput = document.getElementById('file-input')
const dropzone = document.getElementById('dropzone')
const recordButton = document.getElementById('record-button')
const recordLabel = document.getElementById('record-label')
const preview = document.getElementById('audio-preview')
const player = document.getElementById('audio-player')
const meta = document.getElementById('audio-meta')
const reference = document.getElementById('reference')
const providersEl = document.getElementById('providers')
const template = document.getElementById('provider-template')

const cards = new Map()

function formatSeconds(seconds) {
  if (!Number.isFinite(seconds)) return '—'
  const m = Math.floor(seconds / 60)
  const s = Math.round(seconds % 60)
  return m > 0 ? `${m}min ${s}s` : `${s}s`
}

function formatUsd(value) {
  return `US$ ${value.toLocaleString('pt-BR', { minimumFractionDigits: 4, maximumFractionDigits: 4 })}`
}

function formatBrl(usd) {
  return (usd * USD_TO_BRL).toLocaleString('pt-BR', {
    style: 'currency',
    currency: 'BRL',
    minimumFractionDigits: 4,
    maximumFractionDigits: 4,
  })
}

function mimeFor(blob, name) {
  if (blob.type) return blob.type
  const extension = name.split('.').pop()?.toLowerCase()
  return MIME_BY_EXTENSION[extension] ?? 'application/octet-stream'
}

function words(text) {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .split(/\s+/)
    .filter(Boolean)
}

function wordErrorRate(referenceText, hypothesisText) {
  const ref = words(referenceText)
  const hyp = words(hypothesisText)
  if (ref.length === 0) return null
  let previous = Array.from({ length: hyp.length + 1 }, (_, j) => j)
  for (let i = 1; i <= ref.length; i++) {
    const current = [i]
    for (let j = 1; j <= hyp.length; j++) {
      const substitution = previous[j - 1] + (ref[i - 1] === hyp[j - 1] ? 0 : 1)
      current[j] = Math.min(previous[j] + 1, current[j - 1] + 1, substitution)
    }
    previous = current
  }
  return previous[hyp.length] / ref.length
}

async function readDuration(url) {
  const probe = new Audio()
  probe.preload = 'metadata'
  probe.src = url
  await new Promise((resolve, reject) => {
    probe.onloadedmetadata = resolve
    probe.onerror = () => reject(new Error('Não foi possível ler o áudio.'))
  })
  if (Number.isFinite(probe.duration)) return probe.duration
  await new Promise(resolve => {
    probe.ontimeupdate = () => {
      probe.ontimeupdate = null
      resolve()
    }
    probe.currentTime = Number.MAX_SAFE_INTEGER
  })
  return Number.isFinite(probe.duration) ? probe.duration : null
}

async function setAudio(blob, name) {
  if (blob.size > 25 * 1024 * 1024) {
    alert('O arquivo passa de 25 MB.')
    return
  }
  if (player.src) URL.revokeObjectURL(player.src)
  const url = URL.createObjectURL(blob)
  state.audio = { blob, name, type: mimeFor(blob, name) }
  state.duration = await readDuration(url).catch(() => null)
  player.src = url
  preview.hidden = false
  meta.textContent = `${name} · ${formatSeconds(state.duration)} · ${(blob.size / 1024).toFixed(0)} KB`
  for (const card of cards.values()) resetCard(card)
  refreshButtons()
}

function resetCard(card) {
  card.result.hidden = true
  card.error.hidden = true
}

function refreshButtons() {
  for (const [id, card] of cards) {
    card.button.disabled = !state.audio || !card.configured || card.loading
    card.button.textContent = card.loading ? 'Transcrevendo…' : `Transcrever com ${card.name}`
    card.root.classList.toggle('is-loading', card.loading)
    if (!card.configured) card.button.title = `Configure a chave de ${id} no .env`
  }
}

function renderWer(card) {
  if (!card.lastText) return
  const rate = reference.value.trim() ? wordErrorRate(reference.value, card.lastText) : null
  card.wer.textContent = rate === null ? '—' : `${(rate * 100).toFixed(1).replace('.', ',')}%`
}

async function transcribe(provider) {
  const card = cards.get(provider.id)
  if (!state.audio) return
  card.loading = true
  resetCard(card)
  refreshButtons()
  try {
    const res = await fetch(`/api/transcrever/${provider.id}`, {
      method: 'POST',
      headers: {
        'Content-Type': state.audio.type,
        'X-File-Name': encodeURIComponent(state.audio.name),
      },
      body: state.audio.blob,
    })
    const data = await res.json()
    if (!res.ok) throw new Error(data.error || `Erro ${res.status}`)
    card.lastText = data.text
    card.text.textContent = data.text || '(nenhuma fala reconhecida)'
    card.time.textContent = `${(data.ms / 1000).toFixed(1).replace('.', ',')} s`
    const usd = state.duration ? provider.cost(state.duration) : null
    card.cost.textContent = usd === null ? '—' : formatUsd(usd)
    card.costBrl.textContent = usd === null ? '' : `≈ ${formatBrl(usd)}`
    card.model.textContent = data.model
    renderWer(card)
    card.result.hidden = false
  } catch (error) {
    card.error.textContent = error.message
    card.error.hidden = false
  } finally {
    card.loading = false
    refreshButtons()
  }
}

async function toggleRecording() {
  if (state.recorder) {
    state.recorder.stop()
    return
  }
  let stream
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: true })
  } catch {
    alert('Não foi possível acessar o microfone.')
    return
  }
  const mimeType = ['audio/webm;codecs=opus', 'audio/ogg;codecs=opus', 'audio/webm'].find(type =>
    MediaRecorder.isTypeSupported(type),
  )
  const recorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined)
  const chunks = []
  recorder.ondataavailable = event => chunks.push(event.data)
  recorder.onstop = async () => {
    stream.getTracks().forEach(track => track.stop())
    state.recorder = null
    recordButton.classList.remove('is-recording')
    recordLabel.textContent = 'Gravar pelo microfone'
    const type = recorder.mimeType.split(';')[0]
    const extension = type.includes('ogg') ? 'ogg' : 'webm'
    await setAudio(new Blob(chunks, { type }), `gravacao.${extension}`)
  }
  recorder.start()
  state.recorder = recorder
  recordButton.classList.add('is-recording')
  recordLabel.textContent = 'Parar gravação'
}

async function init() {
  const config = await fetch('/api/config').then(res => res.json())
  for (const provider of PROVIDERS) {
    const root = template.content.firstElementChild.cloneNode(true)
    const card = {
      root,
      name: provider.name,
      configured: config[provider.id]?.configured ?? false,
      loading: false,
      lastText: null,
      button: root.querySelector('.transcribe-button'),
      model: root.querySelector('.provider-model'),
      result: root.querySelector('.result'),
      text: root.querySelector('.result-text'),
      time: root.querySelector('.metric-time'),
      cost: root.querySelector('.metric-cost'),
      costBrl: root.querySelector('.metric-cost-brl'),
      wer: root.querySelector('.metric-wer'),
      error: root.querySelector('.error'),
    }
    root.querySelector('.provider-name').textContent = provider.name
    card.model.textContent = config[provider.id]?.model ?? ''
    const badge = root.querySelector('.badge')
    badge.textContent = card.configured ? 'Chave configurada' : 'Sem chave no .env'
    badge.classList.add(card.configured ? 'badge-ok' : 'badge-off')
    card.button.addEventListener('click', () => transcribe(provider))
    cards.set(provider.id, card)
    providersEl.append(root)
  }
  refreshButtons()
}

fileInput.addEventListener('change', () => {
  const file = fileInput.files?.[0]
  if (file) setAudio(file, file.name)
})

dropzone.addEventListener('dragover', event => {
  event.preventDefault()
  dropzone.classList.add('is-over')
})
dropzone.addEventListener('dragleave', () => dropzone.classList.remove('is-over'))
dropzone.addEventListener('drop', event => {
  event.preventDefault()
  dropzone.classList.remove('is-over')
  const file = event.dataTransfer?.files?.[0]
  if (file) setAudio(file, file.name)
})

recordButton.addEventListener('click', toggleRecording)
reference.addEventListener('input', () => cards.forEach(renderWer))

init()
