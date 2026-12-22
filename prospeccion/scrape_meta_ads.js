#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');
const { loadLedger, findDuplicate } = require('./ledger');

const CHROME_CANDIDATES = [
  process.env.CHROME_PATH,
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  process.env.LOCALAPPDATA ? path.join(process.env.LOCALAPPDATA, 'Google\\Chrome\\Application\\chrome.exe') : null,
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe'
].filter(Boolean);

function findBrowser() {
  for (const p of CHROME_CANDIDATES) {
    if (fs.existsSync(p)) return p;
  }
  throw new Error('No se encontró Chrome ni Edge instalado. Configura CHROME_PATH en .env.');
}

function parseCli(argv) {
  const opts = { country: 'ES', query: '', limit: 20, scrolls: 3, out: null, pageInfo: null };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--country' && argv[i + 1]) opts.country = argv[++i].toUpperCase();
    else if (a === '--query' && argv[i + 1]) opts.query = argv[++i];
    else if (a === '--limit' && argv[i + 1]) opts.limit = Number(argv[++i]);
    else if (a === '--scrolls' && argv[i + 1]) opts.scrolls = Number(argv[++i]);
    else if (a === '--out' && argv[i + 1]) opts.out = argv[++i];
    else if (a === '--page-info' && argv[i + 1]) opts.pageInfo = argv[++i];
  }
  return opts;
}

const MONTHS_MAP = {
  jan: 0, ene: 0, feb: 1, mar: 2, apr: 3, abr: 3, may: 4, jun: 5,
  jul: 6, aug: 7, ago: 7, sep: 8, sept: 8, oct: 9, nov: 10, dec: 11, dic: 11
};

function parseAdStartDate(text) {
  if (!text) return { started_raw: null, started_iso: null, months_running: null };
  // EN: "Started running on Nov 5, 2026" or "Started running on 5 Nov 2026"
  // ES: "En circulación desde el 5 nov 2026" or "En circulación desde el 5 de nov de 2026"
  let m = text.match(/Started running on\s+([A-Za-z]+)\s+(\d{1,2}),?\s+(\d{4})/i);
  let year, month, day;
  if (m) {
    month = MONTHS_MAP[m[1].slice(0, 3).toLowerCase()];
    day = Number(m[2]);
    year = Number(m[3]);
  } else {
    m = text.match(/(?:Started running on|En circulación desde(?:\s+el)?)\s+(\d{1,2})\s+(?:de\s+)?([A-Za-záéíóú]+)\.?\s+(?:de\s+)?(\d{4})/i);
    if (m) {
      day = Number(m[1]);
      month = MONTHS_MAP[m[2].slice(0, 3).toLowerCase()];
      year = Number(m[3]);
    }
  }
  if (year && month !== undefined && day) {
    const dt = new Date(Date.UTC(year, month, day));
    const months = Number(((Date.now() - dt.getTime()) / (1000 * 60 * 60 * 24 * 30.44)).toFixed(1));
    return {
      started_raw: m[0],
      started_iso: dt.toISOString().slice(0, 10),
      months_running: months
    };
  }
  return { started_raw: null, started_iso: null, months_running: null };
}

function unwrapFacebookLink(href) {
  if (!href) return null;
  try {
    const u = new URL(href);
    if (u.hostname.includes('l.facebook.com') && u.searchParams.get('u')) {
      return u.searchParams.get('u');
    }
    return href;
  } catch {
    return href;
  }
}

function parseFollowerCount(str) {
  if (!str) return null;
  const clean = str.toLowerCase().replace(/\s+/g, ' ').trim();
  const m = clean.match(/([\d.,]+)\s*(k|mil|m)?/);
  if (!m) return null;
  let rawNum = m[1];
  const unit = m[2];
  if (unit === 'k' || unit === 'mil') {
    const num = parseFloat(rawNum.replace(',', '.'));
    return Math.round(num * 1000);
  }
  if (unit === 'm') {
    const num = parseFloat(rawNum.replace(',', '.'));
    return Math.round(num * 1000000);
  }
  return parseInt(rawNum.replace(/[.,]/g, ''), 10) || null;
}

async function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function main() {
  const opts = parseCli(process.argv.slice(2));
  if (!opts.query && !opts.pageInfo) {
    console.error('Uso:\n  node prospeccion/scrape_meta_ads.js --country ES --query "agencia automatizacion IA" [--limit 20] [--scrolls 3] [--out out.json]\n  node prospeccion/scrape_meta_ads.js --page-info <numeric_page_id>');
    process.exit(1);
  }

  const { default: puppeteer } = await import('puppeteer-core');
  const executablePath = findBrowser();
  const browser = await puppeteer.launch({
    executablePath,
    headless: 'new',
    args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-blink-features=AutomationControlled', '--lang=en-US']
  });

  try {
    const page = await browser.newPage();
    await page.setViewport({ width: 1366, height: 900 });
    await page.setUserAgent('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36');

    if (opts.pageInfo) {
      const pageUrl = `https://www.facebook.com/ads/library/?active_status=active&ad_type=all&country=ALL&view_all_page_id=${encodeURIComponent(opts.pageInfo)}&media_type=all`;
      await page.goto(pageUrl, { waitUntil: 'networkidle2', timeout: 35000 }).catch(() => {});
      await sleep(2500);
      await page.evaluate(() => {
        const buttons = Array.from(document.querySelectorAll('button, div[role="button"]'));
        const cookieBtn = buttons.find((b) => /Decline optional cookies|Allow all cookies|Rechazar cookies|Permitir todas/i.test(b.innerText || ''));
        if (cookieBtn) cookieBtn.click();
      }).catch(() => {});
      await sleep(1500);
      await page.evaluate(() => {
        const tabs = Array.from(document.querySelectorAll('a, div[role="tab"], div[role="button"]'));
        const aboutTab = tabs.find((t) => /^(About|Información)$/i.test((t.innerText || '').trim()));
        if (aboutTab) aboutTab.click();
      }).catch(() => {});
      await sleep(1500);
      const info = await page.evaluate(() => {
        const text = document.body?.innerText || '';
        const header = text.slice(0, 4000);
        const igMatch = header.match(/@([a-zA-Z0-9._]{2,30})[\s\S]{0,40}?([\d.,]+\s*(?:K|M|mil)?)\s*(?:followers|seguidores)/i)
          || header.match(/@([a-zA-Z0-9._]{2,30})/);
        const resultsMatch = header.match(/~?([\d.,]+)\s+(?:results|resultados)/i);
        return {
          ig_handle: igMatch ? `@${igMatch[1]}` : null,
          ig_followers_raw: igMatch && igMatch[2] ? igMatch[2].trim() : null,
          total_active_results_raw: resultsMatch ? resultsMatch[1] : null
        };
      });
      const out = {
        page_id: opts.pageInfo,
        ig_handle: info.ig_handle,
        ig_followers: parseFollowerCount(info.ig_followers_raw),
        ig_followers_raw: info.ig_followers_raw,
        total_active_results: parseFollowerCount(info.total_active_results_raw),
        passes_ig_500: (parseFollowerCount(info.ig_followers_raw) || 0) >= 500
      };
      console.log(JSON.stringify(out, null, 2));
      return;
    }

    const url = `https://www.facebook.com/ads/library/?active_status=active&ad_type=all&country=${encodeURIComponent(opts.country)}&q=${encodeURIComponent(opts.query)}&search_type=keyword_unordered&media_type=all`;
    await page.goto(url, { waitUntil: 'networkidle2', timeout: 35000 }).catch(() => {});
    await sleep(3000);

    // Dismiss optional cookie dialog if shown
    await page.evaluate(() => {
      const buttons = Array.from(document.querySelectorAll('button, div[role="button"]'));
      const btn = buttons.find((b) => /Decline optional cookies|Allow all cookies|Rechazar cookies|Permitir todas/i.test(b.innerText || ''));
      if (btn) btn.click();
    }).catch(() => {});
    await sleep(1500);

    // Check for CAPTCHA / login block (do NOT bypass)
    const blockCheck = await page.evaluate(() => {
      const body = document.body?.innerText || '';
      if (/captcha|confirm you.?re human|log in to continue|inicia sesión para continuar/i.test(body.slice(0, 1000)) && !/Library ID|Identificador de la biblioteca/i.test(body)) {
        return true;
      }
      return false;
    });

    if (blockCheck) {
      console.log(JSON.stringify({ blocked: true, reason: 'Meta Ad Library requested login or CAPTCHA', advertisers: [] }, null, 2));
      return;
    }

    // Scroll to load more ad cards
    for (let s = 0; s < opts.scrolls; s++) {
      await page.evaluate(() => window.scrollBy(0, window.innerHeight * 2));
      await sleep(1800);
    }

    // Extract ad cards from DOM
    const rawCards = await page.evaluate(() => {
      const idRegex = /(?:Library ID|Identificador de la biblioteca):\s*(\d+)/i;
      const allDivs = Array.from(document.querySelectorAll('div'));
      const seenIds = new Set();
      const cards = [];

      for (const div of allDivs) {
        const text = div.innerText || '';
        if (text.length < 80 || text.length > 5000) continue;
        const m = text.match(idRegex);
        if (!m) continue;
        const libId = m[1];
        if (seenIds.has(libId)) continue;

        // Pick the tightest container that has both Library ID and an advertiser link
        const links = Array.from(div.querySelectorAll('a[href]')).map((a) => ({
          href: a.href,
          text: (a.innerText || '').trim()
        }));
        const fbPageLink = links.find((l) => /facebook\.com\/(?!ads\/library|help|policies|l\.php|privacy)/i.test(l.href) && l.text.length >= 2 && l.text.length <= 80);
        if (!fbPageLink) continue;

        // Avoid huge parent wrappers containing multiple Library IDs
        const allMatches = text.match(/(?:Library ID|Identificador de la biblioteca):\s*\d+/gi) || [];
        if (allMatches.length > 1) continue;

        seenIds.add(libId);

        const extLink = links.find((l) => l.href.includes('l.facebook.com/l.php') || (!l.href.includes('facebook.com') && l.href.startsWith('http')));
        const igLink = links.find((l) => /instagram\.com\/([A-Za-z0-9._]+)/i.test(l.href));
        const versionsMatch = text.match(/(\d+)\s+(?:ads use this creative|anuncios usan este contenido)/i);
        const igInlineMatch = text.match(/@([a-zA-Z0-9._]{2,30})/);

        cards.push({
          library_id: libId,
          advertiser: fbPageLink.text,
          fb_page_url: fbPageLink.href.split('?')[0],
          destination_url: extLink ? extLink.href : null,
          ig_url: igLink ? igLink.href : null,
          ig_inline: igInlineMatch ? `@${igInlineMatch[1]}` : null,
          versions_count: versionsMatch ? Number(versionsMatch[1]) : 1,
          raw_text: text
        });
      }
      return cards;
    });

    const ledger = loadLedger();
    const byAdvertiser = new Map();

    for (const c of rawCards) {
      const dest = unwrapFacebookLink(c.destination_url);
      const parsedDate = parseAdStartDate(c.raw_text);
      const key = c.fb_page_url || c.advertiser.toLowerCase();

      // Extract clean ad copy snippet (lines after Sponsored/Publicidad)
      const lines = c.raw_text.split('\n').map((l) => l.trim()).filter(Boolean);
      const sponsoredIdx = lines.findIndex((l) => /^(Sponsored|Publicidad)$/i.test(l));
      const copyLines = sponsoredIdx !== -1 ? lines.slice(sponsoredIdx + 1, sponsoredIdx + 6) : lines.slice(3, 8);
      const adCopy = copyLines.join(' ').slice(0, 280);

      if (!byAdvertiser.has(key)) {
        const dup = findDuplicate(ledger, { website: dest, ig_handle: c.ig_inline });
        byAdvertiser.set(key, {
          advertiser: c.advertiser,
          country: opts.country,
          query: opts.query,
          fb_page_url: c.fb_page_url,
          destination_url: dest,
          ig_handle: c.ig_inline || null,
          active_ads_seen: 1,
          max_versions_seen: c.versions_count,
          oldest_started_iso: parsedDate.started_iso,
          max_months_running: parsedDate.months_running,
          sample_library_id: c.library_id,
          ad_copy_sample: adCopy,
          duplicate_in_ledger: dup.duplicate,
          duplicate_reason: dup.matched_by
        });
      } else {
        const entry = byAdvertiser.get(key);
        entry.active_ads_seen += 1;
        entry.max_versions_seen = Math.max(entry.max_versions_seen, c.versions_count);
        if (!entry.destination_url && dest) entry.destination_url = dest;
        if (!entry.ig_handle && c.ig_inline) entry.ig_handle = c.ig_inline;
        if (parsedDate.started_iso && (!entry.oldest_started_iso || parsedDate.started_iso < entry.oldest_started_iso)) {
          entry.oldest_started_iso = parsedDate.started_iso;
          entry.max_months_running = parsedDate.months_running;
        }
      }
    }

    const advertisers = Array.from(byAdvertiser.values())
      .map((a) => ({
        ...a,
        passes_ad_rule: a.active_ads_seen >= 3 || a.max_versions_seen >= 3 || (a.max_months_running !== null && a.max_months_running >= 3)
      }))
      .sort((a, b) => Number(b.passes_ad_rule) - Number(a.passes_ad_rule) || b.active_ads_seen - a.active_ads_seen)
      .slice(0, opts.limit);

    const output = {
      blocked: false,
      country: opts.country,
      query: opts.query,
      total_cards_scraped: rawCards.length,
      unique_advertisers: advertisers.length,
      advertisers
    };

    const json = JSON.stringify(output, null, 2);
    if (opts.out) {
      fs.writeFileSync(opts.out, json + '\n', 'utf8');
      console.error(`Guardados ${advertisers.length} anunciantes en ${opts.out}`);
    } else {
      console.log(json);
    }
  } finally {
    await browser.close();
  }
}

main().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
