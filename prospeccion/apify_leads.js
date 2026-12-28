#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');
const { loadLedger, findDuplicate, normalizeDomain, normalizeEmail } = require('./ledger');
const { hasValidMx, auditFunnel, isPersonalEmail } = require('./extract_emails');
const { verifyEmailSmtp } = require('./verify_smtp');

const ENV_PATH = path.resolve(__dirname, '..', '.env');
const ACTORS = {
  peakydev: 'peakydev~leads-scraper-ppe',
  pipelinelabs: 'pipelinelabs~leads-finder-with-emails-apollo-lusha-zoominfo'
};

function loadEnv() {
  if (!fs.existsSync(ENV_PATH)) return;
  for (const line of fs.readFileSync(ENV_PATH, 'utf8').split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq === -1) continue;
    const key = trimmed.slice(0, eq).trim();
    const val = trimmed.slice(eq + 1).trim().replace(/^["']|["']$/g, '');
    if (!(key in process.env)) process.env[key] = val;
  }
}

function parseCli(argv) {
  const opts = {
    actor: 'peakydev',
    country: [],
    personCountry: [],
    keywords: [],
    industry: [],
    domains: [],
    seniority: ['owner', 'founder', 'c_suite'],
    size: ['1 - 10', '11 - 50'],
    limit: 100,
    maxPerCompany: 1,
    audit: false,
    verifySmtp: false,
    onlyVerified: false,
    out: null
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--actor' && argv[i + 1]) opts.actor = argv[++i].toLowerCase();
    else if (a === '--country' && argv[i + 1]) opts.country = argv[++i].split(',').map((s) => s.trim()).filter(Boolean);
    else if (a === '--person-country' && argv[i + 1]) opts.personCountry = argv[++i].split(',').map((s) => s.trim()).filter(Boolean);
    else if (a === '--keywords' && argv[i + 1]) opts.keywords = argv[++i].split(',').map((s) => s.trim()).filter(Boolean);
    else if (a === '--industry' && argv[i + 1]) opts.industry = argv[++i].split(',').map((s) => s.trim()).filter(Boolean);
    else if (a === '--domains' && argv[i + 1]) opts.domains = argv[++i].split(',').map((s) => s.trim()).filter(Boolean);
    else if (a === '--seniority' && argv[i + 1]) opts.seniority = argv[++i].split(',').map((s) => s.trim()).filter(Boolean);
    else if (a === '--size' && argv[i + 1]) opts.size = argv[++i].split(',').map((s) => s.trim()).filter(Boolean);
    else if (a === '--limit' && argv[i + 1]) opts.limit = Number(argv[++i]);
    else if (a === '--audit') { opts.audit = true; opts.verifySmtp = true; }
    else if (a === '--verify-smtp') opts.verifySmtp = true;
    else if (a === '--no-smtp') opts.verifySmtp = false;
    else if (a === '--only-verified') { opts.verifySmtp = true; opts.onlyVerified = true; }
    else if (a === '--out' && argv[i + 1]) opts.out = argv[++i];
  }
  return opts;
}

async function fetchHomeHtml(url) {
  try {
    const clean = url.startsWith('http') ? url : `https://${url}`;
    return await Promise.race([
      fetch(clean, {
        headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36' },
        signal: AbortSignal.timeout(4500)
      }).then((r) => (r.ok ? r.text() : '')),
      new Promise((r) => setTimeout(() => r(''), 5000))
    ]);
  } catch {
    return '';
  }
}

async function main() {
  loadEnv();
  const token = process.env.APIFY_TOKEN;
  if (!token) {
    console.error('Falta APIFY_TOKEN en .env o variables de entorno.');
    process.exit(1);
  }

  const opts = parseCli(process.argv.slice(2));
  if (opts.keywords.length === 0 && opts.domains.length === 0 && opts.industry.length === 0) {
    console.error('Uso: node prospeccion/apify_leads.js --country "United States" --keywords "dental clinic,med spa" [--limit 50] [--audit] [--out file.json]');
    process.exit(1);
  }

  const actorId = ACTORS[opts.actor] || ACTORS.peakydev;
  let input;
  if (actorId === ACTORS.pipelinelabs) {
    input = {
      totalResults: opts.limit,
      personTitleIncludes: ['CEO', 'Founder', 'Owner', 'Director', 'Gerente', 'Propietario', 'Socio'],
      companyEmployeeMin: 2,
      companyEmployeeMax: 50,
      emailStatusIncludes: ['verified'],
      dontSaveProgress: true
    };
    if (opts.country.length) input.companyLocationCountryIncludes = opts.country;
    if (opts.personCountry.length) input.personLocationCountryIncludes = opts.personCountry;
    if (opts.keywords.length) input.companyKeywordIncludes = opts.keywords;
    if (opts.industry.length) input.companyIndustryIncludes = opts.industry;
    if (opts.domains.length) input.companyDomainIncludes = opts.domains;
  } else {
    input = {
      totalResults: Math.max(100, opts.limit),
      seniority: opts.seniority,
      companyEmployeeSize: opts.size,
      emailStatus: ['Verified']
    };
    if (opts.country.length) input.companyCountry = opts.country;
    if (opts.personCountry.length) input.personCountry = opts.personCountry;
    if (opts.keywords.length) input.webKeywords = opts.keywords;
    if (opts.industry.length) input.industry = opts.industry;
    if (opts.domains.length) input.companyDomain = opts.domains;
  }

  console.error(`Lanzando Apify (${actorId}) | limit=${opts.limit} | country=${opts.country.join(',')} | keywords=${opts.keywords.join(',')}...`);

  const runRes = await fetch(
    `https://api.apify.com/v2/acts/${actorId}/run-sync-get-dataset-items?token=${encodeURIComponent(token)}&timeout=180`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input)
    }
  );

  if (!runRes.ok) {
    console.error(`Error Apify (${runRes.status}):`, await runRes.text());
    process.exit(1);
  }

  const rawItems = await runRes.json();
  const ledger = loadLedger();
  const seenDomains = new Set();
  const leads = [];

  const FREE_MAIL = new Set(['gmail.com', 'yahoo.com', 'hotmail.com', 'outlook.com', 'icloud.com', 'aol.com', 'live.com']);

  for (const item of rawItems || []) {
    const email = normalizeEmail(item.email || item.work_email || item.workEmail || item.personalEmail);
    if (!email || email.includes('..')) continue;
    const emailDom = email.split('@')[1] || null;
    const rawWeb = item.companyWebsite || item.company_website || item.website || item.organization_website_url || (item.companyDomain ? `https://${item.companyDomain}` : null);
    const domain = normalizeDomain(rawWeb) || (emailDom && !FREE_MAIL.has(emailDom) ? emailDom : null);
    const website = domain ? `https://${domain}/` : null;
    if (domain && seenDomains.has(domain)) continue;
    if (domain) seenDomains.add(domain);

    const dup = findDuplicate(ledger, { email, website });
    if (dup.duplicate) continue;

    leads.push({
      first_name: item.firstName || item.first_name || null,
      last_name: item.lastName || item.last_name || null,
      full_name: item.fullName || item.full_name || [item.firstName || item.first_name, item.lastName || item.last_name].filter(Boolean).join(' ') || null,
      title: item.title || item.job_title || item.jobTitle || item.position || null,
      seniority: item.seniority || null,
      email,
      is_personal_email: isPersonalEmail(email),
      phone: item.phone || item.mobileNumber || item.mobile_number || item.companyPhone || item.company_phone || null,
      linkedin: item.linkedinUrl || item.linkedin_url || item.linkedin || null,
      company: item.companyName || item.company_name || item.organizationName || item.organization_name || domain || null,
      website,
      domain,
      country: item.companyCountry || item.company_country || item.country || null,
      city: item.companyCity || item.company_city || item.city || null,
      employees: item.companyEmployeeSize || item.employeeCount || null,
      industry: item.industry || null
    });
  }

  if (opts.audit || opts.verifySmtp) {
    console.error(`Auditando ${opts.audit ? 'embudos web, DNS MX' : 'DNS MX'}${opts.verifySmtp ? ' y SMTP local' : ''} de ${leads.length} decisores...`);
    const batchSize = opts.verifySmtp ? 5 : 15;
    for (let i = 0; i < leads.length; i += batchSize) {
      await Promise.all(leads.slice(i, i + batchSize).map(async (l) => {
        const [mxOk, html, smtp] = await Promise.all([
          hasValidMx(l.email),
          opts.audit && l.website ? fetchHomeHtml(l.website) : Promise.resolve(''),
          opts.verifySmtp ? verifyEmailSmtp(l.email) : Promise.resolve(null)
        ]);
        l.mx_valid = mxOk;
        if (opts.audit) l.audit = html ? auditFunnel(html) : null;
        if (smtp) {
          l.smtp_status = smtp.status;
          l.smtp_host = smtp.host;
          l.smtp_reason = smtp.reason;
          l.smtp_msg = smtp.msg;
        }
      }));
    }
  }

  let finalLeads = leads;
  let smtpInvalidDropped = 0;
  if (opts.verifySmtp) {
    const rank = { verified: 0, catch_all: 1, unverifiable: 2, invalid: 3 };
    smtpInvalidDropped = leads.filter((l) => l.smtp_status === 'invalid').length;
    finalLeads = leads
      .filter((l) => (opts.onlyVerified ? l.smtp_status === 'verified' : l.smtp_status !== 'invalid'))
      .sort((a, b) => (rank[a.smtp_status] ?? 9) - (rank[b.smtp_status] ?? 9));
  }

  const output = {
    actor: actorId,
    raw_returned: (rawItems || []).length,
    unique_clean_leads: finalLeads.length,
    personal_emails: finalLeads.filter((l) => l.is_personal_email).length,
    mx_valid_count: (opts.audit || opts.verifySmtp) ? finalLeads.filter((l) => l.mx_valid).length : null,
    smtp_summary: opts.verifySmtp ? {
      verified: finalLeads.filter((l) => l.smtp_status === 'verified').length,
      catch_all: finalLeads.filter((l) => l.smtp_status === 'catch_all').length,
      unverifiable: finalLeads.filter((l) => l.smtp_status === 'unverifiable').length,
      invalid_dropped: smtpInvalidDropped
    } : null,
    leads: finalLeads
  };

  const json = JSON.stringify(output, null, 2);
  if (opts.out) {
    fs.writeFileSync(opts.out, json + '\n', 'utf8');
    console.error(`Guardados ${finalLeads.length} decisores en ${opts.out}` + (opts.verifySmtp ? ` (SMTP: ${JSON.stringify(output.smtp_summary)})` : ''));
  } else {
    console.log(json);
  }
  process.exit(0);
}

main().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
