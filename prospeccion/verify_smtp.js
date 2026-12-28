#!/usr/bin/env node
'use strict';

const fs = require('fs');
const net = require('net');
const dns = require('dns').promises;
const crypto = require('crypto');

const PROBE_HELO_DOMAIN = 'serranodev.space';
const PROBE_MAIL_FROM = 'check@serranodev.space';

const IP_BLOCK_RE = /5\.7\.1|spamhaus|dinarbl|barracuda|sorbs|zen\.|blacklist|blocklist|rbl|blocked|client host|reputation|access denied|rejected by policy|relay access denied|greylist|try again later/i;
const INVALID_USER_RE = /5\.1\.1|5\.1\.2|5\.1\.3|5\.1\.6|5\.1\.10|does not exist|doesn't exist|user unknown|unknown user|no such user|no such recipient|recipient address rejected|mailbox unavailable|mailbox not found|invalid recipient|invalid address|account disabled|no mailbox|address rejected|user not found|recipient not found|not a valid/i;

function classifyRcpt(code, text) {
  if (code === '250' || code === '251') {
    return 'accepted';
  }
  if (IP_BLOCK_RE.test(text)) {
    return 'unverifiable';
  }
  if (code.startsWith('5') && INVALID_USER_RE.test(text)) {
    return 'invalid';
  }
  if (code === '550' || code === '551' || code === '553') {
    // 550 without explicit IP/policy block text is usually invalid recipient, unless ambiguous
    if (/policy|spam|block|deny|denied|auth|spf|dmarc|ptr|rdns|helo/i.test(text)) {
      return 'unverifiable';
    }
    return 'invalid';
  }
  return 'unverifiable';
}

function smtpProbeHost(host, email, domain, timeoutMs = 7000) {
  return new Promise((resolve) => {
    const socket = net.createConnection({ host, port: 25 });
    let settled = false;
    let step = 0; // 0=banner, 1=ehlo, 2=mail_from, 3=rcpt_real, 4=rcpt_fake
    let buffer = '';
    let realMsg = '';
    let realCode = '';

    const timer = setTimeout(() => {
      finish({ status: 'unverifiable', code: 'TIMEOUT', reason: 'smtp_timeout', msg: 'Connection timeout' });
    }, timeoutMs);

    function finish(result) {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        socket.write('QUIT\r\n');
      } catch {}
      try {
        socket.destroy();
      } catch {}
      resolve({ email, host, ...result });
    }

    socket.on('error', (err) => {
      finish({ status: 'unverifiable', code: err.code || 'ERR', reason: 'socket_error', msg: err.message });
    });

    socket.on('close', () => {
      if (!settled) {
        finish({ status: 'unverifiable', code: 'CLOSED', reason: 'connection_closed', msg: 'Closed before completion' });
      }
    });

    socket.on('data', (chunk) => {
      buffer += chunk.toString('utf8');
      // Wait for complete SMTP response (last line has space after 3 digits)
      const lines = buffer.split(/\r?\n/).filter((l) => l.length > 0);
      if (lines.length === 0) return;
      const lastLine = lines[lines.length - 1];
      if (!/^\d{3} /.test(lastLine)) return;

      const fullMsg = lines.join(' | ');
      const code = lastLine.slice(0, 3);
      buffer = '';

      if (step === 0) {
        if (code === '220') {
          step = 1;
          socket.write(`EHLO ${PROBE_HELO_DOMAIN}\r\n`);
        } else {
          finish({ status: 'unverifiable', code, reason: 'banner_rejected', msg: fullMsg.slice(0, 140) });
        }
      } else if (step === 1) {
        if (code === '250') {
          step = 2;
          socket.write(`MAIL FROM:<${PROBE_MAIL_FROM}>\r\n`);
        } else {
          finish({ status: 'unverifiable', code, reason: 'ehlo_rejected', msg: fullMsg.slice(0, 140) });
        }
      } else if (step === 2) {
        if (code === '250') {
          step = 3;
          socket.write(`RCPT TO:<${email}>\r\n`);
        } else {
          finish({ status: 'unverifiable', code, reason: 'mail_from_rejected', msg: fullMsg.slice(0, 140) });
        }
      } else if (step === 3) {
        realCode = code;
        realMsg = fullMsg.slice(0, 160);
        const cls = classifyRcpt(code, fullMsg);
        if (cls === 'invalid') {
          finish({ status: 'invalid', code, reason: 'mailbox_not_found', msg: realMsg });
        } else if (cls === 'unverifiable') {
          finish({ status: 'unverifiable', code, reason: 'ip_or_policy_blocked', msg: realMsg });
        } else {
          // Real mailbox accepted -> test a random fake address to detect catch-all
          step = 4;
          const rand = crypto.randomBytes(6).toString('hex');
          socket.write(`RCPT TO:<zz_verify_${rand}@${domain}>\r\n`);
        }
      } else if (step === 4) {
        const fakeCls = classifyRcpt(code, fullMsg);
        if (fakeCls === 'invalid') {
          finish({ status: 'verified', code: realCode, reason: 'smtp_250_confirmed', msg: realMsg });
        } else if (fakeCls === 'accepted') {
          finish({ status: 'catch_all', code: realCode, reason: 'domain_accepts_all', msg: realMsg });
        } else {
          // Real was 250, fake got throttled/ambiguous -> still accepted
          finish({ status: 'catch_all', code: realCode, reason: 'catch_all_uncertain', msg: realMsg });
        }
      }
    });
  });
}

async function verifyEmailSmtp(email, opts = {}) {
  const clean = String(email || '').trim().toLowerCase();
  if (!clean || !clean.includes('@')) {
    return { email: clean, host: null, status: 'invalid', code: 'FORMAT', reason: 'invalid_format', msg: 'Malformed email' };
  }
  const domain = clean.split('@')[1];
  let mxRecords;
  try {
    mxRecords = await dns.resolveMx(domain);
  } catch (err) {
    return { email: clean, host: null, status: 'invalid', code: err.code || 'ENOTFOUND', reason: 'no_mx', msg: 'No MX records' };
  }
  if (!Array.isArray(mxRecords) || mxRecords.length === 0) {
    return { email: clean, host: null, status: 'invalid', code: 'NO_MX', reason: 'no_mx', msg: 'Empty MX records' };
  }
  mxRecords.sort((a, b) => a.priority - b.priority);
  const host = mxRecords[0].exchange;

  return smtpProbeHost(host, clean, domain, opts.timeoutMs || 7000);
}

async function verifyEmailsBatch(emails, opts = {}) {
  const concurrency = Math.max(1, Number(opts.concurrency || 5));
  const results = new Array(emails.length);
  let idx = 0;

  async function worker() {
    while (idx < emails.length) {
      const current = idx++;
      results[current] = await verifyEmailSmtp(emails[current], opts);
    }
  }

  await Promise.all(Array.from({ length: Math.min(concurrency, emails.length) }, () => worker()));
  return results;
}

if (require.main === module) {
  (async () => {
    const argv = process.argv.slice(2);
    let file = null;
    let out = null;
    let concurrency = 5;
    const directEmails = [];

    for (let i = 0; i < argv.length; i++) {
      const a = argv[i];
      if (a === '--file' && argv[i + 1]) file = argv[++i];
      else if (a === '--out' && argv[i + 1]) out = argv[++i];
      else if (a === '--concurrency' && argv[i + 1]) concurrency = Number(argv[++i]);
      else if (a.includes('@')) directEmails.push(a);
    }

    let emails = directEmails;
    if (file) {
      const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
      const list = Array.isArray(raw) ? raw : (raw.emails || raw.leads || []);
      emails = list.map((x) => (typeof x === 'string' ? x : (x.to || x.email))).filter(Boolean);
    }

    if (emails.length === 0) {
      console.error('Uso: node prospeccion/verify_smtp.js <email1> [email2...] | --file <json> [--out <json>] [--concurrency 5]');
      process.exit(1);
    }

    const results = await verifyEmailsBatch(emails, { concurrency });
    const summary = {
      total: results.length,
      verified: results.filter((r) => r.status === 'verified').length,
      catch_all: results.filter((r) => r.status === 'catch_all').length,
      unverifiable: results.filter((r) => r.status === 'unverifiable').length,
      invalid: results.filter((r) => r.status === 'invalid').length
    };

    const payload = { summary, results };
    const text = JSON.stringify(payload, null, 2);
    if (out) {
      fs.writeFileSync(out, text + '\n', 'utf8');
      console.error(`Verificación SMTP guardada en ${out}:`, JSON.stringify(summary));
    } else {
      console.log(text);
    }
    process.exit(0);
  })().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}

module.exports = { verifyEmailSmtp, verifyEmailsBatch };
