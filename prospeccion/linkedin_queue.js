#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { loadLedger, saveLedger, findDuplicate, addLeads, normalizeLinkedin, normalizeEmail, normalizeDomain } = require('./ledger');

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
      return `Hola ${first}, gracias por conectar. Arme un script que saca cada semana los anuncios ganadores de la competencia en Meta Ad Library; si me pasas 2 competidores de un cliente de ${company}, te corro el primer reporte gratis para que lo prueben.`;
    }
    return `Hola ${first}, gracias por conectar. Si les sirve, puedo prepararles gratis una mini-grilla lista para publicar (1 carrusel y 2 posts con la marca de ${company}) para que vean como se veria activa. Te la paso sin compromiso?`;
  }
  if (isTrackA) {
    return `Hi ${first}, thanks for connecting. I built a small tool that pulls competitors' longest-running Meta Ads each week; if you send 2 competitors for one of ${company}'s clients, I'll run the first report for free. Worth trying?`;
  }
  return `Hi ${first}, thanks for connecting. If useful, I can put together a free ready-to-post mini content pack (1 carousel + 2 posts tailored to ${company}'s brand). Want me to send it over, no strings attached?`;
}

function openUrlWindows(url) {
  execFileSync('powershell', ['-NoProfile', '-Command', `Start-Process '${url.replace(/'/g, "''")}'`], { stdio: 'ignore' });
}

function cmdBuild(opts) {
  if (!opts.file || !fs.existsSync(opts.file)) {
    console.error('Uso: node prospeccion/linkedin_queue.js build --file <leads.json> [--date YYYY-MM-DD] [--limit 15]');
    process.exit(1);
  }

  const ledger = loadLedger();
  const candidates = [];
  const seenLi = new Set();
  const seenDom = new Set();

  const raw = JSON.parse(fs.readFileSync(opts.file, 'utf8'));
  const list = Array.isArray(raw) ? raw : raw.leads || [];

  for (const item of list) {
    const li = normalizeLinkedin(item.linkedin || item.linkedinUrl);
    if (!li || seenLi.has(li)) continue;

    const email = normalizeEmail(item.email || item.to);
    const website = item.website || (item.domain ? `https://${item.domain}/` : null);
    const domain = normalizeDomain(website);
    if (domain && seenDom.has(domain)) continue;

    // Zero-overlap rule: never include anyone already in ledger (Email, WhatsApp, or LinkedIn)
    const dup = findDuplicate(ledger, { email, website, linkedin: li });
    if (dup.duplicate) continue;

    seenLi.add(li);
    if (domain) seenDom.add(domain);

    candidates.push({
      name: item.full_name || item.name || item.company || li,
      first_name: item.first_name || null,
      title: item.title || null,
      company: item.company || domain || null,
      website,
      domain,
      email: email || null,
      lang: item.lang || (String(item.country || '').toLowerCase().includes('spain') ? 'es' : 'en'),
      track: item.track || 'track_a_agencies',
      linkedin: li
    });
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
    `# LinkedIn Directo ${opts.date} (${selected.length} decisores exclusivos · 0 solape con Email/WhatsApp)`,
    '',
    `- **Paso 1:** Abrir 5 perfiles y enviar **conexión sin nota** (\`node prospeccion/linkedin_queue.js open --file prospeccion/batches/linkedin_${opts.date}.json --limit 5\`).`,
    `- **Paso 2:** Cuando acepten, pegar el DM nativo de abajo y marcar (\`node prospeccion/linkedin_queue.js mark --file prospeccion/batches/linkedin_${opts.date}.json --status connected\`).`,
    '',
    '---',
    ''
  ];
  selected.forEach((l, idx) => {
    mdLines.push(`### ${idx + 1}. ${l.name}${l.title ? ` (${l.title})` : ''} · ${l.company || ''} [${l.lang.toUpperCase()}]`);
    mdLines.push(`- **Perfil:** ${l.linkedin}`);
    if (l.website) mdLines.push(`- **Web:** ${l.website}`);
    mdLines.push('```text');
    mdLines.push(l.dm_after_accept);
    mdLines.push('```');
    mdLines.push('');
  });
  fs.writeFileSync(mdPath, mdLines.join('\n'), 'utf8');

  // Register as exclusive LinkedIn leads in ledger so Email/WhatsApp never touch them
  const reg = addLeads(selected.map((s) => ({
    name: s.name,
    track: s.track,
    lang: s.lang,
    channel: 'linkedin',
    website: s.website,
    email: s.email,
    linkedin: s.linkedin,
    linkedin_status: 'queued',
    status: 'drafted',
    batch_date: opts.date
  })));

  console.log(JSON.stringify({ created: selected.length, ledger_added: reg.added, ledger_skipped: reg.skipped, jsonPath, mdPath }, null, 2));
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
    const existing = ledger.leads.find((l) => normalizeLinkedin(l.linkedin) === normalizeLinkedin(item.linkedin));
    if (existing) {
      existing.linkedin_status = opts.status;
      if (opts.status === 'connected' || opts.status === 'messaged') {
        existing.status = 'sent';
        existing.sent_at = existing.sent_at || new Date().toISOString();
      }
      if (opts.status === 'replied') existing.status = 'replied';
    }
    count++;
  }

  fs.writeFileSync(opts.file, JSON.stringify(batch, null, 2) + '\n', 'utf8');
  saveLedger(ledger);
  console.log(`Actualizados ${count} perfiles de LinkedIn a "${opts.status}".`);
}

function main() {
  const opts = parseCli(process.argv.slice(2));
  if (opts.cmd === 'build') cmdBuild(opts);
  else if (opts.cmd === 'open') cmdOpen(opts);
  else if (opts.cmd === 'mark') cmdMark(opts);
  else {
    console.log('Comandos:\n  build --file <leads.json> [--date YYYY-MM-DD] [--limit 15]\n  open --file <batch.json> [--limit 5]\n  mark --file <batch.json> --status <connected|messaged|replied> [--up-to N]');
  }
}

main();
