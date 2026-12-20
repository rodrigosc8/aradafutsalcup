#!/usr/bin/env python3
"""Logótipos das equipas e folhas de prova (logótipos e silhueta "sem foto"). Tudo neste computador.

Lê privado/pasta-equipas/*/Logos (nunca altera) e escreve em privado/logos/:
  <slug>.png               quadrado, até 640 px, sem metadados
  prova.jpg                os 13 sobre fundo claro e sobre o bordô, também a 64 e 32 px
  relatorio.json
Fundo liso: passa a transparente (só o que está ligado às bordas). Senão (ou se
estiver em COM_FUNDO): quadrado com cantos arredondados e o fundo original.
O desenho, as cores e as proporções não mudam.

Uso: systemd-run --user --scope -p MemoryMax=4G -p MemorySwapMax=0 \
       ~/.cache/aradafutsalcup/venv/bin/python -B scripts/logos-equipas.py
"""
import io
import json
import re
from pathlib import Path

import numpy as np
import pymupdf
from PIL import Image, ImageDraw
from scipy import ndimage

from fotos import ORIGEM, RAIZ, SLUGS, letra, limpar, normal
from logos import cor_para_alfa

SAIDA = RAIZ / 'privado' / 'logos'
CLARO, BORDO = '#ffffff', '#7a1e2c'
MAX = 640
# Decisão de 19/12: estes ficam com o fundo original, em quadrado arredondado (leem-se melhor).
COM_FUNDO = {'legacy-fc', 'cansados-fc', 'desportivo-ressaca', 'fc-ortiz-haircuts', 'd-henrique'}
# Fundo original branco: um contorno fino na margem, para o quadrado se ver sobre branco (o desenho não muda).
COM_CONTORNO = {'d-henrique'}


def slug_de(f: Path) -> str:
    """Todas as palavras do nome do ficheiro têm de estar no slug, e só num."""
    ps = normal(f.stem).split()
    s = [x for x in SLUGS.values() if all(p in x.replace('-', '') for p in ps)]
    if len(s) != 1:
        raise SystemExit(f'{f.name}: corresponde a {s or "nenhuma equipa"}')
    return s[0]


def abrir(f: Path) -> Image.Image:
    if f.suffix.lower() != '.pdf':
        with Image.open(f) as im:
            return limpar(im)
    with pymupdf.open(f) as d:
        (x,) = {i[0] for p in d for i in p.get_images()}
        return limpar(Image.open(io.BytesIO(d.extract_image(x)['image'])))


def quadrado(px: np.ndarray, folga: float) -> Image.Image:
    im = Image.fromarray(px)
    lado = round(max(im.size) * (1 + 2 * folga))
    q = Image.new('RGBA', (lado, lado), (0, 0, 0, 0))
    q.paste(im, ((lado - im.width) // 2, (lado - im.height) // 2))
    # Reduz com o alfa pré-multiplicado, para não aparecer um contorno escuro.
    return q.convert('RGBa').resize((MAX, MAX), Image.LANCZOS).convert('RGBA') if lado > MAX else q


def arredondado(rgb: np.ndarray) -> Image.Image:
    h, w = rgb.shape[:2]
    lado = max(h, w)
    cor = np.median(np.concatenate([rgb[0], rgb[-1], rgb[:, 0], rgb[:, -1]]), axis=0).astype(np.uint8)
    q = np.full((lado, lado, 3), cor, np.uint8)
    q[(lado - h) // 2: (lado - h) // 2 + h, (lado - w) // 2: (lado - w) // 2 + w] = rgb
    im = Image.fromarray(q)
    if lado > MAX: im = im.resize((MAX, MAX), Image.LANCZOS)
    m = Image.new('L', (im.width * 4, im.width * 4), 0)
    ImageDraw.Draw(m).rounded_rectangle((0, 0, m.width - 1, m.height - 1), round(m.width * 0.14), fill=255)
    im.putalpha(m.resize(im.size, Image.LANCZOS))
    return im


def contorno(im: Image.Image) -> Image.Image:
    k, l = 4, round(im.width * 0.022)
    m = Image.new('L', (im.width * k,) * 2, 0)
    ImageDraw.Draw(m).rounded_rectangle((0, 0, m.width - 1, m.height - 1), round(m.width * 0.14), outline=255, width=l * k)
    out = im.copy()
    out.paste('#a8998c', (0, 0), m.resize(im.size, Image.LANCZOS))
    out.putalpha(im.getchannel('A'))
    return out


def confunde(im: Image.Image, fundo: str) -> float:
    """Parte do contorno exterior (0 a 1) com pouco contraste com o fundo (menos de 2,2:1)."""
    px = np.array(im)
    a = np.pad(px[..., 3] > 128, 1)
    fora = ndimage.binary_fill_holes(a)
    anel = (fora & ~ndimage.binary_erosion(fora, iterations=max(3, im.width // 100)))[1:-1, 1:-1] & (px[..., 3] > 200)
    def lum(v):
        c = v.reshape(-1, 3).astype(np.float64) / 255
        return np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4) @ (0.2126, 0.7152, 0.0722)
    v, f = lum(px[..., :3][anel]), lum(np.array(Image.new('RGB', (1, 1), fundo)))[0]
    return round(float(((np.maximum(v, f) + 0.05) / (np.minimum(v, f) + 0.05) < 2.2).mean()), 2)


def tratar(im: Image.Image):
    rgb = np.array(im)
    lados = {'cima': rgb[:3], 'baixo': rgb[-3:], 'esq': rgb[:, :3], 'dir': rgb[:, -3:]}
    borda = np.concatenate([v.reshape(-1, 3) for v in lados.values()]).astype(int)
    fundo = np.median(borda, axis=0)
    desvio = np.abs(borda - fundo).max(axis=1)
    info = {'cor_do_fundo': '#%02x%02x%02x' % tuple(int(v) for v in fundo), 'desvio_p95': round(float(np.percentile(desvio, 95)), 1), 'fora_de_24': round(float((desvio > 24).mean()), 3)}
    liso = info['desvio_p95'] <= 16 and info['fora_de_24'] <= 0.01
    if not liso:
        return arredondado(rgb), None, {**info, 'tratamento': 'quadrado arredondado (fundo não é liso)'}
    tol = max(10, info['desvio_p95'] + 5)
    d = np.abs(rgb.astype(int) - fundo).max(axis=2)
    conteudo = ndimage.binary_opening(d > max(24, tol + 8), iterations=1)
    ys, xs = np.where(conteudo)
    m = max(4, round(0.01 * max(im.size)))
    cx = slice(max(0, ys.min() - m), ys.max() + m + 1), slice(max(0, xs.min() - m), xs.max() + m + 1)
    rot, _ = ndimage.label(d <= tol)
    ids = np.unique(np.concatenate([rot[0], rot[-1], rot[:, 0], rot[:, -1]]))
    regiao = np.isin(rot, ids[ids > 0])
    # Pontinhos de ruído JPEG soltos no meio do fundo também são fundo.
    resto, n = ndimage.label(~regiao)
    tam = np.bincount(resto.ravel())
    regiao |= (tam < max(12, 2e-5 * d.size))[resto] & (resto > 0)
    presos = (d <= tol) & ~regiao  # cor do fundo fechada dentro do desenho (por exemplo, dentro de um "O")
    zona = ndimage.binary_dilation(regiao, iterations=2)
    cor, a = cor_para_alfa(rgb, fundo)
    nrgb, na = np.where(zona[..., None], cor, rgb), np.where(zona, a, 1.0)
    na[regiao] = 0
    px = np.dstack([nrgb, na * 255]).round().astype(np.uint8)[cx]
    info |= {'tratamento': 'fundo transparente', 'tolerancia': round(tol, 1), 'fundo_preso': round(float(presos.sum() / max(1, (~regiao).sum())), 3), 'area_que_fica': round(float((px[..., 3] > 128).mean()), 2),
             # O que, dentro do contorno, era da cor do fundo e saiu: se for muito, o desenho pode ter ficado roído.
             'saiu_de_dentro': round(float((ndimage.binary_fill_holes(ndimage.binary_closing(np.pad(px[..., 3] > 128, 30), iterations=12))[30:-30, 30:-30] & (px[..., 3] < 20)).sum() / max(1, (px[..., 3] > 128).sum())), 3)}
    return quadrado(px, 0.02), arredondado(rgb[cx]), info


def sobre(im, t, fundo, margem=0):
    q = Image.new('RGBA', (t, t), fundo)
    m = im.convert('RGBa').resize((t - 2 * margem,) * 2, Image.LANCZOS).convert('RGBA')
    q.alpha_composite(m, (margem, margem))
    return q.convert('RGB')


def prova(linhas):
    Q, M = 190, 16
    f = Image.new('RGB', (4 * (Q + M) + M + 620, 60 + len(linhas) * (Q + M)), '#d9d2ca')
    d = ImageDraw.Draw(f)
    for k, t in enumerate(('original', 'sobre claro', 'sobre bordô', '64 e 32 px')):
        d.text((M + k * (Q + M), 20), t, fill='#2a1418', font=letra(18, True))
    for i, (orig, im, titulo, notas) in enumerate(linhas):
        y = 60 + i * (Q + M)
        o = orig.copy(); o.thumbnail((Q, Q), Image.LANCZOS)
        f.paste(o, (M + (Q - o.width) // 2, y + (Q - o.height) // 2))
        f.paste(sobre(im, Q, CLARO, 12), (M + Q + M, y))
        f.paste(sobre(im, Q, BORDO, 12), (M + 2 * (Q + M), y))
        for k, c in enumerate((CLARO, BORDO)):
            x = M + 3 * (Q + M) + k * (Q // 2)
            f.paste(Image.new('RGB', (Q // 2, Q), c), (x, y))
            f.paste(sobre(im, 64, c), (x + 15, y + 28))
            f.paste(sobre(im, 32, c), (x + 31, y + 125))
        x = M + 4 * (Q + M)
        d.text((x, y + 20), titulo, fill='#2a1418', font=letra(19, True))
        for k, n in enumerate(notas):
            d.text((x, y + 54 + k * 24), n, fill='#b3261e' if n.startswith('!') else '#2a1418', font=letra(15))
    f.save(SAIDA / 'prova.jpg', quality=92)


def prova_silhueta():
    svg = RAIZ / 'privado' / 'fotos' / 'sem-foto.svg'
    with pymupdf.open(svg) as d:
        p = d[0].get_pixmap(matrix=pymupdf.Matrix(768 / d[0].rect.width, 768 / d[0].rect.width))
        im = Image.frombytes('RGB', (p.width, p.height), p.samples)
    f = Image.new('RGB', (1240, 480), 'white')
    f.paste(BORDO, (820, 0, 1240, 480))
    x = 40
    for t in (384, 192, 96):
        f.paste(im.resize((t, t), Image.LANCZOS), (x, 48)); x += t + 24
    x = 860
    for t in (192, 96):
        m = Image.new('L', (t * 4, t * 4), 0); ImageDraw.Draw(m).ellipse((0, 0, t * 4 - 1, t * 4 - 1), fill=255)
        f.paste(im.resize((t, t), Image.LANCZOS), (x, 48), m.resize((t, t), Image.LANCZOS)); x += t + 24
    f.save(svg.with_name('sem-foto-prova.png'))


if __name__ == '__main__':
    SAIDA.mkdir(parents=True, exist_ok=True)
    pasta = next(p for p in ORIGEM.rglob('Logos'))
    fich = {}
    for f in sorted(x for x in pasta.iterdir() if x.is_file()):
        s = slug_de(f)
        if s in fich: raise SystemExit(f'dois logótipos para {s}')
        fich[s] = f
    linhas, rel = [], {}
    for s in SLUGS.values():
        if s not in fich:
            rel[s] = 'sem logótipo'; print(s, 'SEM LOGÓTIPO'); continue
        im = abrir(fich[s])
        novo, com_fundo, info = tratar(im)
        if s in COM_FUNDO:
            novo, info = com_fundo, {'cor_do_fundo': info['cor_do_fundo'], 'tratamento': 'quadrado arredondado (fundo original, escolhido)'}
        if s in COM_CONTORNO:
            novo = contorno(novo)
        novo.save(SAIDA / f'{s}.png', optimize=True)
        c, b = confunde(novo, CLARO), confunde(novo, BORDO)
        rel[s] = {'ficheiro': fich[s].name, 'original': im.size, 'final': novo.size, **info, 'confunde_claro': c, 'confunde_bordo': b}
        notas = [fich[s].name + f'  {im.width}×{im.height}', info['tratamento']]
        if c > 0.3: notas.append(f'! {c:.0%} do contorno com pouco contraste no claro')
        if b > 0.3: notas.append(f'! {b:.0%} do contorno com pouco contraste no bordô')
        if info.get('saiu_de_dentro', 0) > 0.08: notas.append('! confirmar: saiu cor do fundo dentro do desenho')
        if info.get('fundo_preso', 0) > 0.02: notas.append(f'! confirmar: {info["fundo_preso"]:.0%} é cor do fundo fechada no desenho (ficou)')
        mini = im.copy(); mini.thumbnail((190, 190), Image.LANCZOS)
        linhas.append((mini, novo, s, notas))
        print(s, json.dumps(rel[s], ensure_ascii=False))
    prova(linhas)
    prova_silhueta()
    (SAIDA / 'relatorio.json').write_text(json.dumps(rel, ensure_ascii=False, indent=1))
