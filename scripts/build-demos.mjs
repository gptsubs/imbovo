// Собирает демо-сайты под другими брендами из общего public/.
// Каждый бренд: brands/<slug>/brand.json (имя, шрифты, цвета), icon.svg, theme.css (стиль поверх styles.css).
//   node scripts/build-demos.mjs        → dist/<slug>/ для каждого бренда
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const SRC = path.join(ROOT, 'public');
const OUT = path.join(ROOT, 'dist');
const BASE_RGB = '123,60,255'; // аметист Gemgrad в rgba() стилей
const BASE_HEX = ['#9b6bff', '#7b3cff'];

const brands = fs.readdirSync(path.join(ROOT, 'brands')).filter(d => fs.existsSync(path.join(ROOT, 'brands', d, 'brand.json')));
fs.rmSync(OUT, { recursive: true, force: true });

for (const slug of brands) {
  const dir = path.join(ROOT, 'brands', slug);
  const b = JSON.parse(fs.readFileSync(path.join(dir, 'brand.json'), 'utf8'));
  const out = path.join(OUT, slug);
  fs.cpSync(SRC, out, { recursive: true });
  fs.copyFileSync(path.join(dir, 'icon.svg'), path.join(out, 'assets', 'icon.svg'));

  const rebrand = s => s
    .replace(/(?<!X-)Gemgrad/g, b.name)
    .replace(/gemgrad(?=[-:<])/g, slug)
    .replaceAll(BASE_RGB, b.accentRgb)
    .replaceAll(BASE_HEX[0], b.accentHi)
    .replaceAll(BASE_HEX[1], b.accent)
    .replace('<link rel="stylesheet" href="styles.css', `<link rel="stylesheet" href="${b.fonts}">\n$&`)
    .replace(/<meta name="theme-color" content="[^"]+">/, `<meta name="theme-color" content="${b.themeColor}">`);

  for (const f of ['index.html', 'legal.html', 'app.js', 'api.js', 'theme.js', 'styles.css']) {
    const p = path.join(out, f);
    fs.writeFileSync(p, rebrand(fs.readFileSync(p, 'utf8')));
  }
  let html = fs.readFileSync(path.join(out, 'index.html'), 'utf8');
  for (const [from, to] of Object.entries(b.copy || {})) html = html.replaceAll(from, to);
  fs.writeFileSync(path.join(out, 'index.html'), html);

  const theme = fs.readFileSync(path.join(dir, 'theme.css'), 'utf8');
  fs.appendFileSync(path.join(out, 'styles.css'), `\n/* ───────── Тема ${b.name} ───────── */\n` + theme);
  console.log(`${b.name} → dist/${slug}/`);
}
