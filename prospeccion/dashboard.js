#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');

const DIR = __dirname;
const BATCHES_DIR = path.join(DIR, 'batches');
const OUT_HTML = path.join(DIR, 'dashboard.html');
const LEDGER_PATH = path.join(DIR, 'ledger.json');

function loadJsonSafe(p) {
  try {
    return JSON.parse(fs.readFileSync(p, 'utf8'));
  } catch {
    return null;
  }
}

function collectAllRows() {
  const rows = [];
  if (!fs.existsSync(BATCHES_DIR)) return rows;

  const files = fs.readdirSync(BATCHES_DIR).sort();

  for (const f of files) {
    const full = path.join(BATCHES_DIR, f);

    // 1. Emails batches
    let m = f.match(/^emails_(\d{4}-\d{2}-\d{2})(?:_([a-z0-9-]+))?\.json$/i);
    if (m) {
      const data = loadJsonSafe(full);
      const list = Array.isArray(data) ? data : (data?.emails || []);
      const date = data?.date || m[1];
      const tag = m[2] ? ` (${m[2]})` : '';
      list.forEach((e, idx) => {
        rows.push({
          date,
          batch_file: f,
          idx: idx + 1,
          channel: 'email',
          track: e.track || data?.track || '',
          offer_type: e.offer_type || 'speed_to_lead',
          lang: (e.lang || 'es').toUpperCase(),
          lead: e.name || e.to || '',
          contact: e.to || e.email || '',
          website: e.website || '',
          ig_handle: e.ig_handle || '',
          ig_days: e.ig_last_post_days ?? null,
          sender: e.sender_email || '',
          status: e.followup_sent_at ? 'followup_sent' : (e.status || 'drafted'),
          subject: e.subject || '',
          message: e.body || '',
          action_url: e.ig_handle ? `https://www.instagram.com/${String(e.ig_handle).replace(/^@/, '')}/` : (e.website || ''),
          action_label: e.ig_handle ? 'Ver IG' : (e.website ? 'Ver Web' : ''),
          note: tag ? `Lote${tag}` : ''
        });
      });
      continue;
    }

    // 2. LinkedIn batches
    m = f.match(/^linkedin_(\d{4}-\d{2}-\d{2})\.json$/i);
    if (m) {
      const data = loadJsonSafe(full);
      const list = data?.leads || [];
      const date = data?.date || m[1];
      list.forEach((l, idx) => {
        rows.push({
          date,
          batch_file: f,
          idx: idx + 1,
          channel: 'linkedin',
          track: l.track || 'track_a_agencies',
          offer_type: l.track === 'track_a_agencies' ? 'competitor_ads_spy' : 'mini_content_pack',
          lang: (l.lang || 'es').toUpperCase(),
          lead: `${l.name || ''}${l.company ? ` (${l.company})` : ''}`,
          contact: l.title || l.linkedin || '',
          website: l.website || '',
          ig_handle: '',
          ig_days: null,
          sender: 'LinkedIn',
          status: l.linkedin_status || 'queued',
          subject: 'Conexión sin nota → DM post-aceptación',
          message: l.dm_after_accept || '',
          action_url: l.linkedin || '',
          action_label: 'Abrir LinkedIn',
          note: l.linkedin || ''
        });
      });
      continue;
    }

    // 3. WhatsApp batches
    m = f.match(/^whatsapp_(\d{4}-\d{2}-\d{2})\.json$/i);
    if (m) {
      const data = loadJsonSafe(full);
      const list = data?.leads || [];
      const date = data?.date || m[1];
      list.forEach((w, idx) => {
        rows.push({
          date,
          batch_file: f,
          idx: idx + 1,
          channel: 'whatsapp',
          track: 'track_b_businesses',
          offer_type: 'mini_content_pack',
          lang: 'ES',
          lead: w.name || '',
          contact: w.whatsapp ? `+${w.whatsapp}` : '',
          website: w.website || '',
          ig_handle: w.ig_handle || '',
          ig_days: w.ig_last_post_days ?? null,
          sender: 'WhatsApp Business',
          status: w.status || 'drafted',
          subject: 'WhatsApp Directo (toque #1 sin enlaces)',
          message: w.message || '',
          action_url: w.wa_url || (w.whatsapp ? `https://wa.me/${w.whatsapp}` : ''),
          action_label: 'Abrir WhatsApp',
          note: w.ig_handle ? `https://www.instagram.com/${String(w.ig_handle).replace(/^@/, '')}/` : ''
        });
      });
    }
  }

  return rows;
}

function buildHtml(rows, ledgerStats) {
  const dates = [...new Set(rows.map((r) => r.date))].sort().reverse();
  const defaultDate = dates[0] || new Date().toISOString().slice(0, 10);
  const safeJson = JSON.stringify(rows).replace(/</g, '\\u003c');

  return `<!DOCTYPE html>
<html lang="es">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>Nevox Outreach · Grilla Diaria</title>
<style>
  :root {
    --bg: #0f1115;
    --panel: #171a21;
    --panel2: #1f242e;
    --border: #2a303c;
    --text: #e6e9ef;
    --muted: #9aa3b2;
    --accent: #3b82f6;
    --green: #22c55e;
    --amber: #f59e0b;
    --purple: #a855f7;
    --red: #ef4444;
  }
  * { box-sizing: border-box; }
  body {
    margin: 0;
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Inter, sans-serif;
    background: var(--bg);
    color: var(--text);
    line-height: 1.45;
  }
  header {
    padding: 18px 24px;
    border-bottom: 1px solid var(--border);
    background: var(--panel);
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
  }
  header h1 { margin: 0; font-size: 18px; font-weight: 600; }
  .meta { color: var(--muted); font-size: 13px; }
  .wrap { max-width: 1480px; margin: 0 auto; padding: 18px 24px 48px; }
  .stats {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(150px, 1fr));
    gap: 10px;
    margin-bottom: 16px;
  }
  .card {
    background: var(--panel);
    border: 1px solid var(--border);
    border-radius: 10px;
    padding: 12px 14px;
  }
  .card .label { font-size: 12px; color: var(--muted); }
  .card .val { font-size: 22px; font-weight: 700; margin-top: 2px; }
  .controls {
    display: flex;
    flex-wrap: wrap;
    gap: 10px;
    margin-bottom: 16px;
    background: var(--panel);
    border: 1px solid var(--border);
    border-radius: 10px;
    padding: 12px;
    align-items: center;
  }
  select, input[type="search"] {
    background: var(--panel2);
    color: var(--text);
    border: 1px solid var(--border);
    border-radius: 8px;
    padding: 8px 10px;
    font-size: 13px;
  }
  input[type="search"] { flex: 1; min-width: 220px; }
  table {
    width: 100%;
    border-collapse: collapse;
    background: var(--panel);
    border: 1px solid var(--border);
    border-radius: 10px;
    overflow: hidden;
  }
  th, td {
    text-align: left;
    padding: 10px 12px;
    border-bottom: 1px solid var(--border);
    vertical-align: top;
    font-size: 13px;
  }
  th {
    background: var(--panel2);
    color: var(--muted);
    font-weight: 600;
    font-size: 12px;
    text-transform: uppercase;
    letter-spacing: 0.03em;
    position: sticky;
    top: 0;
  }
  tr:hover td { background: rgba(255,255,255,0.02); }
  .badge {
    display: inline-block;
    padding: 2px 8px;
    border-radius: 999px;
    font-size: 11px;
    font-weight: 600;
    white-space: nowrap;
  }
  .b-email { background: rgba(59,130,246,0.18); color: #60a5fa; }
  .b-linkedin { background: rgba(168,85,247,0.18); color: #c084fc; }
  .b-whatsapp { background: rgba(34,197,94,0.18); color: #4ade80; }
  .b-tracka { background: rgba(245,158,11,0.16); color: #fbbf24; }
  .b-trackb { background: rgba(56,189,248,0.16); color: #38bdf8; }
  .b-status { background: rgba(148,163,184,0.15); color: #cbd5e1; }
  .b-sent { background: rgba(34,197,94,0.16); color: #4ade80; }
  .b-ig { background: rgba(236,72,153,0.16); color: #f472b6; }
  .lead-name { font-weight: 600; color: var(--text); }
  .sub { font-size: 12px; color: var(--muted); margin-top: 3px; word-break: break-word; }
  .sub a { color: #93c5fd; text-decoration: none; }
  .sub a:hover { text-decoration: underline; }
  .msg-box {
    background: var(--panel2);
    border: 1px solid var(--border);
    border-radius: 8px;
    padding: 8px 10px;
    white-space: pre-wrap;
    font-size: 12.5px;
    color: #dce2ec;
    max-width: 560px;
  }
  .subj { font-weight: 600; color: #f8fafc; margin-bottom: 6px; font-size: 12.5px; }
  .actions { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 6px; }
  .btn {
    background: var(--panel2);
    color: var(--text);
    border: 1px solid var(--border);
    border-radius: 6px;
    padding: 4px 8px;
    font-size: 11.5px;
    cursor: pointer;
    text-decoration: none;
    display: inline-block;
  }
  .btn:hover { border-color: var(--accent); color: #93c5fd; }
  .empty { text-align: center; padding: 36px; color: var(--muted); }
</style>
</head>
<body>
<header>
  <div>
    <h1>Nevox Outreach · Grilla de Prospección</h1>
    <div class="meta">Actualizado: ${new Date().toLocaleString('es-VE')} · Ledger total: ${ledgerStats.total} leads (${ledgerStats.replied} respuestas)</div>
  </div>
  <div class="meta">Regenerar cualquier día: <code>node prospeccion/dashboard.js</code></div>
</header>

<div class="wrap">
  <div class="stats" id="stats"></div>

  <div class="controls">
    <select id="fDate">
      <option value="ALL">Todas las fechas</option>
      ${dates.map((d) => `<option value="${d}"${d === defaultDate ? ' selected' : ''}>${d}</option>`).join('')}
    </select>
    <select id="fChannel">
      <option value="ALL">Todos los canales</option>
      <option value="email">Email</option>
      <option value="linkedin">LinkedIn</option>
      <option value="whatsapp">WhatsApp</option>
    </select>
    <select id="fTrack">
      <option value="ALL">Todos los tracks</option>
      <option value="track_a_agencies">Track A (Agencias)</option>
      <option value="track_b_businesses">Track B (Negocios)</option>
    </select>
    <select id="fLang">
      <option value="ALL">ES + EN</option>
      <option value="ES">Solo ES</option>
      <option value="EN">Solo EN</option>
    </select>
    <select id="fStatus">
      <option value="ALL">Todos los estados</option>
      <option value="drafted">drafted / queued</option>
      <option value="sent">sent</option>
      <option value="followup_sent">followup_sent</option>
    </select>
    <input type="search" id="fQuery" placeholder="Buscar por empresa, email, @instagram, asunto o mensaje..." />
  </div>

  <table>
    <thead>
      <tr>
        <th style="width:40px">#</th>
        <th style="width:115px">Canal / Track</th>
        <th style="width:260px">Lead &amp; Info</th>
        <th>Asunto &amp; Mensaje</th>
        <th style="width:115px">Estado</th>
      </tr>
    </thead>
    <tbody id="tbody"></tbody>
  </table>
</div>

<script>
const ROWS = ${safeJson};

const elDate = document.getElementById('fDate');
const elChannel = document.getElementById('fChannel');
const elTrack = document.getElementById('fTrack');
const elLang = document.getElementById('fLang');
const elStatus = document.getElementById('fStatus');
const elQuery = document.getElementById('fQuery');
const tbody = document.getElementById('tbody');
const statsEl = document.getElementById('stats');

function esc(s) {
  return String(s || '').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
}

function copyText(btn, text) {
  navigator.clipboard.writeText(text).then(() => {
    const prev = btn.textContent;
    btn.textContent = 'Copiado';
    setTimeout(() => btn.textContent = prev, 1200);
  });
}

function render() {
  const d = elDate.value;
  const ch = elChannel.value;
  const tr = elTrack.value;
  const lg = elLang.value;
  const st = elStatus.value;
  const q = elQuery.value.trim().toLowerCase();

  const filtered = ROWS.filter(r => {
    if (d !== 'ALL' && r.date !== d) return false;
    if (ch !== 'ALL' && r.channel !== ch) return false;
    if (tr !== 'ALL' && r.track !== tr) return false;
    if (lg !== 'ALL' && r.lang !== lg) return false;
    if (st === 'drafted' && !['drafted','queued'].includes(r.status)) return false;
    if (st === 'sent' && r.status !== 'sent') return false;
    if (st === 'followup_sent' && r.status !== 'followup_sent') return false;
    if (q) {
      const hay = [r.lead, r.contact, r.website, r.ig_handle, r.subject, r.message, r.sender].join(' ').toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  const cEmail = filtered.filter(x => x.channel === 'email').length;
  const cLi = filtered.filter(x => x.channel === 'linkedin').length;
  const cWa = filtered.filter(x => x.channel === 'whatsapp').length;
  const cEs = filtered.filter(x => x.lang === 'ES').length;
  const cEn = filtered.filter(x => x.lang === 'EN').length;

  statsEl.innerHTML = [
    ['Mostrando', filtered.length],
    ['Email', cEmail],
    ['LinkedIn', cLi],
    ['WhatsApp', cWa],
    ['Idioma', cEs + ' ES / ' + cEn + ' EN']
  ].map(([l,v]) => '<div class="card"><div class="label">'+l+'</div><div class="val">'+v+'</div></div>').join('');

  if (filtered.length === 0) {
    tbody.innerHTML = '<tr><td colspan="5" class="empty">Sin resultados para estos filtros.</td></tr>';
    return;
  }

  tbody.innerHTML = filtered.map((r, i) => {
    const chBadge = r.channel === 'email' ? 'b-email' : (r.channel === 'linkedin' ? 'b-linkedin' : 'b-whatsapp');
    const trLabel = r.track === 'track_a_agencies' ? 'Track A' : 'Track B';
    const trBadge = r.track === 'track_a_agencies' ? 'b-tracka' : 'b-trackb';
    const stBadge = (r.status === 'sent' || r.status === 'followup_sent') ? 'b-sent' : 'b-status';
    const igLine = r.ig_handle
      ? '<div class="sub"><span class="badge b-ig">' + esc(r.ig_handle) + (r.ig_days !== null ? ' · ' + r.ig_days + 'd sin post' : '') + '</span> <a href="https://www.instagram.com/' + esc(r.ig_handle.replace(/^@/,'')) + '/" target="_blank">abrir IG</a></div>'
      : '';
    const webLine = r.website ? '<div class="sub"><a href="' + esc(r.website) + '" target="_blank">' + esc(r.website.replace(/^https?:\\/\\//,'')) + '</a></div>' : '';
    const actionBtn = r.action_url
      ? '<a class="btn" href="' + esc(r.action_url) + '" target="_blank">' + esc(r.action_label || 'Abrir') + '</a>'
      : '';

    return '<tr>' +
      '<td>' + (i + 1) + '<div class="sub">' + esc(r.date.slice(5)) + '</div></td>' +
      '<td><span class="badge ' + chBadge + '">' + esc(r.channel.toUpperCase()) + '</span><div style="margin-top:4px"><span class="badge ' + trBadge + '">' + trLabel + ' · ' + esc(r.lang) + '</span></div></td>' +
      '<td><div class="lead-name">' + esc(r.lead) + '</div><div class="sub">' + esc(r.contact) + '</div>' + webLine + igLine + '</td>' +
      '<td><div class="subj">' + esc(r.subject) + '</div><div class="msg-box">' + esc(r.message) + '</div><div class="actions"><button class="btn" onclick="copyText(this, ROWS[' + ROWS.indexOf(r) + '].message)">Copiar mensaje</button>' + actionBtn + '</div></td>' +
      '<td><span class="badge ' + stBadge + '">' + esc(r.status) + '</span>' + (r.sender ? '<div class="sub">' + esc(r.sender) + '</div>' : '') + '</td>' +
      '</tr>';
  }).join('');
}

[elDate, elChannel, elTrack, elLang, elStatus].forEach(el => el.addEventListener('change', render));
elQuery.addEventListener('input', render);
render();
</script>
</body>
</html>`;
}

function main() {
  const rows = collectAllRows();
  const ledger = loadJsonSafe(LEDGER_PATH) || { leads: [] };
  const stats = {
    total: (ledger.leads || []).length,
    replied: (ledger.leads || []).filter((l) => l.status === 'replied').length
  };
  fs.writeFileSync(OUT_HTML, buildHtml(rows, stats), 'utf8');
  console.log(`Dashboard generado en ${OUT_HTML} (${rows.length} registros en ${new Set(rows.map((r) => r.date)).size} fechas).`);
}

main();
