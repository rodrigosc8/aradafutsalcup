#!/usr/bin/env python3
"""Cópias tratadas dos logótipos dos patrocinadores.

Lê os originais em public/patrocinadores/ (nunca os altera) e grava cópias PNG em
src/assets/patrocinadores/, que o site serve em AVIF/WebP com srcset (astro:assets).

O que pode fazer a cada ficheiro (nada mais):
- remover um fundo sólido uniforme (branco, cinza, bege) e torná-lo transparente: só o fundo
  ligado às bordas (e 2px à volta, para as arestas ficarem suaves) passa por "cor para alfa";
  o interior do logótipo fica intacto;
- recortar a margem vazia;
- aumentar a resolução (Lanczos, no máximo 2×) quando o original é pequeno.
Não muda texto, cores, tipos de letra, proporções nem o desenho.

Uso: python3 scripts/logos.py
"""
from pathlib import Path

import numpy as np
from PIL import Image
from scipy import ndimage

RAIZ = Path(__file__).resolve().parent.parent
ORIGEM = RAIZ / 'public' / 'patrocinadores'
DESTINO = RAIZ / 'src' / 'assets' / 'patrocinadores'

# fundo: 'remover' (fundo uniforme separável) ou None (manter).
# tolerancia: diferença máxima (0–255, por canal) para um píxel da borda contar como fundo.
LOGOS = {
    'abilio-pinto': {'ficheiro': 'abilio-pinto.png', 'fundo': None},
    'nagana': {'ficheiro': 'nagana.png', 'fundo': None},
    'barrauto': {'ficheiro': 'barrauto.png', 'fundo': None},
    'cuco': {'ficheiro': 'cuco.png', 'fundo': 'remover', 'tolerancia': 10},
    'galito': {'ficheiro': 'galito.png', 'fundo': None},
    'rs-car-wash': {'ficheiro': 'rs-car-wash.png', 'fundo': None},
    'sandra-onofre': {'ficheiro': 'sandra-onofre.png', 'fundo': None},
    'team-rena': {'ficheiro': 'team-rena.png', 'fundo': None},
    'cafe-desterro': {'ficheiro': 'cafe-desterro.png', 'fundo': 'remover', 'tolerancia': 10},
    'tracos-rebeldes': {'ficheiro': 'tracos-rebeldes.png', 'fundo': None},
    'rodri-barber': {'ficheiro': 'rodri-barber.png', 'fundo': 'remover', 'tolerancia': 10},
    'vida-ovar': {'ficheiro': 'vida-ovar.png', 'fundo': 'remover', 'tolerancia': 10},
    'garagem-santos': {'ficheiro': 'garagem-santos.jpg', 'fundo': None},
    'monica-mourinho': {'ficheiro': 'monica-mourinho.png', 'fundo': 'remover', 'tolerancia': 8},
    'catia-cardoso-rituals': {'ficheiro': 'catia-cardoso-rituals.jpg', 'fundo': 'remover', 'tolerancia': 8},
    'prima-corpus': {'ficheiro': 'prima-corpus.png', 'fundo': 'remover', 'tolerancia': 10},
    'copo-palhinhas': {'ficheiro': 'copo-palhinhas.png', 'fundo': 'remover', 'tolerancia': 10},
    'graca-magina': {'ficheiro': 'graca-magina.jpeg', 'fundo': 'remover', 'tolerancia': 8},
    # O escudo já vem com fundo transparente (folha A4): só se recorta a margem vazia.
    'quintas-narada': {'ficheiro': 'quintas-narada.png', 'fundo': None},
}

ALTURA_MINIMA = 320  # px: o maior cartão mostra o logótipo a ~130px de altura, em ecrãs 2×.


def cor_para_alfa(rgb: np.ndarray, fundo: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    """Alfa mínimo tal que rgb = a·cor + (1−a)·fundo (algoritmo "color to alpha")."""
    rgb = rgb.astype(np.float64)
    f = fundo.astype(np.float64)
    a_canal = np.where(rgb > f, (rgb - f) / np.maximum(255 - f, 1e-6), (f - rgb) / np.maximum(f, 1e-6))
    a = np.clip(a_canal.max(axis=2), 0, 1)
    cor = np.where(a[..., None] > 0, (rgb - f) / np.maximum(a[..., None], 1e-6) + f, 0)
    return np.clip(cor, 0, 255), a


def tratar(nome: str, cfg: dict) -> dict:
    im = Image.open(ORIGEM / cfg['ficheiro'])
    formato = im.format
    im = im.convert('RGBA')
    px = np.array(im)
    rgb, alfa = px[..., :3], px[..., 3].astype(np.float64) / 255
    feito = []
    if formato and Path(cfg['ficheiro']).suffix.lower().lstrip('.') not in (formato.lower(), 'jpg' if formato == 'JPEG' else ''):
        feito.append(f'era {formato} com extensão {Path(cfg["ficheiro"]).suffix}')

    if cfg['fundo'] == 'remover':
        borda = np.concatenate([rgb[0], rgb[-1], rgb[:, 0], rgb[:, -1]])
        fundo = np.median(borda, axis=0)
        perto = (np.abs(rgb.astype(int) - fundo).max(axis=2) <= cfg['tolerancia']) & (alfa > 0.9)
        rotulos, _ = ndimage.label(perto)
        ids_borda = np.unique(np.concatenate([rotulos[0], rotulos[-1], rotulos[:, 0], rotulos[:, -1]]))
        regiao = np.isin(rotulos, ids_borda[ids_borda > 0])
        zona = ndimage.binary_dilation(regiao, iterations=2)
        cor, a = cor_para_alfa(rgb, fundo)
        novo_rgb = np.where(zona[..., None], cor, rgb)
        novo_a = np.where(zona, a * alfa, alfa)
        novo_a[regiao] = 0
        px = np.dstack([novo_rgb, novo_a * 255]).round().astype(np.uint8)
        feito.append('fundo removido')
        alfa = novo_a

    im = Image.fromarray(px)
    # Margem vazia: transparente, ou (sem fundo removido) da cor uniforme das bordas.
    if alfa.min() < 0.99:
        caixa = Image.fromarray(((alfa > 0.03) * 255).astype(np.uint8)).getbbox()
    else:
        rgb = px[..., :3].astype(int)
        canto = np.median(np.concatenate([rgb[0], rgb[-1], rgb[:, 0], rgb[:, -1]]), axis=0)
        caixa = Image.fromarray(((np.abs(rgb - canto).max(axis=2) > 24) * 255).astype(np.uint8)).getbbox()
    if caixa and caixa != (0, 0, im.width, im.height):
        m = 2
        caixa = (max(0, caixa[0] - m), max(0, caixa[1] - m), min(im.width, caixa[2] + m), min(im.height, caixa[3] + m))
        if (caixa[2] - caixa[0]) * (caixa[3] - caixa[1]) < 0.97 * im.width * im.height:
            im = im.crop(caixa)
            feito.append('margem recortada')

    if im.height < ALTURA_MINIMA:
        fator = min(2.0, ALTURA_MINIMA / im.height)
        if fator > 1.05:
            im = im.resize((round(im.width * fator), round(im.height * fator)), Image.LANCZOS)
            feito.append(f'resolução ×{fator:.1f}')

    DESTINO.mkdir(parents=True, exist_ok=True)
    im.save(DESTINO / f'{nome}.png', optimize=True)
    return {'nome': nome, 'tamanho': im.size, 'feito': feito or ['sem alterações']}


def versao_clara_abilio_pinto() -> None:
    """Versão para fundos azuis/escuros (escolhida pela Junta): o texto, azul-marinho, passa a branco;
    o símbolo cinza-taupe fica com a sua cor. Feita a partir da cópia tratada."""
    px = np.array(Image.open(DESTINO / 'abilio-pinto.png').convert('RGBA'))
    rgb = px[..., :3].astype(int)
    simbolo = (rgb.mean(axis=2) > 90) & ((rgb.max(axis=2) - rgb.min(axis=2)) < 40)
    px[~simbolo, :3] = 255
    Image.fromarray(px).save(DESTINO / 'abilio-pinto-claro.png', optimize=True)
    print(f"{'abilio-pinto-claro':24} texto a branco, símbolo na cor original")


def cor_das_bordas(nome: str) -> str:
    rgb = np.array(Image.open(DESTINO / f'{nome}.png').convert('RGB')).astype(int)
    m = np.median(np.concatenate([rgb[0], rgb[-1], rgb[:, 0], rgb[:, -1]]), axis=0).astype(int)
    return '#{:02x}{:02x}{:02x}'.format(*m)


if __name__ == '__main__':
    for nome, cfg in LOGOS.items():
        r = tratar(nome, cfg)
        print(f"{r['nome']:24} {r['tamanho'][0]:>5}×{r['tamanho'][1]:<5} {', '.join(r['feito'])}")
    versao_clara_abilio_pinto()
    # Logótipos desenhados num retângulo de cor: o cartão usa essa cor (torneio.ts, `fundo`).
    for nome in ('team-rena', 'garagem-santos'):
        print(f'cor do cartão de {nome}: {cor_das_bordas(nome)}')
