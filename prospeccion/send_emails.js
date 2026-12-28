#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');
const nodemailer = require('nodemailer');
const { loadLedger, saveLedger, findDuplicate, normalizeEmail, normalizeDomain } = require('./ledger');
const { hasValidMx } = require('./extract_emails');
const { verifyEmailSmtp } = require('./verify_smtp');

const ROOT_DIR = path.resolve(__dirname, '..');
const ENV_PATH = path.join(ROOT_DIR, '.env');
const CONFIG_PATH = path.join(__dirname, 'config.json');

function loadConfig() {
  try {
    return JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8'));
  } catch {
    return {};
  }
}

function getLocalDateStr(dateInput = new Date(), tz = 'America/Caracas') {
  const d = dateInput instanceof Date ? dateInput : new Date(dateInput);
  if (Number.isNaN(d.getTime())) return null;
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: tz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).formatToParts(d);
  const y = parts.find((p) => p.type === 'year')?.value;
  const m = parts.find((p) => p.type === 'month')?.value;
  const day = parts.find((p) => p.type === 'day')?.value;
  return `${y}-${m}-${day}`;
}

function countSentTodayBySender(ledger, todayStr, tz) {
  const counts = new Map();
  for (const l of ledger.leads || []) {
    if (!l.sender_email) continue;
    const sender = normalizeEmail(l.sender_email);
    if (l.sent_at && getLocalDateStr(l.sent_at, tz) === todayStr) {
      counts.set(sender, (counts.get(sender) || 0) + 1);
    }
    if (l.followup_sent_at && getLocalDateStr(l.followup_sent_at, tz) === todayStr) {
      counts.set(sender, (counts.get(sender) || 0) + 1);
    }
  }
  return counts;
}

function loadEnv() {
  if (!fs.existsSync(ENV_PATH)) return;
  const lines = fs.readFileSync(ENV_PATH, 'utf8').split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq === -1) continue;
    const key = trimmed.slice(0, eq).trim();
    const val = trimmed.slice(eq + 1).trim().replace(/^["']|["']$/g, '');
    if (!(key in process.env)) process.env[key] = val;
  }
}

function getSenders() {
  const name = process.env.SENDER_NAME || 'Edixon';
  const emails = [
    process.env.SENDER_1_EMAIL,
    process.env.SENDER_2_EMAIL,
    process.env.SENDER_3_EMAIL,
    process.env.SENDER_4_EMAIL
  ].filter((e) => e && e.includes('@') && !e.includes('dominio'));

  return emails.map((email) => ({ name, email }));
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function randomDelayMs(minSec = 15, maxSec = 35) {
  return Math.floor((minSec + Math.random() * (maxSec - minSec)) * 1000);
}

function parseCli(argv) {
  const opts = { file: null, send: false, dryRun: true, limit: Infinity, maxPerSender: null, skipSmtp: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--send') { opts.send = true; opts.dryRun = false; }
    else if (a === '--dry-run') { opts.send = false; opts.dryRun = true; }
    else if (a === '--skip-smtp') { opts.skipSmtp = true; }
    else if (a === '--limit' && argv[i + 1]) { opts.limit = Number(argv[++i]); }
    else if (a === '--max-per-sender' && argv[i + 1]) { opts.maxPerSender = Number(argv[++i]); }
    else if (!a.startsWith('--') && !opts.file) { opts.file = a; }
  }
  return opts;
}

async function main() {
  loadEnv();
  const opts = parseCli(process.argv.slice(2));

  if (!opts.file) {
    console.error('Uso: node prospeccion/send_emails.js <prospeccion/batches/emails_YYYY-MM-DD.json> [--dry-run | --send] [--limit N]');
    process.exit(1);
  }

  const batchPath = path.resolve(opts.file);
  if (!fs.existsSync(batchPath)) {
    console.error(`No existe el archivo: ${batchPath}`);
    process.exit(1);
  }

  const batch = JSON.parse(fs.readFileSync(batchPath, 'utf8'));
  const items = Array.isArray(batch) ? batch : batch.emails || [];
  const senders = getSenders();

  if (senders.length === 0) {
    if (opts.send) {
      console.error('Faltan SENDER_1_EMAIL / SENDER_2_EMAIL / SENDER_3_EMAIL reales en .env');
      process.exit(1);
    } else {
      senders.push(
        { name: 'Edixon', email: 'sender1@placeholder.local' },
        { name: 'Edixon', email: 'sender2@placeholder.local' },
        { name: 'Edixon', email: 'sender3@placeholder.local' }
      );
      console.log('[dry-run] Usando remitentes de ejemplo (configura SENDER_1..3_EMAIL en .env antes de usar --send).\n');
    }
  }

  let transporter = null;
  if (opts.send) {
    const user = process.env.BREVO_SMTP_USER;
    const pass = process.env.BREVO_SMTP_KEY;
    if (!user || !pass) {
      console.error('Faltan BREVO_SMTP_USER y BREVO_SMTP_KEY en .env');
      process.exit(1);
    }
    transporter = nodemailer.createTransport({
      host: process.env.BREVO_SMTP_HOST || 'smtp-relay.brevo.com',
      port: Number(process.env.BREVO_SMTP_PORT || 587),
      secure: false,
      auth: { user, pass }
    });
    await transporter.verify();
    console.log('Conexión Brevo SMTP verificada correctamente.\n');
  }

  const config = loadConfig();
  const tz = config.timezone || 'America/Caracas';
  const dailyTargets = config.daily_targets || {};
  const defaultCap = opts.maxPerSender || dailyTargets.max_emails_per_sender || 18;
  const senderLimitsConfig = dailyTargets.sender_limits || {};
  const dailyTotalCaps = dailyTargets.daily_total_caps || {};

  const ledger = loadLedger();
  const todayStr = getLocalDateStr(new Date(), tz);
  const sentTodayMap = countSentTodayBySender(ledger, todayStr, tz);
  const senderCounts = new Map(senders.map((s) => [s.email, 0]));
  const senderCaps = new Map(
    senders.map((s) => {
      const configuredCap = opts.maxPerSender || senderLimitsConfig[s.email] || defaultCap;
      const totalCap = dailyTotalCaps[s.email];
      if (!opts.maxPerSender && totalCap) {
        const remainingTotal = Math.max(0, totalCap - (sentTodayMap.get(normalizeEmail(s.email)) || 0));
        return [s.email, Math.min(configuredCap, remainingTotal)];
      }
      return [s.email, configuredCap];
    })
  );
  let processed = 0;
  let sentCount = 0;
  let skippedCount = 0;

  for (const item of items) {
    if (processed >= opts.limit) break;
    if (item.status === 'sent' || item.sent_at) {
      skippedCount++;
      continue;
    }

    const toEmail = normalizeEmail(item.to || item.email);
    if (!toEmail) {
      console.log(`[SKIP] Sin correo válido: ${item.name || 'desconocido'}`);
      skippedCount++;
      continue;
    }

    // Re-check ledger so we never double-send or hit bounced/replied/opted_out leads
    const dup = findDuplicate(ledger, { email: toEmail, website: item.website });
    if (dup.duplicate && ['sent', 'followup_sent', 'replied', 'bounced', 'opted_out'].includes(dup.existing.status)) {
      console.log(`[SKIP] Ya procesado en ledger (${dup.existing.status} vía ${dup.matched_by}): ${toEmail}`);
      skippedCount++;
      continue;
    }

    // Re-check MX before sending
    const mxOk = await hasValidMx(toEmail);
    if (!mxOk) {
      console.log(`[SKIP] Dominio sin MX válido (protegiendo Brevo): ${toEmail}`);
      item.status = 'invalid_mx';
      skippedCount++;
      continue;
    }

    // Local SMTP pre-check before real send (skips only confirmed 550 5.1.1 invalid mailboxes)
    if (opts.send && !opts.skipSmtp) {
      const smtp = await verifyEmailSmtp(toEmail, { timeoutMs: 6000 });
      item.smtp_status = smtp.status;
      if (smtp.status === 'invalid') {
        console.log(`[SKIP] SMTP inválido (${smtp.code} ${smtp.reason}): ${toEmail}`);
        item.status = 'invalid_smtp';
        item.error = smtp.msg;
        fs.writeFileSync(batchPath, JSON.stringify(batch, null, 2) + '\n', 'utf8');
        skippedCount++;
        continue;
      }
    }

    // Pick sender with lowest quota ratio (used / cap) so lighter domains (e.g. nevox.pro) stay evenly paced
    let chosenSender = null;
    let bestRatio = Infinity;
    for (const candidate of senders) {
      const used = senderCounts.get(candidate.email) || 0;
      const cap = senderCaps.has(candidate.email) ? senderCaps.get(candidate.email) : defaultCap;
      if (used >= cap) continue;
      const ratio = used / cap;
      if (ratio < bestRatio) {
        bestRatio = ratio;
        chosenSender = candidate;
      }
    }

    if (!chosenSender) {
      console.log('[STOP] Se alcanzó el límite configurado en todos los remitentes.');
      break;
    }

    processed++;
    const fromHeader = `${chosenSender.name} <${chosenSender.email}>`;

    if (opts.dryRun) {
      senderCounts.set(chosenSender.email, (senderCounts.get(chosenSender.email) || 0) + 1);
      console.log(`[DRY-RUN #${processed}] From: ${chosenSender.email} -> To: ${toEmail} | Subject: ${item.subject}`);
      continue;
    }

    try {
      const mailOptions = {
        from: fromHeader,
        to: toEmail,
        subject: item.subject,
        text: item.body
      };
      if (process.env.REPLY_TO_EMAIL) {
        mailOptions.replyTo = process.env.REPLY_TO_EMAIL;
      }

      const info = await transporter.sendMail(mailOptions);
      const nowIso = new Date().toISOString();
      item.status = 'sent';
      item.sent_at = nowIso;
      item.sender_email = chosenSender.email;
      item.message_id = info.messageId;

      senderCounts.set(chosenSender.email, (senderCounts.get(chosenSender.email) || 0) + 1);
      sentCount++;

      // Sync to ledger immediately so Ctrl+C never causes duplicate sends
      const existing = ledger.leads.find((l) => normalizeEmail(l.email) === toEmail || (item.website && normalizeDomain(l.website) === normalizeDomain(item.website)));
      if (existing) {
        existing.status = 'sent';
        existing.sent_at = nowIso;
        existing.sender_email = chosenSender.email;
        existing.email = toEmail;
        existing.channel = 'email';
      } else {
        ledger.leads.push({
          id: `email:${toEmail}`,
          name: item.name || toEmail,
          track: item.track || batch.track || 'track_a_agencies',
          lang: item.lang || 'es',
          channel: 'email',
          ig_handle: item.ig_handle || null,
          website: item.website || null,
          email: toEmail,
          status: 'sent',
          batch_date: batch.date || nowIso.slice(0, 10),
          sent_at: nowIso,
          sender_email: chosenSender.email,
          followup_sent_at: null
        });
      }

      saveLedger(ledger);
      const tmpBatch = `${batchPath}.tmp`;
      fs.writeFileSync(tmpBatch, JSON.stringify(batch, null, 2) + '\n', 'utf8');
      fs.renameSync(tmpBatch, batchPath);
      console.log(`[SENT #${sentCount}] ${chosenSender.email} -> ${toEmail} (${info.messageId})`);

      if (processed < opts.limit && processed < items.length) {
        const waitMs = randomDelayMs(15, 35);
        console.log(`  Esperando ${(waitMs / 1000).toFixed(0)}s antes del siguiente envío...`);
        await sleep(waitMs);
      }
    } catch (err) {
      console.error(`[ERROR] Falló envío a ${toEmail}: ${err.message}`);
      item.status = 'error';
      item.error = err.message;
      fs.writeFileSync(batchPath, JSON.stringify(batch, null, 2) + '\n', 'utf8');
    }
  }

  console.log('\nResumen:');
  console.log(`- Modo: ${opts.dryRun ? 'DRY-RUN (no se envió nada)' : 'ENVÍO REAL'}`);
  console.log(`- Procesados: ${processed} | Enviados: ${sentCount} | Saltados: ${skippedCount}`);
  for (const [sender, count] of senderCounts.entries()) {
    const cap = senderCaps.has(sender) ? senderCaps.get(sender) : defaultCap;
    console.log(`  - ${sender}: ${count}/${cap}`);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
