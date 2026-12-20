// Imagens para o site a partir das tratadas por scripts/fotos.py e scripts/logos-equipas.py. Tudo local.
//   node scripts/media.mjs            tudo
//   node scripts/media.mjs --logos    só os logótipos e a silhueta
// - logótipos: privado/logos/<slug>.png -> public/logos/<slug>-<64|160|320>.webp (vão para o git) e sem-foto.svg
// - fotos: privado/fotos/mestres/<equipa>/<ref>.png -> privado/media/<id>-<96|192|384>.<avif|webp>
//   (fora do git; o id sai do conteúdo, sem nomes) e privado/fotos-jogadores.sql, para rever.
// Nada é enviado: o envio para o R2 e a D1 de produção faz-se à parte, com autorização.
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import sharp from 'sharp';

sharp.concurrency(2);
sharp.cache(false);

mkdirSync('public/logos', { recursive: true });
for (const f of readdirSync('privado/logos').filter((x) => x.endsWith('.png')))
  for (const t of [64, 160, 320])
    await sharp(`privado/logos/${f}`).resize(t, t, { kernel: 'lanczos3' }).webp({ quality: 86, alphaQuality: 95, effort: 6 }).toFile(`public/logos/${f.slice(0, -4)}-${t}.webp`);
copyFileSync('privado/fotos/sem-foto.svg', 'public/sem-foto.svg');

if (process.argv.includes('--logos')) process.exit(0);

const M = 'privado/fotos/mestres';
rmSync('privado/media', { recursive: true, force: true });
mkdirSync('privado/media', { recursive: true });
const sql = [
  '-- Gerado por scripts/media.mjs. Liga cada jogador à sua foto (só o identificador). Rever antes de aplicar.',
  '-- Quem não está na lista fica sem foto (silhueta). Pode correr-se outra vez quando chegarem mais fotos.',
  'UPDATE jogadores SET foto = NULL WHERE teste = 0 AND foto IS NOT NULL;',
];
let n = 0;
let bytes = 0;
for (const equipa of existsSync(M) ? readdirSync(M).sort() : [])
  for (const f of readdirSync(`${M}/${equipa}`).sort()) {
    const ref = f.slice(0, -4);
    if (!/^[ABC]\d-\d\d$/.test(ref)) throw new Error(`Nome inesperado: ${f}`);
    const original = readFileSync(`${M}/${equipa}/${f}`);
    const id = createHash('sha256').update(original).digest('hex').slice(0, 32);
    for (const t of [96, 192, 384]) {
      const im = sharp(original).resize(t, t, { kernel: 'lanczos3' });
      for (const b of [
        { x: 'avif', d: await im.clone().avif({ quality: 58, effort: 5 }).toBuffer() },
        { x: 'webp', d: await im.clone().webp({ quality: 80, effort: 5 }).toBuffer() },
      ]) {
        const m = await sharp(b.d).metadata();
        if (m.exif || m.xmp || m.iptc) throw new Error(`${ref}: ficaram metadados`);
        writeFileSync(`privado/media/${id}-${t}.${b.x}`, b.d);
        bytes += b.d.length;
      }
    }
    sql.push(`UPDATE jogadores SET foto = '${id}' WHERE ref = '${ref}' AND teste = 0 AND autoriza_imagem = 1;`);
    n++;
  }
writeFileSync('privado/fotos-jogadores.sql', `${sql.join('\n')}\n`);
console.log(`${n} fotos, ${n * 6} ficheiros, ${(bytes / 1e6).toFixed(1)} MB`);
