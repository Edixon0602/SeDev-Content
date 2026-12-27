#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');
const nodemailer = require('nodemailer');
const { loadLedger, saveLedger, normalizeEmail } = require('./ledger');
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

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function randomDelayMs(minSec = 15, maxSec = 35) {
  return Math.floor((minSec + Math.random() * (maxSec - minSec)) * 1000);
}

function parseCli(argv) {
  const opts = { file: null, send: false, dryRun: true, limit: Infinity, holiday: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--send') { opts.send = true; opts.dryRun = false; }
    else if (a === '--dry-run') { opts.send = false; opts.dryRun = true; }
    else if (a === '--holiday') { opts.holiday = true; }
    else if (a === '--limit' && argv[i + 1]) { opts.limit = Number(argv[++i]); }
    else if (!a.startsWith('--') && !opts.file) { opts.file = a; }
  }
  return opts;
}

function buildFollowupBody(item, holiday = false) {
  const signEn = holiday ? 'Happy holidays,\nEdixon Serrano\nserranodev.space' : 'Best,\nEdixon Serrano\nserranodev.space';
  const signEs = holiday ? 'Felices fiestas,\nEdixon Serrano\nserranodev.space' : 'Un saludo,\nEdixon Serrano\nserranodev.space';

  if (item.lang === 'en') {
    if (item.track === 'track_a_agencies') {
      return `Hi,\n\nQuick follow-up in case my last note got buried. I put together a 60s walkthrough showing how the white-label lead follow-up & booking flow works for agency clients.\n\nMind if I send the short video over?\n\n${signEn}`;
    }
    return `Hi,\n\nQuick follow-up in case my last note got buried. I can send over a 60s walkthrough showing how incoming ad inquiries get answered and booked in under 30 seconds.\n\nWorth sending it over, or should I close the loop?\n\n${signEn}`;
  }

  if (item.track === 'track_a_agencies') {
    return `Hola,\n\nTe escribo rapido por si se paso el correo anterior. Tengo armado un video corto de 60s mostrando el flujo en marca blanca de respuesta y agendamiento automatico para clientes de agencia.\n\nTe lo paso por aqui o prefieres que no insista?\n\n${signEs}`;
  }
  return `Hola,\n\nTe escribo rapido por si se paso el correo anterior. Puedo mandarte un video corto de 60s mostrando como responder y agendar en menos de 30 segundos los leads que llegan desde anuncios.\n\nTe lo paso por aqui o prefieres que no insista?\n\n${signEs}`;
}

async function main() {
  loadEnv();
  const opts = parseCli(process.argv.slice(2));

  if (!opts.file) {
    console.error('Uso: node prospeccion/send_followups.js <prospeccion/batches/emails_YYYY-MM-DD.json> [--dry-run | --send] [--limit N]');
    process.exit(1);
  }

  const batchPath = path.resolve(opts.file);
  if (!fs.existsSync(batchPath)) {
    console.error(`No existe el archivo: ${batchPath}`);
    process.exit(1);
  }

  const batch = JSON.parse(fs.readFileSync(batchPath, 'utf8'));
  const items = Array.isArray(batch) ? batch : batch.emails || [];
  const senderName = process.env.SENDER_NAME || 'Edixon Serrano';

  let transporter = null;
  if (opts.send) {
    const user = process.env.BREVO_SMTP_USER;
    const pass = process.env.BREVO_SMTP_KEY;
    if (!user || !pass) {
      console.error('Faltan BREVO_SMTP_USER y BREVO_SMTP_KEY en .env');
      process.exit(1);
    }
    transporter = nodemailer.createTransport({
      host: process.env.BREVO_SMTP_HOST || 'smtp-relay.sendinblue.com',
      port: Number(process.env.BREVO_SMTP_PORT || 587),
      secure: false,
      auth: { user, pass }
    });
    await transporter.verify();
    console.log('Conexión Brevo SMTP verificada correctamente (follow-ups).\n');
  }

  const ledger = loadLedger();
  const senderCounts = new Map();
  let processed = 0;
  let sentCount = 0;
  let skippedCount = 0;

  for (const item of items) {
    if (processed >= opts.limit) break;

    const toEmail = normalizeEmail(item.to || item.email);
    if (!toEmail || item.status !== 'sent') {
      skippedCount++;
      continue;
    }

    const ledgerEntry = ledger.leads.find((l) => normalizeEmail(l.email) === toEmail);
    if (ledgerEntry && (ledgerEntry.followup_sent_at || ['replied', 'opted_out', 'bounced', 'followup_sent'].includes(ledgerEntry.status))) {
      console.log(`[SKIP] Ya tiene respuesta o follow-up (${ledgerEntry.status}): ${toEmail}`);
      skippedCount++;
      continue;
    }
    if (item.followup_sent_at) {
      skippedCount++;
      continue;
    }

    const mxOk = await hasValidMx(toEmail);
    if (!mxOk) {
      console.log(`[SKIP] Dominio sin MX válido: ${toEmail}`);
      skippedCount++;
      continue;
    }

    const fromEmail = item.sender_email || (ledgerEntry && ledgerEntry.sender_email) || process.env.SENDER_1_EMAIL;
    const fromHeader = `${senderName} <${fromEmail}>`;
    const subject = item.subject.startsWith('Re:') ? item.subject : `Re: ${item.subject}`;
    const body = buildFollowupBody(item, opts.holiday);

    processed++;

    if (opts.dryRun) {
      senderCounts.set(fromEmail, (senderCounts.get(fromEmail) || 0) + 1);
      console.log(`[DRY-RUN FU #${processed}] From: ${fromEmail} -> To: ${toEmail} | Subject: ${subject}`);
      continue;
    }

    try {
      const mailOptions = {
        from: fromHeader,
        to: toEmail,
        subject,
        text: body
      };
      if (process.env.REPLY_TO_EMAIL) {
        mailOptions.replyTo = process.env.REPLY_TO_EMAIL;
      }
      if (item.message_id) {
        mailOptions.inReplyTo = item.message_id;
        mailOptions.references = item.message_id;
      }

      const info = await transporter.sendMail(mailOptions);
      const nowIso = new Date().toISOString();

      item.followup_sent_at = nowIso;
      item.followup_message_id = info.messageId;

      if (ledgerEntry) {
        ledgerEntry.followup_sent_at = nowIso;
        ledgerEntry.status = 'followup_sent';
      }

      senderCounts.set(fromEmail, (senderCounts.get(fromEmail) || 0) + 1);
      sentCount++;

      saveLedger(ledger);
      fs.writeFileSync(batchPath, JSON.stringify(batch, null, 2) + '\n', 'utf8');
      console.log(`[FOLLOW-UP SENT #${sentCount}] ${fromEmail} -> ${toEmail} (${info.messageId})`);

      if (processed < opts.limit && processed < items.length) {
        const waitMs = randomDelayMs(15, 35);
        console.log(`  Esperando ${(waitMs / 1000).toFixed(0)}s antes del siguiente follow-up...`);
        await sleep(waitMs);
      }
    } catch (err) {
      console.error(`[ERROR] Falló follow-up a ${toEmail}: ${err.message}`);
    }
  }

  console.log('\nResumen Follow-ups:');
  console.log(`- Modo: ${opts.dryRun ? 'DRY-RUN (no se envió nada)' : 'ENVÍO REAL'}`);
  console.log(`- Procesados: ${processed} | Enviados: ${sentCount} | Saltados: ${skippedCount}`);
  for (const [sender, count] of senderCounts.entries()) {
    console.log(`  - ${sender}: ${count}`);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
