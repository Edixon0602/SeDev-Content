#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');

const LEDGER_PATH = path.join(__dirname, 'ledger.json');

function normalizeIg(handle) {
  if (!handle) return null;
  return String(handle).trim().toLowerCase().replace(/^@+/, '').replace(/\/+$/, '');
}

function normalizeEmail(email) {
  if (!email) return null;
  return String(email).trim().toLowerCase();
}

function normalizeDomain(urlOrDomain) {
  if (!urlOrDomain) return null;
  try {
    const raw = String(urlOrDomain).trim().toLowerCase();
    const withProto = raw.startsWith('http://') || raw.startsWith('https://') ? raw : `https://${raw}`;
    const host = new URL(withProto).hostname.replace(/^www\./, '');
    return host || null;
  } catch {
    return null;
  }
}

function normalizePhone(phone) {
  if (!phone) return null;
  const digits = String(phone).replace(/\D/g, '');
  return digits.length >= 9 && digits.length <= 15 ? digits : null;
}

function normalizeLinkedin(url) {
  if (!url) return null;
  const m = String(url).trim().toLowerCase().match(/linkedin\.com\/in\/([^/?#]+)/i);
  return m ? `https://www.linkedin.com/in/${m[1].replace(/\/+$/, '')}` : null;
}

function loadLedger() {
  if (!fs.existsSync(LEDGER_PATH)) {
    return { version: 1, updated_at: new Date().toISOString(), leads: [] };
  }
  return JSON.parse(fs.readFileSync(LEDGER_PATH, 'utf8'));
}

function saveLedger(ledger) {
  ledger.updated_at = new Date().toISOString();
  const tmpPath = `${LEDGER_PATH}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(ledger, null, 2) + '\n', 'utf8');
  fs.renameSync(tmpPath, LEDGER_PATH);
}

function findDuplicate(ledger, candidate) {
  const ig = normalizeIg(candidate.ig_handle);
  const email = normalizeEmail(candidate.email || candidate.to);
  const domain = normalizeDomain(candidate.website || candidate.domain);
  const whatsapp = normalizePhone(candidate.whatsapp || candidate.phone);
  const linkedin = normalizeLinkedin(candidate.linkedin);

  for (const lead of ledger.leads) {
    if (ig && normalizeIg(lead.ig_handle) === ig) {
      return { duplicate: true, matched_by: 'ig_handle', existing: lead };
    }
    if (email && normalizeEmail(lead.email) === email) {
      return { duplicate: true, matched_by: 'email', existing: lead };
    }
    if (whatsapp && normalizePhone(lead.whatsapp) === whatsapp) {
      return { duplicate: true, matched_by: 'whatsapp', existing: lead };
    }
    if (linkedin && normalizeLinkedin(lead.linkedin) === linkedin) {
      return { duplicate: true, matched_by: 'linkedin', existing: lead };
    }
    if (domain && normalizeDomain(lead.website) === domain) {
      return { duplicate: true, matched_by: 'domain', existing: lead };
    }
  }
  return { duplicate: false, matched_by: null, existing: null };
}

function addLeads(newLeads) {
  const ledger = loadLedger();
  const added = [];
  const skipped = [];

  for (const item of newLeads) {
    const dup = findDuplicate(ledger, item);
    if (dup.duplicate) {
      skipped.push({ item, matched_by: dup.matched_by, existing_id: dup.existing.id });
      continue;
    }
    const ig = normalizeIg(item.ig_handle);
    const email = normalizeEmail(item.email || item.to);
    const domain = normalizeDomain(item.website);
    const whatsapp = normalizePhone(item.whatsapp || item.phone);
    const linkedin = normalizeLinkedin(item.linkedin);
    const id = item.id || (email ? `email:${email}` : whatsapp ? `wa:${whatsapp}` : linkedin ? `li:${linkedin.split('/in/')[1]}` : ig ? `ig:${ig}` : `web:${domain || Date.now()}`);

    const entry = {
      id,
      name: item.name || domain || ig || email || whatsapp,
      track: item.track || 'track_a_agencies',
      lang: item.lang || 'es',
      channel: item.channel || (email ? 'email' : whatsapp ? 'whatsapp' : linkedin ? 'linkedin' : 'ig_dm'),
      ig_handle: ig ? `@${ig}` : null,
      whatsapp: whatsapp || null,
      linkedin: linkedin || null,
      website: item.website || null,
      email: email || null,
      status: item.status || 'drafted',
      whatsapp_status: item.whatsapp_status || null,
      linkedin_status: item.linkedin_status || null,
      batch_date: item.batch_date || new Date().toISOString().slice(0, 10),
      sent_at: item.sent_at || null,
      sender_email: item.sender_email || null,
      followup_sent_at: item.followup_sent_at || null
    };
    ledger.leads.push(entry);
    added.push(entry);
  }

  if (added.length > 0) saveLedger(ledger);
  return { added: added.length, skipped: skipped.length, skipped_details: skipped };
}

function getDueFollowups(minDays = 3, maxDays = 10) {
  const ledger = loadLedger();
  const now = Date.now();
  const msDay = 24 * 60 * 60 * 1000;

  return ledger.leads.filter((lead) => {
    if (lead.followup_sent_at) return false;
    if (['replied', 'opted_out', 'bounced', 'followup_sent'].includes(lead.status)) return false;
    const refDate = lead.sent_at || (lead.batch_date ? `${lead.batch_date}T12:00:00Z` : null);
    if (!refDate) return false;
    const ageDays = (now - new Date(refDate).getTime()) / msDay;
    return ageDays >= minDays && ageDays <= maxDays;
  });
}

function parseArgs(argv) {
  const args = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const tok = argv[i];
    if (tok.startsWith('--')) {
      const key = tok.slice(2);
      const next = argv[i + 1];
      if (!next || next.startsWith('--')) {
        args[key] = true;
      } else {
        args[key] = next;
        i++;
      }
    } else {
      args._.push(tok);
    }
  }
  return args;
}

if (require.main === module) {
  const args = parseArgs(process.argv.slice(2));
  const cmd = args._[0] || 'stats';

  if (cmd === 'check') {
    const ledger = loadLedger();
    const res = findDuplicate(ledger, {
      ig_handle: args.ig,
      email: args.email,
      website: args.domain || args.website
    });
    console.log(JSON.stringify(res, null, 2));
  } else if (cmd === 'add') {
    if (!args.file) {
      console.error('Usage: node prospeccion/ledger.js add --file <leads.json>');
      process.exit(1);
    }
    const raw = JSON.parse(fs.readFileSync(args.file, 'utf8'));
    const list = Array.isArray(raw) ? raw : raw.leads || raw.emails || [];
    const res = addLeads(list);
    console.log(JSON.stringify(res, null, 2));
  } else if (cmd === 'followups') {
    const days = Number(args.days || 3);
    const due = getDueFollowups(days);
    console.log(JSON.stringify({ count: due.length, leads: due }, null, 2));
  } else if (cmd === 'mark') {
    if (!args.id || (!args.status && !args['linkedin-status'] && !args['whatsapp-status'])) {
      console.error('Usage: node prospeccion/ledger.js mark --id <id> [--status <sent|replied|followup_sent|opted_out|bounced>] [--linkedin-status <queued|connected|messaged|replied>] [--whatsapp-status <queued|sent|replied>]');
      process.exit(1);
    }
    const ledger = loadLedger();
    const normLi = normalizeLinkedin(args.id);
    const normWa = normalizePhone(args.id);
    const found = ledger.leads.find((l) =>
      l.id === args.id ||
      l.ig_handle === args.id ||
      l.email === args.id ||
      (normLi && normalizeLinkedin(l.linkedin) === normLi) ||
      (normWa && normalizePhone(l.whatsapp) === normWa)
    );
    if (!found) {
      console.error(`Lead not found: ${args.id}`);
      process.exit(1);
    }
    if (args.status) {
      found.status = args.status;
      if (args.status === 'sent' && !found.sent_at) found.sent_at = new Date().toISOString();
      if (args.status === 'followup_sent') found.followup_sent_at = new Date().toISOString();
    }
    if (args['linkedin-status']) found.linkedin_status = args['linkedin-status'];
    if (args['whatsapp-status']) found.whatsapp_status = args['whatsapp-status'];
    saveLedger(ledger);
    console.log(JSON.stringify(found, null, 2));
  } else if (cmd === 'stats') {
    const ledger = loadLedger();
    const byStatus = {};
    const byTrack = {};
    const byChannel = {};
    for (const l of ledger.leads) {
      byStatus[l.status] = (byStatus[l.status] || 0) + 1;
      byTrack[l.track] = (byTrack[l.track] || 0) + 1;
      byChannel[l.channel] = (byChannel[l.channel] || 0) + 1;
    }
    console.log(JSON.stringify({ total: ledger.leads.length, byStatus, byTrack, byChannel }, null, 2));
  } else {
    console.error(`Unknown command: ${cmd}`);
    process.exit(1);
  }
}

module.exports = {
  LEDGER_PATH,
  loadLedger,
  saveLedger,
  findDuplicate,
  addLeads,
  getDueFollowups,
  normalizeIg,
  normalizeEmail,
  normalizeDomain,
  normalizePhone,
  normalizeLinkedin
};
