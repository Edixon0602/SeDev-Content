#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { loadLedger, saveLedger, findDuplicate, addLeads, normalizePhone, normalizeDomain } = require('./ledger');

const BATCHES_DIR = path.join(__dirname, 'batches');

function parseCli(argv) {
  const opts = { cmd: argv[0] || 'help', file: null, date: new Date().toISOString().slice(0, 10), limit: 12, openLimit: 5, upTo: null };
  for (let i = 1; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--file' && argv[i + 1]) opts.file = argv[++i];
    else if (a === '--date' && argv[i + 1]) opts.date = argv[++i];
    else if (a === '--limit' && argv[i + 1]) { opts.limit = Number(argv[++i]); opts.openLimit = opts.limit; }
    else if (a === '--up-to' && argv[i + 1]) opts.upTo = Number(argv[++i]);
  }
  return opts;
}

function buildMessage(item) {
  const greet = item.first_name ? `Hola ${item.first_name},` : `Hola equipo de ${item.name},`;
  const dom = item.domain || 'su web';
  if (item.leak_angle === 'no_online_booking') {
    return `${greet} vi ${dom} y quería hacerles una duda rápida: cuando les escriben clientes por WhatsApp fuera de horario, ¿los responden al día siguiente o ya tienen algo automático que agenda citas?`;
  }
  return `${greet} vi su web ${dom} y quería hacerles una consulta rápida: cuando les llegan solicitudes nuevas de clientes fuera de horario, ¿las responden a mano o ya tienen respuesta y agendamiento automático por WhatsApp?`;
}

function openUrlWindows(url) {
  execFileSync('powershell', ['-NoProfile', '-Command', `Start-Process '${url.replace(/'/g, "''")}'`], { stdio: 'ignore' });
}

function cmdBuild(opts) {
  if (!opts.file || !fs.existsSync(opts.file)) {
    console.error('Uso: node prospeccion/whatsapp_queue.js build --file <leads_audited.json> [--date YYYY-MM-DD] [--limit 12]');
    process.exit(1);
  }
  const raw = JSON.parse(fs.readFileSync(opts.file, 'utf8'));
  const source = Array.isArray(raw) ? raw : raw.leads || raw.advertisers || [];
  const ledger = loadLedger();
  const seenWa = new Set();
  const selected = [];

  for (const item of source) {
    if (selected.length >= opts.limit) break;
    const wa = normalizePhone(item.whatsapp || item.whatsapp_number || item.audit?.whatsapp_number || item.phone);
    if (!wa || seenWa.has(wa)) continue;
    const website = item.website || (item.domain ? `https://${item.domain}/` : null);
    const domain = normalizeDomain(website);
    if (findDuplicate(ledger, { whatsapp: wa, website }).duplicate) continue;

    seenWa.add(wa);
    const name = item.company || item.name || item.advertiser || domain || wa;
    const leadObj = {
      name,
      first_name: item.first_name || null,
      domain,
      website,
      whatsapp: wa,
      leak_angle: item.audit?.leak_angle || 'general_followup'
    };
    const message = buildMessage(leadObj);
    const waLink = `https://wa.me/${wa}?text=${encodeURIComponent(message)}`;

    selected.push({
      id: `wa:${wa}`,
      name,
      first_name: leadObj.first_name,
      track: item.track || 'track_b_businesses',
      lang: 'es',
      channel: 'whatsapp',
      whatsapp: wa,
      website,
      domain,
      leak_angle: leadObj.leak_angle,
      message,
      wa_link: waLink,
      status: 'drafted',
      batch_date: opts.date
    });
  }

  fs.mkdirSync(BATCHES_DIR, { recursive: true });
  const jsonPath = path.join(BATCHES_DIR, `whatsapp_${opts.date}.json`);
  const mdPath = path.join(BATCHES_DIR, `whatsapp_${opts.date}.md`);

  fs.writeFileSync(jsonPath, JSON.stringify({ date: opts.date, channel: 'whatsapp', count: selected.length, leads: selected }, null, 2) + '\n', 'utf8');

  const mdLines = [
    `# WhatsApp Queue ${opts.date} · Track B Hispano (${selected.length} chats)`,
    '',
    `- **Abrir primeros 5 chats precargados:** \`node prospeccion/whatsapp_queue.js open --file prospeccion/batches/whatsapp_${opts.date}.json --limit 5\``,
    `- **Marcar enviados:** \`node prospeccion/whatsapp_queue.js mark-sent --file prospeccion/batches/whatsapp_${opts.date}.json\``,
    '- **Regla:** 0 enlaces en el primer mensaje. Espaciar 1–2 min entre envíos desde WhatsApp Business de Nevox.',
    '',
    '---',
    ''
  ];
  selected.forEach((l, idx) => {
    mdLines.push(`### ${idx + 1}. ${l.name} · \`+${l.whatsapp}\` (${l.domain || 'sin web'})`);
    mdLines.push(`- **Abrir chat:** ${l.wa_link}`);
    mdLines.push('```text');
    mdLines.push(l.message);
    mdLines.push('```');
    mdLines.push('');
  });
  fs.writeFileSync(mdPath, mdLines.join('\n'), 'utf8');

  const ledgerRes = addLeads(selected.map((l) => ({
    id: l.id,
    name: l.name,
    track: l.track,
    lang: l.lang,
    channel: 'whatsapp',
    whatsapp: l.whatsapp,
    website: l.website,
    status: 'drafted',
    whatsapp_status: 'queued',
    batch_date: opts.date
  })));

  console.log(JSON.stringify({ created: selected.length, jsonPath, mdPath, ledger: ledgerRes }, null, 2));
}

function cmdOpen(opts) {
  if (!opts.file || !fs.existsSync(opts.file)) {
    console.error('Uso: node prospeccion/whatsapp_queue.js open --file prospeccion/batches/whatsapp_YYYY-MM-DD.json [--limit 5]');
    process.exit(1);
  }
  const batch = JSON.parse(fs.readFileSync(opts.file, 'utf8'));
  const pending = (batch.leads || []).filter((l) => l.status !== 'sent').slice(0, opts.openLimit);
  if (pending.length === 0) {
    console.log('No hay chats pendientes por abrir.');
    return;
  }
  for (const l of pending) {
    openUrlWindows(l.wa_link);
    console.log(`[OPENED] ${l.name} (+${l.whatsapp})`);
  }
}

function cmdMarkSent(opts) {
  if (!opts.file || !fs.existsSync(opts.file)) {
    console.error('Uso: node prospeccion/whatsapp_queue.js mark-sent --file prospeccion/batches/whatsapp_YYYY-MM-DD.json [--up-to N]');
    process.exit(1);
  }
  const batch = JSON.parse(fs.readFileSync(opts.file, 'utf8'));
  const ledger = loadLedger();
  const now = new Date().toISOString();
  let count = 0;

  for (let i = 0; i < (batch.leads || []).length; i++) {
    if (opts.upTo && i >= opts.upTo) break;
    const item = batch.leads[i];
    if (item.status === 'sent') continue;
    item.status = 'sent';
    item.sent_at = now;
    const existing = ledger.leads.find((l) => l.id === item.id || normalizePhone(l.whatsapp) === normalizePhone(item.whatsapp));
    if (existing) {
      existing.status = 'sent';
      existing.whatsapp_status = 'sent';
      if (!existing.sent_at) existing.sent_at = now;
    }
    count++;
  }

  fs.writeFileSync(opts.file, JSON.stringify(batch, null, 2) + '\n', 'utf8');
  saveLedger(ledger);
  console.log(`Marcados ${count} chats de WhatsApp como sent.`);
}

const opts = parseCli(process.argv.slice(2));
if (opts.cmd === 'build') cmdBuild(opts);
else if (opts.cmd === 'open') cmdOpen(opts);
else if (opts.cmd === 'mark-sent') cmdMarkSent(opts);
else {
  console.log('Uso:\n  node prospeccion/whatsapp_queue.js build --file <leads.json> [--date YYYY-MM-DD] [--limit 12]\n  node prospeccion/whatsapp_queue.js open --file <whatsapp_YYYY-MM-DD.json> [--limit 5]\n  node prospeccion/whatsapp_queue.js mark-sent --file <whatsapp_YYYY-MM-DD.json> [--up-to N]');
}
