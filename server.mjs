import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { existsSync, readFileSync } from 'node:fs'
import { extname, join, normalize } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = fileURLToPath(new URL('.', import.meta.url))
const PUBLIC_DIR = join(ROOT, 'public')
const MAX_BYTES = 25 * 1024 * 1024
const TIMEOUT_MS = 120_000

loadEnv(join(ROOT, '.env'))

const PORT = Number(process.env.PORT) || 3005

const PROVIDERS = {
  openai: {
    keyName: 'OPENAI_API_KEY',
    model: () => process.env.OPENAI_TRANSCRIBE_MODEL || 'gpt-transcribe',
    transcribe: transcribeOpenAI,
  },
  groq: {
    keyName: 'GROQ_API_KEY',
    model: () => process.env.GROQ_TRANSCRIBE_MODEL || 'whisper-large-v3-turbo',
    transcribe: transcribeGroq,
  },
  gemini: {
    keyName: 'GEMINI_API_KEY',
    model: () => process.env.GEMINI_TRANSCRIBE_MODEL || 'gemini-3.5-transcribe',
    transcribe: transcribeGemini,
  },
}

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
}

function loadEnv(path) {
  if (!existsSync(path)) return
  for (const line of readFileSync(path, 'utf8').split(/\r?\n/)) {
    const match = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/)
    if (!match) continue
    const [, key, raw] = match
    const value = raw.replace(/^(['"])(.*)\1$/, '$2')
    if (process.env[key] === undefined) process.env[key] = value
  }
}

function sendJson(res, status, body) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' })
  res.end(JSON.stringify(body))
}

async function readBody(req) {
  const chunks = []
  let size = 0
  for await (const chunk of req) {
    size += chunk.length
    if (size > MAX_BYTES) throw new HttpError(413, 'Arquivo maior que 25 MB.')
    chunks.push(chunk)
  }
  return Buffer.concat(chunks)
}

class HttpError extends Error {
  constructor(status, message) {
    super(message)
    this.status = status
  }
}

function normalizeAudio(fileName, mimeType) {
  const base = (fileName || 'audio').replace(/[^\w.\-]/g, '_')
  const type = (mimeType || '').split(';')[0].trim().toLowerCase()
  if (/\.opus$/i.test(base) || type === 'audio/opus') {
    return { fileName: base.replace(/\.opus$/i, '') + '.ogg', mimeType: 'audio/ogg' }
  }
  return { fileName: base, mimeType: type || 'application/octet-stream' }
}

async function postJson(url, init) {
  const res = await fetch(url, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS) })
  const json = await res.json().catch(() => ({}))
  if (!res.ok) {
    const message = json?.error?.message || json?.error || `HTTP ${res.status}`
    throw new HttpError(502, typeof message === 'string' ? message : JSON.stringify(message))
  }
  return json
}

async function transcribeOpenAICompatible({ url, key, model, audio, fields }) {
  const form = new FormData()
  form.append('model', model)
  form.append('file', new Blob([audio.buffer], { type: audio.mimeType }), audio.fileName)
  for (const [name, value] of fields) form.append(name, value)
  const json = await postJson(url, {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}` },
    body: form,
  })
  return json.text ?? ''
}

function transcribeOpenAI({ key, model, audio }) {
  const fields = model === 'gpt-transcribe' ? [['languages[]', 'pt']] : [['language', 'pt']]
  return transcribeOpenAICompatible({
    url: 'https://api.openai.com/v1/audio/transcriptions',
    key,
    model,
    audio,
    fields,
  })
}

function transcribeGroq({ key, model, audio }) {
  return transcribeOpenAICompatible({
    url: 'https://api.groq.com/openai/v1/audio/transcriptions',
    key,
    model,
    audio,
    fields: [
      ['language', 'pt'],
      ['response_format', 'json'],
    ],
  })
}

async function transcribeGemini({ key, model, audio }) {
  const json = await postJson('https://generativelanguage.googleapis.com/v1beta/interactions', {
    method: 'POST',
    headers: { 'x-goog-api-key': key, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model,
      input: [{ type: 'audio', data: audio.buffer.toString('base64'), mime_type: audio.mimeType }],
      generation_config: { transcription_config: { language_codes: ['pt-BR'] } },
    }),
  })
  if (typeof json.output_text === 'string') return json.output_text
  return (json.steps ?? [])
    .flatMap(step => step.content ?? [])
    .filter(content => content.type === 'text' && typeof content.text === 'string')
    .map(content => content.text)
    .join('\n')
}

async function handleTranscribe(req, res, providerId) {
  const provider = PROVIDERS[providerId]
  if (!provider) throw new HttpError(404, 'Serviço desconhecido.')

  const key = process.env[provider.keyName]?.trim()
  if (!key) throw new HttpError(400, `Configure ${provider.keyName} no arquivo .env e reinicie o servidor.`)

  const buffer = await readBody(req)
  if (buffer.length === 0) throw new HttpError(400, 'Nenhum áudio enviado.')

  const audio = {
    buffer,
    ...normalizeAudio(
      decodeURIComponent(req.headers['x-file-name'] || 'audio'),
      req.headers['content-type'],
    ),
  }
  const model = provider.model()
  const startedAt = performance.now()
  const text = await provider.transcribe({ key, model, audio })

  sendJson(res, 200, {
    provider: providerId,
    model,
    text: text.trim(),
    ms: Math.round(performance.now() - startedAt),
  })
}

async function serveStatic(res, pathname) {
  const relative = pathname === '/' ? 'index.html' : pathname.slice(1)
  const filePath = normalize(join(PUBLIC_DIR, relative))
  if (!filePath.startsWith(PUBLIC_DIR) || !existsSync(filePath)) {
    throw new HttpError(404, 'Não encontrado.')
  }
  const content = await readFile(filePath)
  res.writeHead(200, { 'Content-Type': MIME_TYPES[extname(filePath)] ?? 'application/octet-stream' })
  res.end(content)
}

createServer(async (req, res) => {
  const { pathname } = new URL(req.url, `http://${req.headers.host}`)
  try {
    if (req.method === 'GET' && pathname === '/api/config') {
      return sendJson(
        res,
        200,
        Object.fromEntries(
          Object.entries(PROVIDERS).map(([id, p]) => [
            id,
            { configured: Boolean(process.env[p.keyName]?.trim()), model: p.model() },
          ]),
        ),
      )
    }
    const match = pathname.match(/^\/api\/transcrever\/([a-z]+)$/)
    if (req.method === 'POST' && match) return await handleTranscribe(req, res, match[1])
    if (req.method === 'GET') return await serveStatic(res, pathname)
    throw new HttpError(405, 'Método não permitido.')
  } catch (error) {
    const status = error instanceof HttpError ? error.status : 500
    if (status === 500) console.error(error)
    sendJson(res, status, { error: error.message || 'Erro inesperado.' })
  }
}).listen(PORT, '127.0.0.1', () => {
  console.log(`POC de transcrição rodando em http://localhost:${PORT}`)
})
