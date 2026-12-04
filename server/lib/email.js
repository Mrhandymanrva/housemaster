/**
 * Outbound email with attachments — the Home Health Check report and the
 * Mr. Handyman referral.
 *
 * Two transports, no dependency:
 *   resend  HTTP API. No SMTP egress needed, which matters on container hosts.
 *   smtp    for an office already sending through Microsoft 365 / Google Workspace.
 *           A minimal ESMTP + STARTTLS client over node:net / node:tls.
 *
 * Credentials are environment variables, never database rows — the same rule
 * as the ISN keys. The sender address is not a secret and lives in Settings,
 * with EMAIL_FROM as the fallback.
 *
 *   EMAIL_PROVIDER   resend | smtp | none   (optional — inferred from what is set)
 *   RESEND_API_KEY
 *   SMTP_HOST, SMTP_PORT (587), SMTP_USER, SMTP_PASSWORD, SMTP_SECURE (true for 465)
 *   EMAIL_FROM, EMAIL_REPLY_TO
 */
import net from 'node:net';
import tls from 'node:tls';

const env = (k) => String(process.env[k] ?? '').trim();
export const isValidEmail = (v) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(v || '').trim());

/** "Name <addr@host>" → "addr@host" */
export function bareAddress(value) {
  const m = /<([^>]+)>/.exec(value || '');
  return (m ? m[1] : value || '').trim();
}

export function provider() {
  const explicit = env('EMAIL_PROVIDER').toLowerCase();
  if (['resend', 'smtp', 'none'].includes(explicit)) return explicit;
  if (env('RESEND_API_KEY')) return 'resend';
  if (env('SMTP_HOST')) return 'smtp';
  return 'none';
}

/** Can a report go out, and if not, the sentence that says why. */
export function emailStatus(sender = {}) {
  const p = provider();
  const from = (sender.from || env('EMAIL_FROM')).trim();
  if (p === 'none') {
    return { configured: false, provider: p, from,
      detail: 'Email is not set up. Add RESEND_API_KEY (or the SMTP_ settings) to the server\'s environment.' };
  }
  if (!from || !isValidEmail(bareAddress(from))) {
    return { configured: false, provider: p, from,
      detail: 'No "send from" address. Set it in Settings → Health Check; the provider must allow sending as it.' };
  }
  if (p === 'resend' && !env('RESEND_API_KEY')) {
    return { configured: false, provider: p, from, detail: 'EMAIL_PROVIDER is resend but RESEND_API_KEY is not set.' };
  }
  if (p === 'smtp' && !env('SMTP_HOST')) {
    return { configured: false, provider: p, from, detail: 'EMAIL_PROVIDER is smtp but SMTP_HOST is not set.' };
  }
  return { configured: true, provider: p, from, detail: `Sending as ${from} via ${p}.` };
}

// ----------------------------------------------------------------- resend

async function viaResend(msg, from, replyTo) {
  const body = { from, to: [msg.to], subject: msg.subject, html: msg.html, text: msg.text };
  if (replyTo) body.reply_to = replyTo;
  if (msg.attachments?.length) {
    body.attachments = msg.attachments.map((a) => ({
      filename: a.filename, content: a.content.toString('base64'), content_type: a.contentType,
    }));
  }
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { authorization: `Bearer ${env('RESEND_API_KEY')}`, 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) return { ok: false, provider: 'resend', error: data.message || data.name || `Resend returned ${res.status}` };
  return { ok: true, provider: 'resend', messageId: data.id };
}

// ------------------------------------------------------------------- smtp

const SMTP_TIMEOUT_MS = 20_000;

function readReply(socket) {
  return new Promise((resolve, reject) => {
    let buf = '';
    const done = () => { socket.off('data', onData); socket.off('error', onErr); clearTimeout(timer); };
    const timer = setTimeout(() => { done(); reject(new Error('SMTP server did not respond in time.')); }, SMTP_TIMEOUT_MS);
    const onErr = (err) => { done(); reject(err); };
    const onData = (chunk) => {
      buf += chunk.toString('utf8');
      // A multi-line reply ends when the last line's 4th character is a space.
      const lines = buf.split(/\r?\n/).filter(Boolean);
      const last = lines[lines.length - 1];
      if (!last || last.length < 4 || last[3] === '-') return;
      done();
      resolve({ code: Number(last.slice(0, 3)), text: buf });
    };
    socket.on('data', onData);
    socket.on('error', onErr);
  });
}

async function command(socket, line, expected) {
  socket.write(`${line}\r\n`);
  const reply = await readReply(socket);
  if (!expected.includes(reply.code)) throw new Error(`SMTP ${line.split(' ')[0]} failed: ${reply.text.trim()}`);
  return reply;
}

function connect(host, port, secure) {
  return new Promise((resolve, reject) => {
    const s = secure ? tls.connect({ host, port, servername: host }) : net.connect({ host, port });
    const timer = setTimeout(() => { s.destroy(); reject(new Error(`Could not reach SMTP server ${host}:${port}.`)); }, SMTP_TIMEOUT_MS);
    s.once(secure ? 'secureConnect' : 'connect', () => { clearTimeout(timer); resolve(s); });
    s.once('error', (err) => { clearTimeout(timer); reject(err); });
  });
}

function upgrade(socket, host) {
  return new Promise((resolve, reject) => {
    const s = tls.connect({ socket, servername: host }, () => resolve(s));
    s.once('error', reject);
  });
}

function foldHeader(name, value) {
  const line = `${name}: ${value}`;
  if (line.length <= 76) return line;
  const parts = [];
  let rest = line;
  while (rest.length > 76) { parts.push(rest.slice(0, 76)); rest = ` ${rest.slice(76)}`; }
  parts.push(rest);
  return parts.join('\r\n');
}

const b64Lines = (buf) => (buf.toString('base64').match(/.{1,76}/g) || []).join('\r\n');
const encodeWord = (s) => (/[^\x20-\x7E]/.test(s) ? `=?UTF-8?B?${Buffer.from(s, 'utf8').toString('base64')}?=` : s);

export function buildMime(msg, from, replyTo, seed) {
  const mixed = `mixed_${seed}`;
  const alt = `alt_${seed}`;
  const L = [
    foldHeader('From', from),
    foldHeader('To', msg.to),
    ...(replyTo ? [foldHeader('Reply-To', replyTo)] : []),
    foldHeader('Subject', encodeWord(msg.subject)),
    `Date: ${new Date().toUTCString()}`,
    'MIME-Version: 1.0',
    `Content-Type: multipart/mixed; boundary="${mixed}"`,
    '',
    `--${mixed}`,
    `Content-Type: multipart/alternative; boundary="${alt}"`,
    '',
    `--${alt}`,
    'Content-Type: text/plain; charset="UTF-8"',
    'Content-Transfer-Encoding: base64',
    '',
    b64Lines(Buffer.from(msg.text, 'utf8')),
    '',
    `--${alt}`,
    'Content-Type: text/html; charset="UTF-8"',
    'Content-Transfer-Encoding: base64',
    '',
    b64Lines(Buffer.from(msg.html, 'utf8')),
    '',
    `--${alt}--`,
    '',
  ];
  for (const a of msg.attachments || []) {
    const name = a.filename.replace(/["\r\n]/g, '');
    L.push(`--${mixed}`, `Content-Type: ${a.contentType}; name="${name}"`, 'Content-Transfer-Encoding: base64',
      `Content-Disposition: attachment; filename="${name}"`, '', b64Lines(a.content), '');
  }
  L.push(`--${mixed}--`, '');
  return L.join('\r\n');
}

async function viaSmtp(msg, from, replyTo) {
  const host = env('SMTP_HOST');
  const port = Number(env('SMTP_PORT')) || 587;
  const implicitTls = env('SMTP_SECURE') === 'true' || port === 465;
  let socket;
  try {
    socket = await connect(host, port, implicitTls);
    const hello = await readReply(socket);
    if (hello.code !== 220) throw new Error(`SMTP greeting failed: ${hello.text.trim()}`);
    let ehlo = await command(socket, 'EHLO housemaster-ops', [250]);
    if (!implicitTls && /STARTTLS/i.test(ehlo.text)) {
      await command(socket, 'STARTTLS', [220]);
      socket = await upgrade(socket, host);
      ehlo = await command(socket, 'EHLO housemaster-ops', [250]);
    }
    const user = env('SMTP_USER');
    if (user) {
      const pass = env('SMTP_PASSWORD');
      if (/AUTH[^\r\n]*\bPLAIN\b/i.test(ehlo.text)) {
        await command(socket, `AUTH PLAIN ${Buffer.from(`\0${user}\0${pass}`, 'utf8').toString('base64')}`, [235]);
      } else {
        await command(socket, 'AUTH LOGIN', [334]);
        await command(socket, Buffer.from(user, 'utf8').toString('base64'), [334]);
        await command(socket, Buffer.from(pass, 'utf8').toString('base64'), [235]);
      }
    }
    await command(socket, `MAIL FROM:<${bareAddress(from)}>`, [250]);
    await command(socket, `RCPT TO:<${bareAddress(msg.to)}>`, [250, 251]);
    await command(socket, 'DATA', [354]);
    const seed = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
    // Dot-stuffing: a line that is just "." would end DATA early.
    socket.write(buildMime(msg, from, replyTo, seed).replace(/\r\n\./g, '\r\n..'));
    const accepted = await command(socket, '\r\n.', [250]);
    await command(socket, 'QUIT', [221]).catch(() => {});
    socket.end();
    return { ok: true, provider: 'smtp', messageId: /queued as ([^\s]+)/i.exec(accepted.text)?.[1] };
  } catch (err) {
    socket?.destroy();
    return { ok: false, provider: 'smtp', error: err.message };
  }
}

/**
 * Send one message. Never throws: the caller records the outcome either way,
 * so a failed send stays visible and retryable instead of surfacing as a 500.
 * `sender` is { from, replyTo } from Settings.
 */
export async function sendEmail(msg, sender = {}) {
  const status = emailStatus(sender);
  if (!status.configured) return { ok: false, provider: status.provider, error: status.detail };
  if (!isValidEmail(bareAddress(msg.to))) {
    return { ok: false, provider: status.provider, error: `"${msg.to}" is not a valid email address.` };
  }
  // Tests never send.
  if (process.env.NODE_ENV === 'test') return { ok: true, provider: status.provider, messageId: 'test-mode-no-send' };
  const replyTo = (sender.replyTo || env('EMAIL_REPLY_TO')).trim();
  try {
    return status.provider === 'resend'
      ? await viaResend(msg, status.from, replyTo)
      : await viaSmtp(msg, status.from, replyTo);
  } catch (err) {
    return { ok: false, provider: status.provider, error: err.message };
  }
}
