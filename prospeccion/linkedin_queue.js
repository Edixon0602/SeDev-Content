#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { loadLedger, saveLedger, normalizeLinkedin, normalizeEmail } = require('./ledger');

const BATCHES_DIR = path.join(__dirname, 'batches');

function parseCli(argv) {
  const opts = { cmd: argv[0] || 'help', file: null, date: new Date().toISOString().slice(0, 10), limit: 15, openLimit: 5, status: 'connected', upTo: null };
  for (let i = 1; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--file' && argv[i + 1]) opts.file = argv[++i];
    else if (a === '--date' && argv[i + 1]) opts.date = argv[++i];
    else if (a === '--limit' && argv[i + 1]) { opts.limit = Number(argv[++i]); opts.openLimit = opts.limit; }
    else if (a === '--status' && argv[i + 1]) opts.status = argv[++i];
    else if (a === '--up-to' && argv[i + 1]) opts.upTo = Number(argv[++i]);
  }
  return opts;
}

function buildFollowupDm(item) {
  const first = item.first_name || (item.name || '').split(' ')[0] || 'there';
  const company = item.company || item.domain || 'your team';
  const isTrackA = item.track === 'track_a_agencies';
  if (item.lang === 'es') {
    if (isTrackA) {
      return `Hola ${first}, gracias por conectar. Te dejé un correo por si quieres que corra gratis el reporte de anuncios ganadores de la competencia para algún cliente de ${company}.`;
    }
    return `Hola ${first}, gracias por conectar. Te escribí al correo ofreciéndote armar gratis 1 carrusel y 2 posts listos para publicar para ${company}. Avísame si te sirve que te los pase.`;
  }
  if (isTrackA) {
    return `Hi ${first}, thanks for connecting. Dropped you a quick email offering to run a free competitor Meta Ads report for one of ${company}'s clients if helpful.`;
  }
  return `Hi ${first}, thanks for connecting. Sent you a quick email offering a free 1-carousel + 2-post pack ready to publish for ${company}. Let me know if you'd like me to send it over.`;
}

function openUrlWindows(url) {
  execFileSync('powershell', ['-NoProfile', '-Command', `Start-Process '${url.replace(/'/g, "''")}'`], { stdio: 'ignore' });
}

function cmdBuild(opts) {
  const ledger = loadLedger();
  const candidates = [];
  const seenLi = new Set();

  // Source 1: optional Apify/batch JSON file with linkedin URLs
  if (opts.file && fs.existsSync(opts.file)) {
    const raw = JSON.parse(fs.readFileSync(opts.file, 'utf8'));
    const list = Array.isArray(raw) ? raw : raw.leads || [];
    for (const item of list) {
      const li = normalizeLinkedin(item.linkedin || item.linkedinUrl);
      if (!li || seenLi.has(li)) continue;
      const email = normalizeEmail(item.email || item.to);
      const existing = ledger.leads.find((l) => (email && normalizeEmail(l.email) === email) || normalizeLinkedin(l.linkedin) === li);
      if (existing && existing.linkedin_status && existing.linkedin_status !== 'pending') continue;
      seenLi.add(li);
      candidates.push({
        name: item.full_name || item.name || item.company || li,
        first_name: item.first_name || null,
        title: item.title || null,
        company: item.company || null,
        domain: item.domain || null,
        email: email || existing?.email || null,
        lang: item.lang || existing?.lang || (String(item.country || '').toLowerCase().includes('spain') ? 'es' : 'en'),
        track: item.track || existing?.track || 'track_a_agencies',
        linkedin: li,
        ledger_id: existing?.id || null
      });
    }
  } else {
    // Source 2: existing sent email leads in ledger.json that have a linkedin URL and no linkedin_status yet
    for (const lead of ledger.leads) {
      const li = normalizeLinkedin(lead.linkedin);
      if (!li || seenLi.has(li) || lead.linkedin_status) continue;
      if (['bounced', 'opted_out', 'replied'].includes(lead.status)) continue;
      seenLi.add(li);
      candidates.push({
        name: lead.name,
        first_name: (lead.name || '').split(' ')[0] || null,
        title: null,
        company: lead.name,
        domain: null,
        email: lead.email,
        lang: lead.lang || 'en',
        track: lead.track || 'track_a_agencies',
        linkedin: li,
        ledger_id: lead.id
      });
    }
  }

  const selected = candidates.slice(0, opts.limit).map((c) => ({
    ...c,
    dm_after_accept: buildFollowupDm(c),
    linkedin_status: 'queued',
    batch_date: opts.date
  }));

  fs.mkdirSync(BATCHES_DIR, { recursive: true });
  const jsonPath = path.join(BATCHES_DIR, `linkedin_${opts.date}.json`);
  const mdPath = path.join(BATCHES_DIR, `linkedin_${opts.date}.md`);

  fs.writeFileSync(jsonPath, JSON.stringify({ date: opts.date, channel: 'linkedin', count: selected.length, leads: selected }, null, 2) + '\n', 'utf8');

  const mdLines = [
    `# LinkedIn Multicanal ${opts.date} (${selected.length} decisores)`,
    '',
    `- **Paso 1:** Abrir 5 perfiles y enviar **conexión sin nota** (\`node prospeccion/linkedin_queue.js open --file prospeccion/batches/linkedin_${opts.date}.json --limit 5\`).`,
    `- **Paso 2:** Cuando acepten, pegar el DM corto de abajo y marcar (\`node prospeccion/linkedin_queue.js mark --file prospeccion/batches/linkedin_${opts.date}.json --status connected\`).`,
    '',
    '---',
    ''
  ];
  selected.forEach((l, idx) => {
    mdLines.push(`### ${idx + 1}. ${l.name}${l.title ? ` (${l.title})` : ''} · ${l.company || ''} [${l.lang.toUpperCase()}]`);
    mdLines.push(`- **Perfil:** ${l.linkedin}`);
    if (l.email) mdLines.push(`- **Email vinculado:** \`${l.email}\``);
    mdLines.push('```text');
    mdLines.push(l.dm_after_accept);
    mdLines.push('```');
    mdLines.push('');
  });
  fs.writeFileSync(mdPath, mdLines.join('\n'), 'utf8');

  // Sync linkedin URL and queued status onto existing ledger leads
  let synced = 0;
  for (const s of selected) {
    const existing = ledger.leads.find((l) => (s.ledger_id && l.id === s.ledger_id) || (s.email && normalizeEmail(l.email) === s.email));
    if (existing) {
      existing.linkedin = s.linkedin;
      existing.linkedin_status = 'queued';
      synced++;
    }
  }
  if (synced > 0) saveLedger(ledger);

  console.log(JSON.stringify({ created: selected.length, synced_to_ledger: synced, jsonPath, mdPath }, null, 2));
}

function cmdOpen(opts) {
  if (!opts.file || !fs.existsSync(opts.file)) {
    console.error('Uso: node prospeccion/linkedin_queue.js open --file prospeccion/batches/linkedin_YYYY-MM-DD.json [--limit 5]');
    process.exit(1);
  }
  const batch = JSON.parse(fs.readFileSync(opts.file, 'utf8'));
  const pending = (batch.leads || []).filter((l) => l.linkedin_status === 'queued').slice(0, opts.openLimit);
  if (pending.length === 0) {
    console.log('No hay perfiles pendientes por abrir.');
    return;
  }
  for (const l of pending) {
    openUrlWindows(l.linkedin);
    console.log(`[OPENED] ${l.name} -> ${l.linkedin}`);
  }
}

function cmdMark(opts) {
  if (!opts.file || !fs.existsSync(opts.file)) {
    console.error('Uso: node prospeccion/linkedin_queue.js mark --file prospeccion/batches/linkedin_YYYY-MM-DD.json --status <connected|messaged|replied> [--up-to N]');
    process.exit(1);
  }
  const batch = JSON.parse(fs.readFileSync(opts.file, 'utf8'));
  const ledger = loadLedger();
  let count = 0;

  for (let i = 0; i < (batch.leads || []).length; i++) {
    if (opts.upTo && i >= opts.upTo) break;
    const item = batch.leads[i];
    item.linkedin_status = opts.status;
    const existing = ledger.leads.find((l) => normalizeLinkedin(l.linkedin) === normalizeLinkedin(item.linkedin) || (item.email && normalizeEmail(l.email) === item.email));
    if (existing) {
      existing.linkedin = item.linkedin;
      existing.linkedin_status = opts.status;
      if (opts.status === 'replied') existing.status = 'replied';
    }
    count++;
  }

  fs.writeFileSync(opts.file, JSON.stringify(batch, null, 2) + '\n', 'utf8');
  saveLedger(ledger);
  console.log(`Actualizados ${count} perfiles de LinkedIn a "${opts.status}".`);
}

const opts = parseCli(process.argv.slice(2));
if (opts.cmd === 'build') cmdBuild(opts);
else if (opts.cmd === 'open') cmdOpen(opts);
else if (opts.cmd === 'mark') cmdMark(opts);
else {
  console.log('Uso:\n  node prospeccion/linkedin_queue.js build [--file <apify_leads.json>] [--date YYYY-MM-DD] [--limit 15]\n  node prospeccion/linkedin_queue.js open --file <linkedin_YYYY-MM-DD.json> [--limit 5]\n  node prospeccion/linkedin_queue.js mark --file <linkedin_YYYY-MM-DD.json> --status <connected|messaged|replied> [--up-to N]');
}
