const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const BASE_DIR = __dirname;
const AUDIO_DIR = path.join(BASE_DIR, 'audio');
const BUILD_DIR = path.join(BASE_DIR, 'build');
fs.mkdirSync(AUDIO_DIR, { recursive: true });
fs.mkdirSync(BUILD_DIR, { recursive: true });

const AUDIO_EXTS = new Set(['.mp3', '.m4a', '.wav', '.ogg', '.webm', '.aac', '.flac']);

// Spoken script lines per scene for clean captions
const SCENE_LINES = [
  [
    "Hey Chris, quick walkthrough of how this works. Here's a sample local SEO client site, Apex Roofing.",
    "When a homeowner submits a quote request here..."
  ],
  [
    "...it hits our custom API right away, lands inside your white-label Semantic Mastery portal,",
    "logs to the database, and triggers an AI qualifier configured for that client's services."
  ],
  [
    "About ten seconds later, the homeowner gets a text under Apex Roofing's name.",
    "They reply with what they need, the system qualifies the job,",
    "and sends open calendar slots so they book straight onto the client's calendar."
  ],
  [
    "Back in the portal, the lead flips to booked with the exact SEO source attached,",
    "so your team can prove the ROI without touching a spreadsheet.",
    "That's the flow, all custom code on your stack. Let me know what you think."
  ]
];

function ffprobeDuration(filePath) {
  const out = execFileSync('ffprobe', [
    '-v', 'error',
    '-show_entries', 'format=duration',
    '-of', 'default=noprint_wrappers=1:nokey=1',
    filePath
  ], { encoding: 'utf8' }).trim();
  return parseFloat(out);
}

function polishClip(inPath, outPath) {
  // Clean room rumble, mild noise reduction, gentle vocal compression, broadcast loudness
  execFileSync('ffmpeg', [
    '-y', '-i', inPath,
    '-af', 'highpass=f=80,afftdn=nf=-25,acompressor=threshold=-18dB:ratio=3:attack=5:release=60,loudnorm=I=-16:TP=-1.5:LRA=11',
    '-ar', '48000', '-ac', '2', '-c:a', 'pcm_s16le',
    outPath
  ], { stdio: 'pipe' });
}

function generateSfx() {
  const sfx = {
    click: path.join(BUILD_DIR, 'sfx_click.wav'),
    sms: path.join(BUILD_DIR, 'sfx_sms.wav'),
    booked: path.join(BUILD_DIR, 'sfx_booked.wav')
  };
  // Soft UI click (short 35ms percussive pop)
  execFileSync('ffmpeg', [
    '-y', '-f', 'lavfi', '-i', 'sine=frequency=900:duration=0.035',
    '-af', 'afade=t=out:st=0.005:d=0.03,volume=0.14',
    '-ar', '48000', '-ac', '2', sfx.click
  ], { stdio: 'pipe' });
  // Subtle SMS two-tone soft chime
  execFileSync('ffmpeg', [
    '-y', '-f', 'lavfi', '-i', 'sine=frequency=784:duration=0.09',
    '-f', 'lavfi', '-i', 'sine=frequency=1046:duration=0.14',
    '-filter_complex', '[0:a]afade=t=out:st=0.03:d=0.06[a0];[1:a]afade=t=out:st=0.04:d=0.10[a1];[a0][a1]concat=n=2:v=0:a=1,volume=0.10[out]',
    '-map', '[out]', '-ar', '48000', '-ac', '2', sfx.sms
  ], { stdio: 'pipe' });
  // Warm confirmation chord for booking
  execFileSync('ffmpeg', [
    '-y', '-f', 'lavfi', '-i', 'sine=frequency=523.25:duration=0.22',
    '-f', 'lavfi', '-i', 'sine=frequency=659.25:duration=0.22',
    '-f', 'lavfi', '-i', 'sine=frequency=783.99:duration=0.26',
    '-filter_complex', '[0:a][1:a][2:a]amix=inputs=3:normalize=0,afade=t=in:st=0:d=0.02,afade=t=out:st=0.08:d=0.18,volume=0.09[out]',
    '-map', '[out]', '-ar', '48000', '-ac', '2', sfx.booked
  ], { stdio: 'pipe' });
  return sfx;
}

function buildCaptions(scenes) {
  const captions = [];
  scenes.forEach((sc, idx) => {
    const lines = SCENE_LINES[idx] || [];
    const totalWords = lines.reduce((sum, l) => sum + l.split(/\s+/).length, 0);
    const usableDur = Math.max(0.5, (sc.end - sc.start) - 0.3);
    let cursor = sc.start + 0.15;
    lines.forEach((line) => {
      const words = line.split(/\s+/).length;
      const dur = usableDur * (words / totalWords);
      captions.push({
        start: Number(cursor.toFixed(2)),
        end: Number((cursor + dur).toFixed(2)),
        text: line
      });
      cursor += dur;
    });
  });
  return captions;
}

function detectPauses(wavPath) {
  // Detect silences >= 0.45s below -32dB to split a single recording into 4 scenes
  let stderr = '';
  try {
    execFileSync('ffmpeg', [
      '-i', wavPath,
      '-af', 'silencedetect=noise=-32dB:d=0.45',
      '-f', 'null', '-'
    ], { encoding: 'utf8', stdio: ['ignore', 'ignore', 'pipe'] });
  } catch (e) {
    stderr = e.stderr || '';
  }
  const pauses = [];
  const regex = /silence_start:\s*([\d.]+)[\s\S]*?silence_end:\s*([\d.]+)\s*\|\s*silence_duration:\s*([\d.]+)/g;
  let m;
  while ((m = regex.exec(stderr)) !== null) {
    const start = parseFloat(m[1]);
    const end = parseFloat(m[2]);
    const dur = parseFloat(m[3]);
    pauses.push({ mid: (start + end) / 2, dur });
  }
  return pauses;
}

function main() {
  const files = fs.readdirSync(AUDIO_DIR)
    .filter(f => AUDIO_EXTS.has(path.extname(f).toLowerCase()))
    .sort();

  if (files.length === 0) {
    console.error(`No audio files found in ${AUDIO_DIR}`);
    console.error('Drop either 1 single recording OR 4 numbered clips (01..04) into audio/ and rerun.');
    process.exit(1);
  }

  const voiceClean = path.join(BUILD_DIR, 'voice_clean.wav');
  let scenes = [];
  let totalDuration = 0;

  if (files.length >= 4) {
    // 4 separate clips -> polish each, add 0.35s breath gap between scenes, concat
    const clips = files.slice(0, 4);
    const cleaned = [];
    const gapFile = path.join(BUILD_DIR, 'gap.wav');
    execFileSync('ffmpeg', [
      '-y', '-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo',
      '-t', '0.35', '-c:a', 'pcm_s16le', gapFile
    ], { stdio: 'pipe' });

    let cursor = 0;
    const concatList = [];
    clips.forEach((f, i) => {
      const out = path.join(BUILD_DIR, `clip_${i + 1}.wav`);
      polishClip(path.join(AUDIO_DIR, f), out);
      const dur = ffprobeDuration(out);
      const start = cursor;
      const end = start + dur + (i < 3 ? 0.35 : 0.9);
      scenes.push({ id: i + 1, start: Number(start.toFixed(2)), end: Number(end.toFixed(2)) });
      cleaned.push(out);
      concatList.push(`file '${out.replace(/\\/g, '/')}'`);
      if (i < 3) concatList.push(`file '${gapFile.replace(/\\/g, '/')}'`);
      cursor = end;
    });

    // Add 0.9s tail pad
    const tailFile = path.join(BUILD_DIR, 'tail.wav');
    execFileSync('ffmpeg', [
      '-y', '-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo',
      '-t', '0.9', '-c:a', 'pcm_s16le', tailFile
    ], { stdio: 'pipe' });
    concatList.push(`file '${tailFile.replace(/\\/g, '/')}'`);

    const listPath = path.join(BUILD_DIR, 'concat.txt');
    fs.writeFileSync(listPath, concatList.join('\n'));
    execFileSync('ffmpeg', [
      '-y', '-f', 'concat', '-safe', '0', '-i', listPath,
      '-c:a', 'pcm_s16le', voiceClean
    ], { stdio: 'pipe' });
    totalDuration = ffprobeDuration(voiceClean);
    scenes[3].end = Number(totalDuration.toFixed(2));
  } else {
    // Single recording -> polish + tail pad + detect 3 scene split points
    const rawIn = path.join(AUDIO_DIR, files[0]);
    const polishedTmp = path.join(BUILD_DIR, 'voice_tmp.wav');
    polishClip(rawIn, polishedTmp);
    execFileSync('ffmpeg', [
      '-y', '-i', polishedTmp,
      '-af', 'apad=pad_dur=0.8',
      '-c:a', 'pcm_s16le', voiceClean
    ], { stdio: 'pipe' });
    totalDuration = ffprobeDuration(voiceClean);

    // Target proportions by word count: 19%, 27%, 30%, 24%
    const targets = [0.19, 0.46, 0.76].map(r => r * totalDuration);
    const pauses = detectPauses(voiceClean).filter(p => p.mid > 3 && p.mid < totalDuration - 3);

    const splits = targets.map(target => {
      // Snap to nearest real pause within +/- 3.5s
      let best = null;
      for (const p of pauses) {
        const dist = Math.abs(p.mid - target);
        if (dist <= 3.5 && (!best || dist < best.dist)) {
          best = { mid: p.mid, dist };
        }
      }
      return Number((best ? best.mid : target).toFixed(2));
    });

    scenes = [
      { id: 1, start: 0, end: splits[0] },
      { id: 2, start: splits[0], end: splits[1] },
      { id: 3, start: splits[1], end: splits[2] },
      { id: 4, start: splits[2], end: Number(totalDuration.toFixed(2)) }
    ];
  }

  // Mix subtle UI SFX at exact visual moments
  const sfx = generateSfx();
  const s1 = scenes[0], s3 = scenes[2];
  const tClickMs = Math.round((s1.start + (s1.end - s1.start) * 0.84) * 1000);
  const tSms1Ms = Math.round((s3.start + (s3.end - s3.start) * 0.08) * 1000);
  const tSms3Ms = Math.round((s3.start + (s3.end - s3.start) * 0.48) * 1000);
  const tBookMs = Math.round((s3.start + (s3.end - s3.start) * 0.80) * 1000);

  const mixedOut = path.join(BUILD_DIR, 'mixed_audio.wav');
  execFileSync('ffmpeg', [
    '-y',
    '-i', voiceClean,
    '-i', sfx.click,
    '-i', sfx.sms,
    '-i', sfx.sms,
    '-i', sfx.booked,
    '-filter_complex', [
      `[1:a]adelay=${tClickMs}|${tClickMs}[c1]`,
      `[2:a]adelay=${tSms1Ms}|${tSms1Ms}[s1]`,
      `[3:a]adelay=${tSms3Ms}|${tSms3Ms}[s2]`,
      `[4:a]adelay=${tBookMs}|${tBookMs}[b1]`,
      `[0:a][c1][s1][s2][b1]amix=inputs=5:duration=first:normalize=0,alimiter=limit=0.95[out]`
    ].join(';'),
    '-map', '[out]',
    '-ar', '48000', '-ac', '2', '-c:a', 'pcm_s16le',
    mixedOut
  ], { stdio: 'pipe' });

  const timings = {
    totalDuration: Number(totalDuration.toFixed(2)),
    scenes,
    captions: buildCaptions(scenes),
    mixedAudioPath: mixedOut
  };

  fs.writeFileSync(path.join(BUILD_DIR, 'timings.json'), JSON.stringify(timings, null, 2));
  console.log('Audio processed & synced:', JSON.stringify({ totalDuration: timings.totalDuration, scenes }, null, 2));
}

main();
