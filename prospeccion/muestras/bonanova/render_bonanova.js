const fs = require('fs');
const path = require('path');
const puppeteer = require('puppeteer-core');

const BASE_DIR = path.resolve(__dirname);
const ASSETS_DIR = path.join(BASE_DIR, 'assets');
const OUT_DIR = path.join(BASE_DIR, 'entregables');
const CHROME_PATH = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';

if (fs.existsSync(OUT_DIR)) {
  fs.rmSync(OUT_DIR, { recursive: true, force: true });
}
const DIR_CAROUSEL = path.join(OUT_DIR, '01_carrusel_botox_natural');
const DIR_POST1 = path.join(OUT_DIR, '02_post_resena_google');
const DIR_POST2 = path.join(OUT_DIR, '03_post_cosmetologia_facial');
[DIR_CAROUSEL, DIR_POST1, DIR_POST2].forEach((d) => fs.mkdirSync(d, { recursive: true }));

function dataUri(filename) {
  const full = path.join(ASSETS_DIR, filename);
  const ext = path.extname(filename).slice(1).toLowerCase();
  const mime = ext === 'jpg' ? 'image/jpeg' : (ext === 'webp' ? 'image/webp' : 'image/png');
  return `data:${mime};base64,${fs.readFileSync(full).toString('base64')}`;
}

const IMG = {
  logo: dataUri('logo_bonanova_white.png'),
  botox: dataUri('real_hero1.jpg'),
  serum: dataUri('wellness_serum.jpg'),
  spa: dataUri('spa_eucalyptus.jpg')
};

const BASE_CSS = `
  @import url('https://fonts.googleapis.com/css2?family=Cormorant+Garamond:ital,wght@0,400;0,500;0,600;1,400;1,500&family=Plus+Jakarta+Sans:wght@400;500;600&display=swap');
  * { box-sizing: border-box; margin: 0; padding: 0; }
  html, body {
    width: 1080px;
    height: 1350px;
    overflow: hidden;
    font-family: 'Plus Jakarta Sans', -apple-system, sans-serif;
    -webkit-font-smoothing: antialiased;
  }
  .canvas {
    position: relative;
    width: 1080px;
    height: 1350px;
    overflow: hidden;
  }
  .serif { font-family: 'Cormorant Garamond', Georgia, serif; }
  .logo-white { height: 54px; width: auto; display: block; object-fit: contain; }
  .logo-dark {
    height: 50px;
    width: auto;
    display: block;
    object-fit: contain;
    filter: brightness(0) saturate(100%) invert(11%) sepia(13%) saturate(750%) hue-rotate(340deg) brightness(95%) contrast(92%);
  }
`;

const SLIDES = [
  // SLIDE 1 - PORTADA A SANGRE
  {
    outPath: path.join(DIR_CAROUSEL, '01_portada.png'),
    html: `
      <div class="canvas" style="background:#181411; color:#FAF7F2;">
        <img src="${IMG.botox}" style="position:absolute; inset:0; width:100%; height:100%; object-fit:cover; object-position:center 26%; filter:contrast(1.03) saturate(0.92);" />
        <div style="position:absolute; inset:0; background:linear-gradient(180deg, rgba(18,14,11,0.48) 0%, rgba(18,14,11,0.0) 25%, rgba(18,14,11,0.12) 50%, rgba(18,14,11,0.90) 84%, rgba(16,12,9,0.97) 100%);"></div>

        <div style="position:absolute; top:56px; right:64px;">
          <img src="${IMG.logo}" class="logo-white" style="height:56px;" />
        </div>

        <div style="position:absolute; left:64px; right:64px; bottom:84px;">
          <h1 class="serif" style="font-size:128px; line-height:0.92; font-weight:500; letter-spacing:-0.015em; color:#FAF7F2;">
            Botox sin perder<br/><em style="font-style:italic; color:#E8CFA9;">tu expresión.</em>
          </h1>
          <div style="margin-top:32px; display:flex; align-items:flex-end; justify-content:space-between; gap:32px;">
            <p style="font-size:35px; line-height:1.36; font-weight:400; color:rgba(250,247,242,0.92); max-width:820px;">
              3 cosas que casi nadie explica antes de tu primera aplicación.
            </p>
            <span style="font-size:48px; font-weight:400; color:#E8CFA9; line-height:1;">→</span>
          </div>
        </div>
      </div>
    `
  },

  // SLIDE 2 - ASIMÉTRICO (Fondo hueso, texto grande y protagonista)
  {
    outPath: path.join(DIR_CAROUSEL, '02_dosis.png'),
    html: `
      <div class="canvas" style="background:#F6F2EC; color:#1D1815;">
        <div class="serif" style="position:absolute; left:-30px; top:90px; font-size:620px; line-height:0.8; font-weight:400; color:#EAE1D5; user-select:none; pointer-events:none;">
          1
        </div>

        <div style="position:absolute; top:70px; left:74px; font-size:23px; letter-spacing:0.20em; text-transform:uppercase; color:#7E6854; font-weight:600;">
          01 / 03
        </div>

        <div style="position:absolute; left:170px; right:74px; top:340px;">
          <h2 class="serif" style="font-size:108px; line-height:0.96; font-weight:500; letter-spacing:-0.015em; color:#1D1815;">
            El efecto "rígido" no es el producto.<br/><em style="font-style:italic; color:#8E6B43;">Es la dosis.</em>
          </h2>

          <div style="width:92px; height:3px; background:#B38D60; margin:48px 0 42px;"></div>

          <p style="font-size:37px; line-height:1.45; font-weight:400; color:#3F362F;">
            Cuando se aplica con criterio médico y según la fuerza de tus músculos, el gesto sigue siendo tuyo. Solo descansa la expresión.
          </p>
        </div>

        <div style="position:absolute; bottom:62px; left:74px; right:74px; display:flex; justify-content:space-between; align-items:center; font-size:22px; letter-spacing:0.14em; text-transform:uppercase; color:#7E6854; font-weight:500;">
          <span>Bonanova · Medellín</span>
          <span style="font-size:32px;">→</span>
        </div>
      </div>
    `
  },

  // SLIDE 3 - SPLIT VERTICAL ASIMÉTRICO (Foto izq 42% + columna espresso der 58% para texto más grande)
  {
    outPath: path.join(DIR_CAROUSEL, '03_tiempos.png'),
    html: `
      <div class="canvas" style="background:#1C1815; color:#FAF7F2; display:flex;">
        <div style="width:42%; height:100%; position:relative; overflow:hidden;">
          <img src="${IMG.botox}" style="width:100%; height:100%; object-fit:cover; object-position:52% 40%; filter:contrast(1.04) saturate(0.90);" />
        </div>

        <div style="width:58%; height:100%; padding:76px 60px 68px 58px; display:flex; flex-direction:column; justify-content:space-between;">
          <div style="font-size:23px; letter-spacing:0.20em; text-transform:uppercase; color:#E8CFA9; font-weight:600;">
            02 / 03
          </div>

          <div>
            <h2 class="serif" style="font-size:100px; line-height:0.94; font-weight:500; color:#FAF7F2;">
              No se ve el<br/><em style="font-style:italic; color:#E8CFA9;">mismo día.</em>
            </h2>

            <p style="margin-top:42px; font-size:35px; line-height:1.45; font-weight:400; color:rgba(250,247,242,0.90);">
              Empieza a notarse entre el día 4 y el 7, y el resultado real se evalúa a los 15 días.
            </p>

            <p style="margin-top:30px; font-size:33px; line-height:1.4; font-weight:500; color:#E8CFA9;">
              Por eso siempre hacemos control.
            </p>
          </div>

          <div style="display:flex; justify-content:space-between; align-items:center; font-size:21px; letter-spacing:0.14em; text-transform:uppercase; color:rgba(250,247,242,0.58);">
            <span>Medicina estética</span>
            <span style="color:#E8CFA9; font-size:32px;">→</span>
          </div>
        </div>
      </div>
    `
  },

  // SLIDE 4 - EDITORIAL TIPOGRÁFICO MINIMALISTA
  {
    outPath: path.join(DIR_CAROUSEL, '04_preventivo.png'),
    html: `
      <div class="canvas" style="background:#EAE0D3; color:#1D1815; padding:78px 78px 66px; display:flex; flex-direction:column; justify-content:space-between;">
        <div style="display:flex; justify-content:space-between; align-items:center;">
          <span style="font-size:23px; letter-spacing:0.20em; text-transform:uppercase; color:#6E5A47; font-weight:600;">03 / 03</span>
          <span style="font-size:21px; letter-spacing:0.16em; text-transform:uppercase; color:#7E6854; font-weight:500;">PREVENCIÓN</span>
        </div>

        <div>
          <h2 class="serif" style="font-size:110px; line-height:0.95; font-weight:500; letter-spacing:-0.015em; color:#1D1815;">
            Funciona mejor antes de que la arruga <em style="font-style:italic; color:#8A633C;">se marque en reposo.</em>
          </h2>

          <div style="width:100%; height:2px; background:rgba(29,24,21,0.18); margin:54px 0 44px;"></div>

          <p style="font-size:38px; line-height:1.45; font-weight:400; color:#3F362F;">
            Relajar a tiempo evita que una línea de expresión normal se convierta en un pliegue profundo difícil de suavizar después.
          </p>
        </div>

        <div style="display:flex; justify-content:space-between; align-items:center; font-size:22px; letter-spacing:0.14em; text-transform:uppercase; color:#6E5A47; font-weight:500;">
          <span>Bonanova · Medellín</span>
          <span style="font-size:32px;">→</span>
        </div>
      </div>
    `
  },

  // SLIDE 5 - CIERRE LIMPIO ALINEADO A LA IZQUIERDA
  {
    outPath: path.join(DIR_CAROUSEL, '05_cierre.png'),
    html: `
      <div class="canvas" style="background:#212B25; color:#FAF7F2; padding:84px 78px 72px; display:flex; flex-direction:column; justify-content:space-between;">
        <div style="font-size:23px; letter-spacing:0.20em; text-transform:uppercase; color:#E8CFA9; font-weight:600;">
          VALORACIÓN MÉDICA · MEDELLÍN
        </div>

        <div>
          <h2 class="serif" style="font-size:118px; line-height:0.94; font-weight:500; color:#FAF7F2;">
            ¿Tienes dudas sobre tu primera <em style="font-style:italic; color:#E8CFA9;">aplicación</em>?
          </h2>

          <p style="margin-top:42px; font-size:37px; line-height:1.42; font-weight:400; color:rgba(250,247,242,0.90); max-width:860px;">
            Escríbenos por WhatsApp y te orientamos con valoración personalizada según tu rostro y tus objetivos.
          </p>

          <p style="margin-top:38px; font-size:25px; letter-spacing:0.12em; text-transform:uppercase; color:#E8CFA9; font-weight:600;">
            Link en la bio · +650 reseñas en Google
          </p>
        </div>

        <div style="display:flex; justify-content:space-between; align-items:flex-end; padding-top:34px; border-top:1px solid rgba(250,247,242,0.20);">
          <img src="${IMG.logo}" class="logo-white" style="height:60px;" />
          <span style="font-size:23px; letter-spacing:0.06em; color:rgba(250,247,242,0.82);">@bonanovamedicinaybienestar</span>
        </div>
      </div>
    `
  },

  // POST 1 - RESEÑA REAL DE GOOGLE SOBRE FOTO ORGÁNICA A SANGRE
  {
    outPath: path.join(DIR_POST1, 'post_resena_bonanova.png'),
    html: `
      <div class="canvas" style="background:#EAE2D8; color:#1D1815;">
        <img src="${IMG.spa}" style="position:absolute; inset:0; width:100%; height:100%; object-fit:cover; object-position:center 72%;" />
        <div style="position:absolute; inset:0; background:linear-gradient(180deg, rgba(244,239,232,0.95) 0%, rgba(244,239,232,0.84) 44%, rgba(244,239,232,0.0) 64%, rgba(24,20,17,0.68) 100%);"></div>

        <div style="position:absolute; top:72px; left:68px; right:68px;">
          <div style="font-size:23px; letter-spacing:0.18em; text-transform:uppercase; color:#7E5B36; font-weight:600; margin-bottom:26px;">
            ★★★★★ &nbsp; GOOGLE · 652 RESEÑAS
          </div>

          <h1 class="serif" style="font-size:78px; line-height:1.04; font-weight:500; font-style:italic; color:#1B1613;">
            "Reservé un masaje de eucalipto y un hydrafacial. El espacio es tranquilo, impecable, y se nota que de verdad se preocupan por ti."
          </h1>

          <p style="margin-top:30px; font-size:27px; font-weight:600; color:#4A3F36;">
            Vanessa C., paciente en Bonanova (Medellín)
          </p>
        </div>

        <div style="position:absolute; left:68px; right:68px; bottom:54px; display:flex; align-items:flex-end; justify-content:space-between;">
          <img src="${IMG.logo}" class="logo-white" style="height:56px;" />
          <span style="font-size:23px; letter-spacing:0.06em; color:rgba(255,255,255,0.92);">@bonanovamedicinaybienestar</span>
        </div>
      </div>
    `
  },

  // POST 2 - COSMETOLOGÍA FACIAL A SANGRE TOTAL (Composición editorial equilibrada sobre la foto del sérum)
  {
    outPath: path.join(DIR_POST2, 'post_facial_bonanova.png'),
    html: `
      <div class="canvas" style="background:#F3ECE2; color:#1D1815;">
        <img src="${IMG.serum}" style="position:absolute; inset:0; width:100%; height:100%; object-fit:cover; object-position:center 62%;" />
        <div style="position:absolute; inset:0; background:linear-gradient(180deg, rgba(245,239,231,0.88) 0%, rgba(245,239,231,0.52) 26%, rgba(245,239,231,0.0) 44%, rgba(22,18,15,0.0) 64%, rgba(22,18,15,0.82) 100%);"></div>

        <div style="position:absolute; top:60px; left:68px; right:68px; display:flex; justify-content:space-between; align-items:center;">
          <span style="font-size:21px; letter-spacing:0.20em; text-transform:uppercase; color:#7E5C38; font-weight:600;">COSMETOLOGÍA FACIAL · MEDELLÍN</span>
          <img src="${IMG.logo}" class="logo-dark" style="height:46px;" />
        </div>

        <div style="position:absolute; top:146px; left:68px; right:68px;">
          <h1 class="serif" style="font-size:112px; line-height:0.92; font-weight:500; letter-spacing:-0.015em; color:#1D1815;">
            Tu piel no necesita<br/><em style="font-style:italic; color:#8A6239;">diez pasos.</em>
          </h1>
        </div>

        <div style="position:absolute; left:68px; right:68px; bottom:54px; color:#FAF7F2;">
          <p style="font-size:32px; line-height:1.38; font-weight:400; color:rgba(250,247,242,0.95); max-width:860px;">
            Limpieza profunda, hidratación real y activos elegidos según tu tipo de piel.
          </p>
          <div style="margin-top:26px; padding-top:22px; border-top:1px solid rgba(250,247,242,0.24); display:flex; justify-content:space-between; align-items:center; font-size:21px; letter-spacing:0.12em; text-transform:uppercase; color:rgba(250,247,242,0.84);">
            <span>Faciales personalizados</span>
            <span style="text-transform:none; letter-spacing:0.04em;">@bonanovamedicinaybienestar</span>
          </div>
        </div>
      </div>
    `
  }
];

fs.writeFileSync(
  path.join(DIR_CAROUSEL, 'caption.txt'),
  'El miedo más común en consulta antes del primer Botox siempre es el mismo: perder tu expresión natural.\n\nLa realidad es que el resultado natural depende de la dosis, de evaluar cómo se mueve tu rostro y de hacer el control a los 15 días.\n\nSi tienes dudas sobre cómo funciona o si es el momento indicado para ti, escríbenos por WhatsApp y te orientamos en Medellín.\n',
  'utf8'
);
fs.writeFileSync(
  path.join(DIR_POST1, 'caption.txt'),
  'Nada habla mejor de una experiencia que quienes ya pasaron por camilla.\n\nGracias a las 652 personas que dejaron su reseña en Google sobre su visita a Bonanova en Medellín.\n\nSi quieres agendar masaje, facial o medicina estética, el link directo a WhatsApp está en nuestra bio.\n',
  'utf8'
);
fs.writeFileSync(
  path.join(DIR_POST2, 'caption.txt'),
  'Muchas veces el problema no es falta de productos, sino usar demasiados sin saber qué necesita realmente tu piel.\n\nEn Bonanova empezamos con una limpieza profunda e hidratación personalizada, eligiendo solo los activos que tu piel agradece hoy.\n\nEscríbenos por WhatsApp y agenda tu valoración facial en Medellín.\n',
  'utf8'
);

(async () => {
  const browser = await puppeteer.launch({
    executablePath: CHROME_PATH,
    headless: 'new',
    args: ['--no-sandbox', '--disable-setuid-sandbox']
  });

  try {
    const page = await browser.newPage();
    await page.setViewport({ width: 1080, height: 1350, deviceScaleFactor: 2 });

    for (const s of SLIDES) {
      const fullHtml = `<!DOCTYPE html><html lang="es"><head><meta charset="UTF-8"><style>${BASE_CSS}</style></head><body>${s.html}</body></html>`;
      await page.setContent(fullHtml, { waitUntil: 'load', timeout: 15000 });
      await page.evaluate(() => Promise.race([document.fonts.ready, new Promise(r => setTimeout(r, 4000))]));
      await page.screenshot({ path: s.outPath, type: 'png' });
      console.log('Rendered:', s.outPath);
    }
  } finally {
    await browser.close();
  }
})();
