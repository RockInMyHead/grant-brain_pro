import tls from 'node:tls'
import { randomBytes, createHash } from 'node:crypto'
import { verificationLetter } from './mail-template.mjs'

const digest = (token) => createHash('sha256').update(token).digest('hex')

export function mailConfigured() {
  return Boolean(process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASS)
}

export function publicOrigin(req) {
  if (process.env.PUBLIC_ORIGIN) return process.env.PUBLIC_ORIGIN.replace(/\/$/, '')
  const proto = process.env.COOKIE_SECURE === '1' ? 'https' : 'http'
  return proto + '://' + req.headers.host
}

function readReply(socket) {
  return new Promise((resolve, reject) => {
    let buf = ''
    const onData = (chunk) => {
      buf += chunk.toString('utf8')
      const lines = buf.split(/\r?\n/).filter(Boolean)
      const last = lines.at(-1) || ''
      if (/^\d{3} /.test(last)) {
        socket.off('data', onData)
        socket.off('error', onError)
        resolve({ code: Number(last.slice(0, 3)), text: buf })
      }
    }
    const onError = (err) => {
      socket.off('data', onData)
      reject(err)
    }
    socket.on('data', onData)
    socket.on('error', onError)
  })
}

async function command(socket, line, expect) {
  if (line !== null) socket.write(line + '\r\n')
  const reply = await readReply(socket)
  if (expect && reply.code !== expect) {
    const err = new Error('SMTP ' + reply.code)
    err.code = 'SMTP'
    throw err
  }
  return reply
}

function wrapBase64(value) {
  return Buffer.from(value, 'utf8')
    .toString('base64')
    .replace(/(.{76})/g, '$1\r\n')
    .trim()
}

export async function sendMail({ to, subject, text, html }) {
  const host = process.env.SMTP_HOST
  const port = Number(process.env.SMTP_PORT || 465)
  const user = process.env.SMTP_USER
  const pass = process.env.SMTP_PASS
  const from = process.env.SMTP_FROM || user
  if (!host || !user || !pass) throw new Error('Почта не настроена.')

  const socket = tls.connect({ host, port, servername: host })
  socket.setTimeout(20000, () => socket.destroy(new Error('SMTP timeout')))
  try {
    await new Promise((resolve, reject) => {
      socket.once('secureConnect', resolve)
      socket.once('error', reject)
    })
    await command(socket, null, 220)
    await command(socket, 'EHLO grantbrain.ru', 250)
    await command(socket, 'AUTH LOGIN', 334)
    await command(socket, Buffer.from(user).toString('base64'), 334)
    await command(socket, Buffer.from(pass).toString('base64'), 235)
    await command(socket, 'MAIL FROM:<' + user + '>', 250)
    await command(socket, 'RCPT TO:<' + to + '>', 250)
    await command(socket, 'DATA', 354)
    const headers = [
      'From: ' + from,
      'To: ' + to,
      'Subject: =?UTF-8?B?' + Buffer.from(subject).toString('base64') + '?=',
      'MIME-Version: 1.0',
    ]
    let payload
    if (html) {
      const boundary = 'gb_' + randomBytes(12).toString('hex')
      payload = [
        ...headers,
        'Content-Type: multipart/alternative; boundary="' + boundary + '"',
        '',
        '--' + boundary,
        'Content-Type: text/plain; charset=UTF-8',
        'Content-Transfer-Encoding: base64',
        '',
        wrapBase64(text),
        '--' + boundary,
        'Content-Type: text/html; charset=UTF-8',
        'Content-Transfer-Encoding: base64',
        '',
        wrapBase64(html),
        '--' + boundary + '--',
        '.',
      ].join('\r\n')
    } else {
      payload = [
        ...headers,
        'Content-Type: text/plain; charset=UTF-8',
        'Content-Transfer-Encoding: 8bit',
        '',
        text.replace(/^\./gm, '..'),
        '.',
      ].join('\r\n')
    }
    await command(socket, payload, 250)
    await command(socket, 'QUIT', 221).catch(() => {})
  } finally {
    socket.end()
  }
}

export function createEmailToken() {
  const token = randomBytes(32).toString('hex')
  return { token, hash: digest(token) }
}

export function emailTokenHash(token) {
  return typeof token === 'string' && /^[a-f0-9]{64}$/.test(token) ? digest(token) : ''
}

export async function sendVerificationEmail(req, email, token) {
  const origin = publicOrigin(req)
  const link = origin + '/api/verify?token=' + token
  await sendMail({
    to: email,
    subject: 'Подтвердите почту на Grantbrain',
    text:
      'Здравствуйте!\n\n' +
      'Чтобы завершить регистрацию на Grantbrain, откройте ссылку:\n' +
      link +
      '\n\nСсылка действует 24 часа. Если вы не регистрировались, просто проигнорируйте это письмо.\n',
    html: verificationLetter({ origin, link }),
  })
}
