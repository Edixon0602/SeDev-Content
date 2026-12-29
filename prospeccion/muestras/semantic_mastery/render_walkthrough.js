const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const puppeteer = require('puppeteer-core');

const BASE_DIR = __dirname;
const BUILD_DIR = path.join(BASE_DIR, 'build');
const PREVIEW_DIR = path.join(BUILD_DIR, 'previews');
const HTML_PATH = path.join(BASE_DIR, 'walkthrough.html');
const OUT_MP4 = path.join(BASE_DIR, 'semantic_mastery_walkthrough.mp4');

const CHROME_CANDIDATES = [
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe'
];

function findChrome() {
  for (const p of CHROME_CANDIDATES) {
    if (fs.existsSync(p)) return p;
  }
  throw new Error('Chrome/Edge not found');
}

async function main() {
  const isPreview = process.argv.includes('--preview');
  fs.mkdirSync(BUILD_DIR, { recursive: true });
  fs.mkdirSync(PREVIEW_DIR, { recursive: true });

  const timingsPath = path.join(BUILD_DIR, 'timings.json');
  let timings = null;
  if (!isPreview) {
    if (!fs.existsSync(timingsPath)) {
      console.error('Missing build/timings.json. Run prepare_audio.js first.');
      process.exit(1);
    }
    timings = JSON.parse(fs.readFileSync(timingsPath, 'utf8'));
  }

  const browser = await puppeteer.launch({
    executablePath: findChrome(),
    headless: 'new',
    args: ['--no-sandbox', '--disable-setuid-sandbox', '--window-size=1920,1080']
  });

  const page = await browser.newPage();
  await page.setViewport({ width: 1920, height: 1080, deviceScaleFactor: 1 });
  await page.goto('file:///' + HTML_PATH.replace(/\\/g, '/'), { waitUntil: 'load' });
  await page.evaluate(() => Promise.race([
    document.fonts ? document.fonts.ready : Promise.resolve(),
    new Promise(r => setTimeout(r, 3000))
  ]));

  if (isPreview) {
    const marks = [
      { name: '01_form_typing.png', t: 5.5 },
      { name: '02_form_submitted.png', t: 9.6 },
      { name: '03_portal_api_live.png', t: 23.0 },
      { name: '04_sms_qualifying.png', t: 36.5 },
      { name: '05_sms_booked.png', t: 42.2 },
      { name: '06_attribution_close.png', t: 54.5 }
    ];
    for (const m of marks) {
      await page.evaluate((t) => window.setTimeline(t, null), m.t);
      await page.screenshot({ path: path.join(PREVIEW_DIR, m.name), type: 'png' });
      console.log('Saved preview:', m.name);
    }
    await browser.close();
    return;
  }

  const FPS = 30;
  const totalFrames = Math.ceil(timings.totalDuration * FPS);
  console.log(`Rendering ${totalFrames} frames (${timings.totalDuration}s @ ${FPS}fps) -> ${OUT_MP4}`);

  const ff = spawn('ffmpeg', [
    '-y',
    '-f', 'image2pipe',
    '-vcodec', 'png',
    '-r', String(FPS),
    '-i', '-',
    '-i', timings.mixedAudioPath,
    '-c:v', 'libx264',
    '-pix_fmt', 'yuv420p',
    '-preset', 'medium',
    '-crf', '19',
    '-c:a', 'aac',
    '-b:a', '192k',
    '-shortest',
    '-movflags', '+faststart',
    OUT_MP4
  ], { stdio: ['pipe', 'inherit', 'inherit'] });

  const ffDone = new Promise((resolve, reject) => {
    ff.on('close', code => code === 0 ? resolve() : reject(new Error(`ffmpeg exited ${code}`)));
    ff.on('error', reject);
  });

  for (let frame = 0; frame < totalFrames; frame++) {
    const t = frame / FPS;
    await page.evaluate((time, cfg) => window.setTimeline(time, cfg), t, timings);
    const buf = await page.screenshot({ type: 'png' });
    if (!ff.stdin.write(buf)) {
      await new Promise(r => ff.stdin.once('drain', r));
    }
    if (frame % 150 === 0 || frame === totalFrames - 1) {
      console.log(`Progress: ${frame + 1}/${totalFrames} (${Math.round(((frame + 1) / totalFrames) * 100)}%)`);
    }
  }

  ff.stdin.end();
  await ffDone;
  await browser.close();
  console.log('DONE:', OUT_MP4);
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
