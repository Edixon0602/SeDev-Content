#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');
const nodemailer = require('nodemailer');
const { loadLedger, saveLedger, normalizeEmail } = require('./ledger');
const { hasValidMx } = require('./extract_emails');

const ROOT_DIR = path.resolve(__dirname, '..');
const ENV_PATH = path.join(ROOT_DIR, '.env');
const CONFIG_PATH = path.join(__dirname, 'config.json');
const BATCHES_DIR = path.join(__dirname, 'batches');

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

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function randomDelayMs(minSec = 15, maxSec = 35) {
  return Math.floor((minSec + Math.random() * (maxSec - minSec)) * 1000);
}

function parseCli(argv) {
  const opts = {
    file: null,
    queue: false,
    send: false,
    dryRun: true,
    limit: Infinity,
    minDays: 3,
    holiday: false,
    ignoreCap: false
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--send') { opts.send = true; opts.dryRun = false; }
    else if (a === '--dry-run') { opts.send = false; opts.dryRun = true; }
    else if (a === '--queue') { opts.queue = true; }
    else if (a === '--holiday') { opts.holiday = true; }
    else if (a === '--ignore-cap') { opts.ignoreCap = true; }
    else if (a === '--limit' && argv[i + 1]) { opts.limit = Number(argv[++i]); }
    else if (a === '--min-days' && argv[i + 1]) { opts.minDays = Number(argv[++i]); }
    else if (!a.startsWith('--') && !opts.file) { opts.file = a; }
  }
  return opts;
}

function buildFollowupBody(item, holiday = false) {
  const signEn = holiday ? 'Happy holidays,\nEdixon Serrano\nnevox.pro' : 'Best,\nEdixon Serrano\nnevox.pro';
  const signEs = holiday ? 'Felices fiestas,\nEdixon Serrano\nnevox.pro' : 'Un saludo,\nEdixon Serrano\nnevox.pro';
  const offer = item.offer_type || 'speed_to_lead';

  if (offer === 'competitor_ads_spy') {
    if (item.lang === 'en') {
      return `Hi,\n\nQuick follow-up in case my last note got buried. Happy to run that free competitor Meta Ads report for one of your clients if you send over 2 or 3 competitor names.\n\nWorth trying, or should I close the loop?\n\n${signEn}`;
    }
    return `Hola,\n\nTe escribo rapido por si se paso el correo anterior. Sigue en pie correr gratis el primer reporte de anuncios ganadores de la competencia si me pasas 2 o 3 competidores de algun cliente.\n\nTe sirve o prefieres que no insista?\n\n${signEs}`;
  }

  if (offer === 'mini_content_pack') {
    if (item.lang === 'en') {
      return `Hi,\n\nQuick follow-up in case my last email got buried. Happy to put together that free mini pack (1 carousel + 2 posts tailored to your brand) ready to publish.\n\nWant me to send it over, or should I close the loop?\n\n${signEn}`;
    }
    return `Hola,\n\nTe escribo rapido por si se paso el correo anterior. Sigue en pie prepararte gratis la mini-grilla (1 carrusel y 2 posts listos para publicar con tu marca) sin compromiso.\n\nTe la armo o prefieres que no insista?\n\n${signEs}`;
  }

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

function loadBatchTargets(opts) {
  if (opts.file) {
    const batchPath = path.resolve(opts.file);
    if (!fs.existsSync(batchPath)) {
      console.error(`No existe el archivo: ${batchPath}`);
      process.exit(1);
    }
    const batch = JSON.parse(fs.readFileSync(batchPath, 'utf8'));
    const items = Array.isArray(batch) ? batch : batch.emails || [];
    return [{ batchPath, batch, items }];
  }

  // --queue mode: load all emails_YYYY-MM-DD.json sorted oldest -> newest (FIFO)
  if (!fs.existsSync(BATCHES_DIR)) return [];
  const files = fs.readdirSync(BATCHES_DIR)
    .filter((f) => /^emails_\d{4}-\d{2}-\d{2}(?:_[a-z0-9-]+)?\.json$/i.test(f))
    .sort();

  return files.map((f) => {
    const batchPath = path.join(BATCHES_DIR, f);
    const batch = JSON.parse(fs.readFileSync(batchPath, 'utf8'));
    const items = Array.isArray(batch) ? batch : batch.emails || [];
    return { batchPath, batch, items };
  });
}

async function main() {
  loadEnv();
  const config = loadConfig();
  const tz = config.timezone || 'America/Caracas';
  const dailyTotalCaps = (config.daily_targets && config.daily_targets.daily_total_caps) || {
    'serrano@nevox.pro': 12,
    'serrano@serranodev.space': 30,
    'serrano@trynevox.site': 30,
    'serrano@getnevox.online': 30
  };
  const opts = parseCli(process.argv.slice(2));

  if (!opts.file && !opts.queue) {
    console.error('Uso: node prospeccion/send_followups.js (<batch.json> | --queue) [--dry-run | --send] [--limit N] [--min-days 3]');
    process.exit(1);
  }

  const batches = loadBatchTargets(opts);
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
  const todayStr = getLocalDateStr(new Date(), tz);
  const sentToday = countSentTodayBySender(ledger, todayStr, tz);
  const sessionFuCounts = new Map();
  const nowMs = Date.now();
  const msDay = 24 * 60 * 60 * 1000;

  // Build ordered FIFO candidate list
  const candidates = [];
  for (const b of batches) {
    for (const item of b.items) {
      const toEmail = normalizeEmail(item.to || item.email);
      if (!toEmail || item.status !== 'sent' || item.followup_sent_at) continue;

      const ledgerEntry = ledger.leads.find((l) => normalizeEmail(l.email) === toEmail);
      if (ledgerEntry && (ledgerEntry.followup_sent_at || ['replied', 'opted_out', 'bounced', 'followup_sent'].includes(ledgerEntry.status))) {
        continue;
      }

      if (opts.queue) {
        const refIso = item.sent_at || (ledgerEntry && ledgerEntry.sent_at) || (b.batch.date ? `${b.batch.date}T12:00:00Z` : null);
        if (!refIso) continue;
        const ageDays = (nowMs - new Date(refIso).getTime()) / msDay;
        if (ageDays < opts.minDays) continue;
      }

      const fromEmail = normalizeEmail(item.sender_email || (ledgerEntry && ledgerEntry.sender_email) || process.env.SENDER_1_EMAIL);
      candidates.push({ batchRef: b, item, ledgerEntry, toEmail, fromEmail });
    }
  }

  let processed = 0;
  let sentCount = 0;
  let deferredByCap = 0;
  let skippedMx = 0;

  for (const c of candidates) {
    if (processed >= opts.limit) break;

    const cap = dailyTotalCaps[c.fromEmail] || 30;
    const usedToday = (sentToday.get(c.fromEmail) || 0) + (sessionFuCounts.get(c.fromEmail) || 0);
    if (!opts.ignoreCap && usedToday >= cap) {
      deferredByCap++;
      continue;
    }

    const mxOk = await hasValidMx(c.toEmail);
    if (!mxOk) {
      console.log(`[SKIP] Dominio sin MX válido: ${c.toEmail}`);
      skippedMx++;
      continue;
    }

    const fromHeader = `${senderName} <${c.fromEmail}>`;
    const subject = c.item.subject.startsWith('Re:') ? c.item.subject : `Re: ${c.item.subject}`;
    const body = buildFollowupBody(c.item, opts.holiday);
    const batchDateLabel = c.batchRef.batch.date || path.basename(c.batchRef.batchPath);

    processed++;

    if (opts.dryRun) {
      sessionFuCounts.set(c.fromEmail, (sessionFuCounts.get(c.fromEmail) || 0) + 1);
      console.log(`[DRY-RUN FU #${processed}] [${batchDateLabel}] From: ${c.fromEmail} (${usedToday + 1}/${cap}) -> To: ${c.toEmail} | Subject: ${subject}`);
      continue;
    }

    try {
      const mailOptions = {
        from: fromHeader,
        to: c.toEmail,
        subject,
        text: body
      };
      if (process.env.REPLY_TO_EMAIL) {
        mailOptions.replyTo = process.env.REPLY_TO_EMAIL;
      }
      if (c.item.message_id) {
        mailOptions.inReplyTo = c.item.message_id;
        mailOptions.references = c.item.message_id;
      }

      const info = await transporter.sendMail(mailOptions);
      const nowIso = new Date().toISOString();

      c.item.followup_sent_at = nowIso;
      c.item.followup_message_id = info.messageId;

      if (c.ledgerEntry) {
        c.ledgerEntry.followup_sent_at = nowIso;
        c.ledgerEntry.status = 'followup_sent';
      }

      sessionFuCounts.set(c.fromEmail, (sessionFuCounts.get(c.fromEmail) || 0) + 1);
      sentCount++;

      saveLedger(ledger);
      const tmpBatch = `${c.batchRef.batchPath}.tmp`;
      fs.writeFileSync(tmpBatch, JSON.stringify(c.batchRef.batch, null, 2) + '\n', 'utf8');
      fs.renameSync(tmpBatch, c.batchRef.batchPath);
      console.log(`[FOLLOW-UP SENT #${sentCount}] [${batchDateLabel}] ${c.fromEmail} (${usedToday + 1}/${cap}) -> ${c.toEmail} (${info.messageId})`);

      if (processed < opts.limit && processed < candidates.length) {
        const waitMs = randomDelayMs(15, 35);
        console.log(`  Esperando ${(waitMs / 1000).toFixed(0)}s antes del siguiente follow-up...`);
        await sleep(waitMs);
      }
    } catch (err) {
      console.error(`[ERROR] Falló follow-up a ${c.toEmail}: ${err.message}`);
    }
  }

  console.log(`\nResumen Follow-ups (${todayStr}, ${opts.queue ? `cola FIFO >=${opts.minDays}d` : path.basename(opts.file)}):`);
  console.log(`- Modo: ${opts.dryRun ? 'DRY-RUN (no se envió nada)' : 'ENVÍO REAL'}`);
  console.log(`- Candidatos maduros: ${candidates.length} | Procesados: ${processed} | Enviados: ${sentCount} | Pospuestos por tope diario: ${deferredByCap} | Saltados MX: ${skippedMx}`);
  const allSenders = new Set([...Object.keys(dailyTotalCaps), ...sentToday.keys(), ...sessionFuCounts.keys()]);
  for (const sender of allSenders) {
    const cap = dailyTotalCaps[sender] || 30;
    const prev = sentToday.get(sender) || 0;
    const added = sessionFuCounts.get(sender) || 0;
    console.log(`  - ${sender}: +${added} FU (total hoy: ${prev + added}/${cap})`);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
