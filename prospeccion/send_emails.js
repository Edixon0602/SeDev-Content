#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');
const nodemailer = require('nodemailer');
const { loadLedger, saveLedger, findDuplicate, normalizeEmail, normalizeDomain } = require('./ledger');
const { hasValidMx } = require('./extract_emails');

const ROOT_DIR = path.resolve(__dirname, '..');
const ENV_PATH = path.join(ROOT_DIR, '.env');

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
  const opts = { file: null, send: false, dryRun: true, limit: Infinity, maxPerSender: 10 };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--send') { opts.send = true; opts.dryRun = false; }
    else if (a === '--dry-run') { opts.send = false; opts.dryRun = true; }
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

  const ledger = loadLedger();
  const senderCounts = new Map(senders.map((s) => [s.email, 0]));
  let senderCursor = 0;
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

    // Re-check ledger so we never double-send an already sent email
    const dup = findDuplicate(ledger, { email: toEmail, website: item.website });
    if (dup.duplicate && dup.existing.status === 'sent') {
      console.log(`[SKIP] Ya enviado antes (${dup.matched_by}): ${toEmail}`);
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

    // Pick next sender under maxPerSender cap (round-robin across the 3 domains)
    let chosenSender = null;
    for (let tries = 0; tries < senders.length; tries++) {
      const candidate = senders[(senderCursor + tries) % senders.length];
      if ((senderCounts.get(candidate.email) || 0) < opts.maxPerSender) {
        chosenSender = candidate;
        senderCursor = (senderCursor + tries + 1) % senders.length;
        break;
      }
    }

    if (!chosenSender) {
      console.log(`[STOP] Se alcanzó el límite de ${opts.maxPerSender} emails por dominio en los ${senders.length} remitentes.`);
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
      fs.writeFileSync(batchPath, JSON.stringify(batch, null, 2) + '\n', 'utf8');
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
    console.log(`  - ${sender}: ${count}/${opts.maxPerSender}`);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
