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
  const opts = { file: null, send: false, dryRun: true, limit: Infinity };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--send') { opts.send = true; opts.dryRun = false; }
    else if (a === '--dry-run') { opts.send = false; opts.dryRun = true; }
    else if (a === '--limit' && argv[i + 1]) { opts.limit = Number(argv[++i]); }
    else if (!a.startsWith('--') && !opts.file) { opts.file = a; }
  }
  return opts;
}

function buildFollowupBody(item) {
  if (item.lang === 'en') {
    if (item.track === 'track_a_agencies') {
      return `Hi,\n\nJust bumping this in case it got buried with the holidays. No worries at all if the timing is off.\n\nIf you ever need an outside dev for AI workflow automations or custom API/CRM integrations, happy to chat next week.\n\nHappy holidays,\nEdixon`;
    }
    return `Hi,\n\nJust bumping my note from earlier this week in case it got buried with the holidays. No rush at all.\n\nThe offer to automate 1 repetitive workflow for free (in exchange for a short testimonial if it saves real hours) still stands whenever things settle next week.\n\nHappy holidays,\nEdixon`;
  }

  if (item.track === 'track_a_agencies') {
    return `Hola,\n\nSubo este correo por si se perdio entre tantos mensajes con las fiestas. Sin problema si ahora no es momento.\n\nSi en algun punto necesitan apoyo tecnico externo para automatizaciones con IA o integraciones a medida, aqui tienen mi contacto para cuando quieran conversarlo.\n\nFelices fiestas,\nEdixon`;
  }
  return `Hola,\n\nSubo el correo que les mande hace unos dias por si se quedo enterrado con estas fechas. Sin ningun apuro.\n\nSigue en pie la idea de identificar 1 proceso repetitivo y automatizarlo gratis a cambio de un testimonio corto si les ahorra horas reales, por si quieren revisarlo la proxima semana.\n\nFelices fiestas,\nEdixon`;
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
    const body = buildFollowupBody(item);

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
