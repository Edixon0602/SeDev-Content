#!/usr/bin/env node
'use strict';

const fs = require('fs');
const dns = require('dns').promises;
const { loadLedger, findDuplicate, normalizeDomain } = require('./ledger');

const EMAIL_REGEX = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,12}/g;

const BLOCKED_DOMAINS = new Set([
  'example.com', 'yourdomain.com', 'domain.com', 'email.com', 'sentry.io',
  'wixpress.com', 'wix.com', 'wordpress.org', 'wordpress.com', 'w3.org',
  'schema.org', 'google.com', 'facebook.com', 'instagram.com', 'twitter.com',
  'linkedin.com', 'tiktok.com', 'youtube.com', 'cloudflare.com', 'jsdelivr.net',
  'bootstrapcdn.com', 'googleapis.com', 'gstatic.com', 'gravatar.com',
  'godaddy.com', 'squarespace.com', 'shopify.com', 'hubspot.com', 'mailchimp.com'
]);

const BLOCKED_PREFIXES = [
  'noreply', 'no-reply', 'donotreply', 'do-not-reply', 'mailer-daemon',
  'postmaster', 'abuse', 'dpo', 'gdpr', 'rgpd', 'privacy', 'privacidad',
  'protecciondatos', 'protecciondedatos', 'legal', 'unsubscribe', 'bounce',
  'notifications', 'alerts', 'webmaster', 'ejemplo', 'youremail', 'u003e'
];

const CONTACT_PATHS = ['', '/contact', '/contacto', '/contactar', '/contact-us', '/about', '/aviso-legal', '/politica-de-privacidad'];

function decodeCfEmails(html) {
  const results = [];
  const regex = /data-cfemail="([0-9a-fA-F]+)"/g;
  let m;
  while ((m = regex.exec(html)) !== null) {
    const hex = m[1];
    if (hex.length < 4) continue;
    const key = parseInt(hex.slice(0, 2), 16);
    let out = '';
    for (let i = 2; i < hex.length; i += 2) {
      out += String.fromCharCode(parseInt(hex.slice(i, i + 2), 16) ^ key);
    }
    if (out.includes('@')) results.push(out);
  }
  return results;
}

function discoverContactLinks(html, baseOrigin) {
  const discovered = new Set();
  const hrefRegex = /href=["']([^"'#]+)["']/gi;
  let m;
  while ((m = hrefRegex.exec(html)) !== null) {
    const href = m[1].trim();
    if (!/(contact|aviso|legal|privac|about|nosotros|equipo|team)/i.test(href)) continue;
    try {
      const resolved = new URL(href, baseOrigin);
      if (resolved.origin === baseOrigin) {
        discovered.add(resolved.pathname);
      }
    } catch {}
    if (discovered.size >= 4) break;
  }
  return Array.from(discovered);
}

const mxCache = new Map();

async function hasValidMx(email) {
  const domain = email.split('@')[1]?.toLowerCase();
  if (!domain) return false;
  if (mxCache.has(domain)) return mxCache.get(domain);
  try {
    const records = await dns.resolveMx(domain);
    const valid = Array.isArray(records) && records.length > 0;
    mxCache.set(domain, valid);
    return valid;
  } catch {
    mxCache.set(domain, false);
    return false;
  }
}

function isGoodEmail(rawEmail) {
  const email = rawEmail.toLowerCase().trim();
  if (email.length > 80) return false;
  if (/\.(png|jpg|jpeg|gif|svg|webp|ico|css|js|woff|ttf|pdf)$/i.test(email)) return false;
  const [local, domain] = email.split('@');
  if (!local || !domain) return false;
  if (BLOCKED_DOMAINS.has(domain)) return false;
  for (const blocked of BLOCKED_DOMAINS) {
    if (domain.endsWith(`.${blocked}`)) return false;
  }
  if (BLOCKED_PREFIXES.some((p) => local === p || local.startsWith(`${p}.`) || local.startsWith(`${p}-`))) {
    return false;
  }
  return true;
}

function scoreEmail(email, siteDomain) {
  const [local, domain] = email.split('@');
  let score = 0;
  if (siteDomain && (domain === siteDomain || domain.endsWith(`.${siteDomain}`))) score += 50;
  if (['hola', 'hello', 'info', 'contact', 'contacto', 'sales', 'ventas', 'hi', 'team', 'equipo'].includes(local)) {
    score += 15;
  } else if (/^[a-z]{2,18}(\.[a-z]{2,18})?$/.test(local)) {
    // Likely a personal/founder email (e.g. juan@ or juan.perez@)
    score += 30;
  }
  return score;
}

async function fetchHtml(url, timeoutMs = 7000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      redirect: 'follow',
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
        'Accept': 'text/html,application/xhtml+xml'
      }
    });
    if (!res.ok) return '';
    const ct = res.headers.get('content-type') || '';
    if (!ct.includes('text/html') && !ct.includes('text/plain')) return '';
    const text = await res.text();
    return text.slice(0, 300000);
  } catch {
    return '';
  } finally {
    clearTimeout(timer);
  }
}

async function extractFromWebsite(rawUrl, ledger) {
  const cleanUrl = rawUrl.startsWith('http://') || rawUrl.startsWith('https://') ? rawUrl : `https://${rawUrl}`;
  const siteDomain = normalizeDomain(cleanUrl);
  if (!siteDomain) return { website: rawUrl, domain: null, emails: [], best_email: null, duplicate: false };

  const baseOrigin = new URL(cleanUrl).origin;
  const found = new Set();
  const visited = new Set();
  const queue = [...CONTACT_PATHS];

  while (queue.length > 0 && visited.size < 8) {
    const suffix = queue.shift();
    const target = suffix === '' ? cleanUrl : `${baseOrigin}${suffix.startsWith('/') ? suffix : '/' + suffix}`;
    if (visited.has(target)) continue;
    visited.add(target);

    const html = await fetchHtml(target);
    if (!html) continue;

    if (visited.size === 1) {
      for (const extraPath of discoverContactLinks(html, baseOrigin)) {
        if (!queue.includes(extraPath)) queue.unshift(extraPath);
      }
    }

    for (const cfEmail of decodeCfEmails(html)) {
      if (isGoodEmail(cfEmail)) found.add(cfEmail.toLowerCase());
    }

    // Decode simple obfuscations like [at] or %40
    const decoded = html.replace(/%40/gi, '@').replace(/\s*\[at\]\s*/gi, '@');
    const matches = decoded.match(EMAIL_REGEX) || [];
    for (const m of matches) {
      if (isGoodEmail(m)) found.add(m.toLowerCase());
    }
    if (found.size >= 3) break;
  }

  const verified = [];
  for (const email of found) {
    const mxOk = await hasValidMx(email);
    if (mxOk) {
      verified.push({ email, score: scoreEmail(email, siteDomain), mx_valid: true });
    }
  }

  verified.sort((a, b) => b.score - a.score);
  const bestEmail = verified[0]?.email || null;
  const dup = findDuplicate(ledger, { email: bestEmail, website: cleanUrl });

  return {
    website: cleanUrl,
    domain: siteDomain,
    best_email: bestEmail,
    all_verified_emails: verified.map((v) => v.email),
    mx_valid: Boolean(bestEmail),
    duplicate: dup.duplicate,
    duplicate_reason: dup.matched_by
  };
}

async function runPool(items, concurrency, fn) {
  const results = new Array(items.length);
  let idx = 0;
  async function worker() {
    while (idx < items.length) {
      const current = idx++;
      results[current] = await fn(items[current]);
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, worker));
  return results;
}

if (require.main === module) {
  (async () => {
    const args = process.argv.slice(2);
    let urls = [];
    let outFile = null;

    for (let i = 0; i < args.length; i++) {
      if (args[i] === '--file' && args[i + 1]) {
        const raw = JSON.parse(fs.readFileSync(args[++i], 'utf8'));
        urls.push(...(Array.isArray(raw) ? raw : raw.urls || []));
      } else if (args[i] === '--out' && args[i + 1]) {
        outFile = args[++i];
      } else if (!args[i].startsWith('--')) {
        urls.push(args[i]);
      }
    }

    if (urls.length === 0) {
      console.error('Usage: node prospeccion/extract_emails.js <url1> [url2 ...] [--file urls.json] [--out result.json]');
      process.exit(1);
    }

    const ledger = loadLedger();
    const results = await runPool(urls, 5, (u) => extractFromWebsite(u, ledger));
    const json = JSON.stringify(results, null, 2);

    if (outFile) {
      fs.writeFileSync(outFile, json + '\n', 'utf8');
      console.error(`Saved ${results.length} results to ${outFile}`);
    } else {
      console.log(json);
    }
  })();
}

module.exports = { extractFromWebsite, hasValidMx };
