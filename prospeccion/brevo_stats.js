#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');

const ENV_PATH = path.resolve(__dirname, '..', '.env');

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

async function main() {
  loadEnv();
  const apiKey = process.env.BREVO_API_KEY;
  if (!apiKey) {
    console.error('Falta BREVO_API_KEY (xkeysib-...) en .env');
    process.exit(1);
  }

  const args = process.argv.slice(2);
  let startDate = '2026-12-22';
  let endDate = new Date().toISOString().slice(0, 10);
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--start' && args[i + 1]) startDate = args[++i];
    else if (args[i] === '--end' && args[i + 1]) endDate = args[++i];
  }

  const headers = { 'api-key': apiKey, accept: 'application/json' };
  const [aggRes, dailyRes] = await Promise.all([
    fetch(`https://api.brevo.com/v3/smtp/statistics/aggregatedReport?startDate=${startDate}&endDate=${endDate}`, { headers }),
    fetch(`https://api.brevo.com/v3/smtp/statistics/reports?startDate=${startDate}&endDate=${endDate}`, { headers })
  ]);

  if (!aggRes.ok) {
    console.error(`Brevo API error (${aggRes.status}):`, await aggRes.text());
    process.exit(1);
  }

  const agg = await aggRes.json();
  const daily = dailyRes.ok ? await dailyRes.json() : { reports: [] };

  const req = agg.requests || 0;
  const del = agg.delivered || 0;
  const opens = agg.uniqueOpens || 0;
  const hard = agg.hardBounces || 0;
  const soft = agg.softBounces || 0;
  const spam = agg.spamReports || 0;
  const blocked = agg.blocked || 0;

  console.log(`\n=== Brevo Stats (${startDate} -> ${endDate}) ===`);
  console.log(JSON.stringify({
    requests: req,
    delivered: del,
    delivery_rate: req ? `${((del / req) * 100).toFixed(1)}%` : '0%',
    unique_opens: opens,
    open_rate: del ? `${((opens / del) * 100).toFixed(1)}%` : '0%',
    hard_bounces: hard,
    soft_bounces: soft,
    blocked,
    spam_reports: spam
  }, null, 2));

  if (Array.isArray(daily.reports) && daily.reports.length > 0) {
    console.log('\n=== Por día ===');
    for (const r of daily.reports) {
      const rate = r.delivered ? `${((r.uniqueOpens / r.delivered) * 100).toFixed(1)}%` : '0%';
      console.log(`${r.date} | sent:${r.requests} del:${r.delivered} opens:${r.uniqueOpens} (${rate}) hardB:${r.hardBounces} softB:${r.softBounces} spam:${r.spamReports}`);
    }
  }
}

main().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
