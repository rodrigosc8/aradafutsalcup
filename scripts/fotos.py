#!/usr/bin/env python3
"""Fotos dos jogadores: associa, trata e faz as folhas de prova. Tudo neste computador, sem rede.

Lê privado/pasta-equipas/ (uma pasta por equipa, uma por jogador com o nome completo) sem alterar
nada lá dentro, e escreve em privado/fotos/ (fora do git):
  mestres/<slug-da-equipa>/<ref>.png   foto tratada, quadrada, sem metadados
  prova/<slug-da-equipa>.jpg           folha de prova: original, mesmo corte, resultado
  relatorio.json e relatorio.md        associações, escolhas e avisos

Tratamento: orientação, recorte da pessoa com um modelo local (isnet-general-use, 179 MB) sobre
branco e ajustes clássicos ligeiros (exposição, equilíbrio de brancos, ruído, nitidez). Ampliação só
com Lanczos. Nunca se usa IA para melhorar, suavizar ou reconstruir rostos. Se o recorte não passar
nas medições, a foto fica com o fundo original.

Memória: uma foto de cada vez, reduzida a 1600 px, um só modelo carregado uma vez. Correr SEMPRE com
limite (se for atingido, o script morre sozinho em vez do computador):
  systemd-run --user --scope -p MemoryMax=4G -p MemorySwapMax=0 \\
    ~/.cache/aradafutsalcup/venv/bin/python -B scripts/fotos.py [--so A4-07,C1-03]
Com --so, trata só esses jogadores e escreve em privado/fotos/teste/.

Preparar (uma vez):
  uv venv --python 3.12 ~/.cache/aradafutsalcup/venv
  uv pip install --python ~/.cache/aradafutsalcup/venv/bin/python "rembg[cpu]" pillow-heif "opencv-python-headless<5" scipy pymupdf
  modelo em ~/.cache/aradafutsalcup/modelos/models/isnet-general-use/isnet-general-use.onnx
Ajustes por foto (opcional), em privado/fotos/ajustes.json, pela referência do jogador:
  {"B2-03": {"foto": "IMG.jpg", "fundo": "original"|"branco", "zoom": 1.1, "dx": 0.05, "dy": -0.05, "rodar": 90,
             "limpar_painel": true, "aprovada": true, "nota": "pedir nova foto"}}
"""
import difflib
import gc
import hashlib
import io
import json
import re
import resource
import sys
import unicodedata
from collections import defaultdict
from pathlib import Path

import cv2
import numpy as np
import onnxruntime as ort
import pillow_heif
import pymupdf
from PIL import Image, ImageCms, ImageDraw, ImageFont, ImageOps
from scipy import ndimage

from jogadores import EQUIPAS, ler

pillow_heif.register_heif_opener()
RAIZ = Path(__file__).resolve().parent.parent
ORIGEM = RAIZ / 'privado' / 'pasta-equipas'
SAIDA = RAIZ / 'privado' / 'fotos'
LADO = 768  # px do mestre (o site serve 96, 192 e 384)
MAXIMO = 1600  # px do lado maior com que se trabalha
MODELO = Path.home() / '.cache/aradafutsalcup/modelos/models/isnet-general-use/isnet-general-use.onnx'
cv2.setNumThreads(4)
SLUGS = {
    'A1': 'arada-atletico-clube', 'A2': 'soccerbock', 'A3': 'peixaria-cardoso', 'A4': 'fc-ortiz-haircuts',
    'A5': 'ultimos-do-bar', 'B1': 'desportivo-ressaca', 'B2': 'nagana-fc', 'B3': 'campo-grande-fc',
    'B4': 'gdc-guilhovai', 'C1': 'legacy-fc', 'C2': 'd-henrique', 'C3': 'cansados-fc',
    'C4': 'squadra-tuga-by-just-club',
}


def normal(s: str) -> str:
    s = unicodedata.normalize('NFD', s).encode('ascii', 'ignore').decode().lower()
    return ' '.join(re.sub(r'[^a-z0-9]+', ' ', s).split())


def abrir(f: Path) -> Image.Image | None:
    """Imagem direita, em sRGB, sem metadados e com 1600 px no máximo; None se não for uma imagem."""
    try:
        if f.suffix.lower() == '.pdf':
            return de_pdf(f)
        with Image.open(f) as im:
            im.draft('RGB', (MAXIMO, MAXIMO))  # JPEG: descodifica logo em tamanho reduzido
            return limpar(im)
    except Exception:
        return None


def limpar(im: Image.Image) -> Image.Image:
    icc = im.info.get('icc_profile')
    im = ImageOps.exif_transpose(im)
    im.thumbnail((MAXIMO, MAXIMO), Image.LANCZOS)
    if im.mode in ('RGBA', 'LA', 'P'):
        im = im.convert('RGBA')
        fundo = Image.new('RGBA', im.size, 'white')
        im = Image.alpha_composite(fundo, im)
    elif icc and im.mode == 'RGB':
        try:
            im = ImageCms.profileToProfile(im, ImageCms.ImageCmsProfile(io.BytesIO(icc)), ImageCms.createProfile('sRGB'), outputMode='RGB')
        except ImageCms.PyCMSError:
            pass
    return Image.fromarray(np.array(im.convert('RGB')))


def de_pdf(f: Path) -> Image.Image | None:
    """PDF com uma só imagem (foto guardada como PDF): extrai essa imagem, sem perda."""
    with pymupdf.open(f) as d:
        imagens = [x for p in d for x in p.get_images()]
        if len(imagens) != 1:
            return None
        return limpar(Image.open(io.BytesIO(d.extract_image(imagens[0][0])['image'])))


# ---------- rosto e recorte ----------
CASCATAS = [cv2.CascadeClassifier(cv2.data.haarcascades + n) for n in ('haarcascade_frontalface_alt2.xml', 'haarcascade_frontalface_default.xml', 'haarcascade_profileface.xml')]


def rostos(im: Image.Image, a: np.ndarray) -> list[tuple[int, int, int, int]]:
    """Caixas de rostos (x, y, largura, altura), da maior para a menor. Só localiza: não identifica.

    Só contam as que estão dentro da silhueta `a` e com o topo da cabeça logo acima (um "rosto" a
    meio do tronco é um falso positivo)."""
    e = min(1.0, 1000 / max(im.size))
    c = cv2.equalizeHist(cv2.cvtColor(np.array(im.resize((round(im.width * e), round(im.height * e)), Image.LANCZOS)), cv2.COLOR_RGB2GRAY))
    minimo = max(24, round(min(c.shape) * 0.05))
    for k, (cascata, viz) in enumerate(zip(CASCATAS, (4, 8, 6))):
        achados = list(cascata.detectMultiScale(c, 1.06, viz, minSize=(minimo, minimo)))
        if k == 2 and not achados:
            achados = [(c.shape[1] - x - w, y, w, h) for x, y, w, h in cascata.detectMultiScale(c[:, ::-1], 1.06, viz, minSize=(minimo, minimo))]
        bons = []
        for q in achados:
            x, y, w, h = (round(float(v) / e) for v in q)
            if a[y: y + h, x: x + w].mean() < 0.6:
                continue
            t = topo_da_cabeca(a, (x, y, w, h))
            if y - t < 0.75 * h:
                bons.append((x, y, w, h))
        if bons:
            return sorted(bons, key=lambda r: -r[2])
    return []


def topo_da_cabeca(a: np.ndarray, r) -> int:
    """Primeira linha da silhueta, a subir sem interrupções a partir do meio do rosto."""
    x, y, w, h = r
    cheia = (a[: y + h // 2, x + w // 4: x + 3 * w // 4] > 0.5).mean(axis=1) > 0.15
    vazias = np.where(~cheia)[0]
    return int(vazias.max()) + 1 if len(vazias) else 0


_sessao = None


def mascara(im: Image.Image) -> np.ndarray:
    """Silhueta (0 a 1) pelo isnet-general-use; o modelo carrega-se uma só vez."""
    global _sessao
    if _sessao is None:
        op = ort.SessionOptions()
        op.enable_cpu_mem_arena = False  # devolve a memória no fim de cada foto
        op.enable_mem_pattern = False
        op.intra_op_num_threads = 4
        _sessao = ort.InferenceSession(str(MODELO), op, providers=['CPUExecutionProvider'])
    v = np.asarray(im.resize((1024, 1024), Image.LANCZOS), np.float32)
    v = (v / max(float(v.max()), 1e-6) - 0.5).transpose(2, 0, 1)[None]
    m = _sessao.run([_sessao.get_outputs()[0].name], {_sessao.get_inputs()[0].name: v})[0][0, 0]
    m = (m - m.min()) / max(float(m.max() - m.min()), 1e-6)
    return np.clip(cv2.resize(m, im.size, interpolation=cv2.INTER_LINEAR if max(im.size) > 1024 else cv2.INTER_AREA), 0, 1)


def so_a_pessoa(a: np.ndarray, rosto) -> np.ndarray:
    """Fica só a zona ligada ao rosto (ou a maior): outras pessoas e objetos soltos saem."""
    rot, n = ndimage.label(a > 0.3)
    if n <= 1:
        return a
    if rosto:
        x, y, w, h = rosto
        z = rot[y + h // 4: y + 3 * h // 4, x + w // 4: x + 3 * w // 4]
        ids = np.bincount(z[z > 0]) if (z > 0).any() else np.bincount(rot[rot > 0])
    else:
        ids = np.bincount(rot[rot > 0])
    perto = ndimage.binary_dilation(rot == ids.argmax(), iterations=3)
    return np.where(perto, a, 0)


# ---------- ajustes clássicos ----------
def ajustar(rgb: np.ndarray, zona: np.ndarray) -> np.ndarray:
    """Equilíbrio de brancos, exposição, ruído e nitidez, todos limitados. `zona`: píxeis que contam."""
    f = rgb.astype(np.float32) / 255
    z = zona > 0.9
    if z.sum() < 500:
        z = np.ones(z.shape, bool)
    # Brancos: "shades of gray", só 35% da correção e no máximo ±4% por canal.
    m = np.power(np.power(np.maximum(f[z], 1e-4), 6).mean(axis=0), 1 / 6)
    f = np.clip(f * np.clip(1 + (m.mean() / m - 1) * 0.35, 0.96, 1.04), 0, 1)
    lab = cv2.cvtColor(f, cv2.COLOR_RGB2LAB)
    L = lab[..., 0] / 100
    # Exposição: leva a mediana um pouco na direção de 0,50 (gama entre 0,80 e 1,15).
    med = float(np.clip(np.median(L[z]), 0.05, 0.95))
    L = np.power(L, np.clip(1 + (np.log(0.50) / np.log(med) - 1) * 0.45, 0.80, 1.15))
    # Contraste: estica os extremos, no máximo 4% de cada lado.
    p1, p99 = np.percentile(L[z], (0.5, 99.5))
    L = np.clip((L - min(p1, 0.04)) / (1 - min(p1, 0.04) - min(1 - p99, 0.04)), 0, 1)
    lab[..., 0] = L * 100
    u8 = (np.clip(cv2.cvtColor(lab, cv2.COLOR_LAB2RGB), 0, 1) * 255).round().astype(np.uint8)
    u8 = cv2.fastNlMeansDenoisingColored(u8, None, 2, 4, 5, 15)
    borrada = cv2.GaussianBlur(u8, (0, 0), 1.1)
    return cv2.addWeighted(u8, 1.35, borrada, -0.35, 0)


def cortar(v: np.ndarray, x: int, y: int, lado: int, fora) -> np.ndarray:
    h, w = v.shape[:2]
    r = np.full((lado, lado, *v.shape[2:]), fora, v.dtype)
    x0, y0, x1, y1 = max(x, 0), max(y, 0), min(x + lado, w), min(y + lado, h)
    r[y0 - y: y1 - y, x0 - x: x1 - x] = v[y0:y1, x0:x1]
    return r


def nitidez(im: Image.Image, r) -> float:
    x, y, w, h = r
    c = np.array(im.crop((x, y, x + w, y + h)).convert('L').resize((160, 160), Image.LANCZOS))
    return float(cv2.Laplacian(c, cv2.CV_64F).var())


def enquadrar(a: np.ndarray, rosto, aj: dict, avisos: list) -> tuple[int, int, int, int]:
    """Quadrado (x, y, lado) à volta da cabeça e dos ombros, e a linha do topo da cabeça."""
    A, L = a.shape
    ys = np.where((a > 0.5).any(axis=1))[0]
    if not len(ys):
        ys = np.array([0, A - 1])
        avisos.append('o modelo não encontrou ninguém')
    if rosto:
        x, y, w, h = rosto
        topo, cx = topo_da_cabeca(a, rosto), x + w / 2
        cabeca = y + h - topo
        lado = max(2.35 * w, cabeca * 1.65)
    else:
        avisos.append('rosto não detetado: corte estimado pela silhueta')
        topo = int(ys.min())
        colunas = np.where((a[topo: topo + max(20, (ys.max() - topo) // 5)] > 0.5).any(axis=0))[0]
        cx = colunas.mean() if len(colunas) else L / 2
        lado = min(L, A, max(1.9 * (np.ptp(colunas) if len(colunas) else L), (ys.max() - topo) * 0.45))
        cabeca = lado / 1.9
    # O corpo não pode acabar a direito no ar: se a silhueta toca numa margem da foto, o quadrado
    # não passa dessa margem (encolhe ou desvia-se um pouco, sem cortar a cabeça).
    faixa = slice(max(0, int(topo)), min(A, int(topo + 0.91 * lado)))
    toca = lambda c: (a[faixa, c] > 0.5).sum() > 0.04 * lado
    esq, dir_ = toca(1) and cx - lado / 2 < 0, toca(L - 2) and cx + lado / 2 > L
    limite = min([(A - topo) / 0.91] + ([cx / 0.4] if esq else []) + ([(L - cx) / 0.4] if dir_ else []) + ([L] if esq and dir_ else []))
    if limite < lado:
        if limite < 1.25 * cabeca: avisos.append('foto muito justa: pouco espaço à volta da cabeça')
        lado = max(limite, 1.2 * cabeca)
    lado = max(64, int(lado / aj.get('zoom', 1)))
    x0 = cx - lado / 2
    if esq: x0 = max(x0, 0)
    if dir_: x0 = min(x0, L - lado)
    y0 = 0 if topo <= 2 else topo - 0.09 * lado
    if topo <= 2: avisos.append('cabeça cortada em cima na foto original')
    return int(round(x0 + aj.get('dx', 0) * lado)), int(round(min(y0, max(A - lado, 0)) + aj.get('dy', 0) * lado)), lado, int(topo)


def localizar(im: Image.Image, aj: dict, avisos: list):
    """Silhueta e rosto; se não houver rosto, experimenta a foto deitada para os dois lados."""
    if aj.get('rodar'):
        im = im.rotate(-aj['rodar'], expand=True)
    a = mascara(im)
    rs = rostos(im, a)
    if not rs and not aj.get('rodar'):
        for g in (90, 270):
            im2 = im.rotate(-g, expand=True)
            a2 = mascara(im2)
            rs2 = rostos(im2, a2)
            if rs2 and rs2[0][2] > 0.12 * min(im2.size):
                avisos.append(f'FOTO RODADA {g}° (estava deitada): confirmar')
                return im2, a2, rs2
    return im, a, rs


def falta_rosto(im: Image.Image, a: np.ndarray, r) -> bool:
    """O recorte tirou parte do rosto? Numa cara a três quartos a caixa do detetor apanha fundo para
    lá do maxilar: só é falso alarme se a cor do que saiu for claramente a do fundo e não a da pele."""
    x, y, w, h = r
    dentro = (slice(y + h // 6, y + 5 * h // 6), slice(x + w // 5, x + 4 * w // 5))
    if a[dentro].mean() >= 0.97:
        return False
    lab = cv2.cvtColor(np.array(im).astype(np.float32) / 255, cv2.COLOR_RGB2LAB)
    cor = lambda v: np.median(v.reshape(-1, 3), axis=0)
    volta = (slice(max(0, y - h // 2), y + h), slice(max(0, x - w // 2), x + w + w // 2))
    saiu, fundo = lab[dentro][a[dentro] < 0.5], lab[volta][a[volta] < 0.1]
    if not len(saiu) or not len(fundo):
        return True
    pele = cor(lab[y + h // 2: y + 3 * h // 4, x + 2 * w // 5: x + 3 * w // 5])
    return bool(np.linalg.norm(cor(saiu) - cor(fundo)) > 0.5 * np.linalg.norm(cor(saiu) - pele))


def limpar_junto_ao_escuro(im: Image.Image, a: np.ndarray) -> np.ndarray:
    """Letras ou desenhos escuros do painel encostados à cabeça deixam restos no contorno. Só nesses
    sítios (fundo escuro a menos de 14 px), o contorno fica mais apertado; no resto não muda."""
    L = cv2.cvtColor(np.array(im).astype(np.float32) / 255, cv2.COLOR_RGB2LAB)[..., 0]
    escuro = ndimage.binary_opening((L < 45) & (a < 0.1), iterations=2)
    perto = cv2.GaussianBlur((cv2.distanceTransform((~escuro).astype(np.uint8), cv2.DIST_L2, 5) < 14).astype(np.float32), (0, 0), 3)
    dentro = cv2.erode(a, np.ones((5, 5), np.uint8))
    apertado = np.clip((cv2.GaussianBlur(dentro, (0, 0), 1.2) - 0.45) / 0.45, 0, 1)
    return a * (1 - perto) + np.minimum(a, apertado) * perto


def tratar(im: Image.Image, aj: dict) -> dict:
    avisos = []
    im, a1, rs = localizar(im, aj, avisos)
    L, A = im.size
    rosto = rs[0] if rs else None
    outros = [r for r in rs[1:] if r[2] > 0.5 * rosto[2] and abs(r[0] - rosto[0]) > 0.8 * rosto[2]] if rosto else []
    a1 = so_a_pessoa(a1, rosto)
    x0, y0, lado, _ = enquadrar(a1, rosto, aj, [])
    # Segunda passagem só na zona do corte: contorno mais fino e termo de comparação com a primeira.
    f = int(lado * 0.2)
    z = (max(0, x0 - f), max(0, y0 - f), min(L, x0 + lado + f), min(A, y0 + lado + f))
    a = a1.copy()
    a[z[1]: z[3], z[0]: z[2]] = mascara(im.crop(z))
    a = so_a_pessoa(a, rosto)
    if aj.get('limpar_painel'):
        a = limpar_junto_ao_escuro(im, a)
    ac, bc = cortar(a, x0, y0, lado, 0.0), cortar(a1, x0, y0, lado, 0.0)
    s1, s2 = ac > 0.5, bc > 0.5
    med = {
        'acordo': round(float((s1 & s2).sum() / max(1, (s1 | s2).sum())), 3),
        'incerto': round(float(((ac > 0.1) & (ac < 0.9)).sum() / max(1, (ac > 0.1).sum())), 3),
        'ocupacao': round(float(s1.mean()), 3),
        'buracos': round(float((ndimage.binary_fill_holes(s1) & ~s1).sum() / max(1, s1.sum())), 4),
        'rosto': round(float(a[rosto[1] + rosto[3] // 6: rosto[1] + 5 * rosto[3] // 6, rosto[0] + rosto[2] // 5: rosto[0] + 4 * rosto[2] // 5].mean()), 3) if rosto else None,
        'lado': lado, 'n_rostos': 1 + len(outros) if rosto else 0,
    }
    motivos = []
    if med['acordo'] < 0.90: motivos.append(f'contorno instável (acordo {med["acordo"]:.2f})')
    if med['incerto'] > 0.12: motivos.append(f'contorno pouco definido ({med["incerto"]:.0%})')
    if rosto and falta_rosto(im, a, rosto): motivos.append('o recorte pode apanhar parte do rosto')
    if med['buracos'] > 0.02: motivos.append('buracos no corpo')
    if not 0.25 < med['ocupacao'] < 0.93: motivos.append(f'área estranha ({med["ocupacao"]:.0%} do quadrado)')
    if outros: motivos.append('mais do que uma pessoa junta')
    x0, y0, lado, _ = enquadrar(a, rosto, aj, avisos)

    rgb = np.array(im)
    forcado = aj.get('fundo')
    for branco in ((forcado or ('original' if motivos else 'branco')) == 'branco', False):
        if not branco:
            # Com o fundo original, o quadrado tem de caber dentro da foto.
            l2 = min(lado, L, A)
            x0, y0 = int(np.clip(x0 + (lado - l2) / 2, 0, L - l2)), int(np.clip(y0, 0, A - l2))
            lado = l2
        quad = lambda v, r: np.array(Image.fromarray(v).resize((LADO, LADO), r))
        antes = quad(cortar(rgb, x0, y0, lado, 255), Image.LANCZOS)
        alfa = np.clip(quad(cortar(a, x0, y0, lado, 0.0), Image.BICUBIC), 0, 1)
        final = ajustar(antes, alfa)
        if not branco:
            break
        from pymatting import estimate_foreground_ml
        alfa = np.clip((alfa - 0.06) / 0.88, 0, 1).astype(np.float64)
        # Cor verdadeira das arestas (sem o fundo antigo misturado): evita halos no cabelo.
        cor = estimate_foreground_ml(final.astype(np.float64) / 255, alfa)
        final = np.clip((cor * alfa[..., None] + (1 - alfa[..., None])) * 255, 0, 255).round().astype(np.uint8)
        # Halo: o que sobra de cor numa faixa de 4 a 12 px para fora do contorno (0 = branco limpo).
        dist = cv2.distanceTransform((alfa < 0.5).astype(np.uint8), cv2.DIST_L2, 5)
        anel = (dist > 4) & (dist < 12)
        med['halo'] = round(float((255 - final[anel].mean(axis=1)).mean()), 1) if anel.any() else 0.0
        if med['halo'] <= 12 or forcado == 'branco':
            break
        motivos.append(f'restos do fundo à volta do contorno (halo {med["halo"]:.0f})')
    if branco and med['halo'] > 3: avisos.append(f'contorno a confirmar (halo {med["halo"]:.0f})')
    if lado < 384: avisos.append(f'foto pequena ({lado} px no corte, ampliada)')
    n = nitidez(im, rosto) if rosto else None
    if n is not None and n < 60: avisos.append('rosto pouco nítido')
    nota = 0.0
    if rosto:  # para escolher entre várias: um só rosto, grande, nítido e com espaço à volta
        nota = rosto[2] * min(1.5, n / 200 + 0.5) * (0.5 if outros else 1) * (0.6 if any('justa' in x or 'cortada' in x for x in avisos) else 1) * (0.8 if motivos else 1)
    return {'antes': antes, 'depois': final, 'branco': branco, 'motivos': motivos, 'avisos': avisos, 'nota': round(nota),
            'medidas': {**med, 'lado_usado': lado, 'nitidez': n and round(n)}}


# ---------- folhas de prova ----------
def letra(t, negrito=False):
    return ImageFont.truetype(f'/usr/share/fonts/truetype/dejavu/DejaVuSans{"-Bold" if negrito else ""}.ttf', t)


def folha(titulo: str, linhas: list[dict], destino: Path):
    Q, M, COLS = 250, 14, 2
    alt, larg = Q + 92, 3 * Q + 4 * M
    n = -(-len(linhas) // COLS)
    f = Image.new('RGB', (COLS * larg + M, 64 + n * alt), '#e9e4de')
    d = ImageDraw.Draw(f)
    d.text((M, 16), titulo + '   (original · mesmo corte, sem tratamento · resultado)', fill='#2a1418', font=letra(22, True))
    for i, l in enumerate(linhas):
        x, y = M + (i % COLS) * larg, 64 + (i // COLS) * alt
        mini = l['original'].copy()
        mini.thumbnail((Q, Q), Image.LANCZOS)
        f.paste(mini, (x + (Q - mini.width) // 2, y + (Q - mini.height) // 2))
        f.paste(Image.fromarray(l['antes']).resize((Q, Q), Image.LANCZOS), (x + Q + M, y))
        f.paste(Image.fromarray(l['depois']).resize((Q, Q), Image.LANCZOS), (x + 2 * (Q + M), y))
        d.text((x, y + Q + 4), f'{l["ref"]}  {l["nome"]}'[:62], fill='#2a1418', font=letra(16, True))
        notas = (['FUNDO ORIGINAL: ' + '; '.join(l['motivos'])] if not l['branco'] else []) + l['avisos']
        texto, linha = [], ''
        for p in ' · '.join(notas).split():
            if len(linha) + len(p) > 88: texto.append(linha); linha = ''
            linha += p + ' '
        for k, t in enumerate((texto + [linha])[:3]):
            d.text((x, y + Q + 27 + k * 18), t, fill='#b3261e', font=letra(14))
    destino.parent.mkdir(parents=True, exist_ok=True)
    f.save(destino, quality=90)


def relatorio_md(rel: dict) -> str:
    v = [r for r in rel.values() if 'erro' not in r]
    md = ['# Fotos dos jogadores: relatório', '', 'Gerado por scripts/fotos.py. Contém nomes: não entra no git.', '',
          '| Equipa | Jogadores | Com foto | Sem foto | Fundo original | Sem correspondência |', '| --- | --- | --- | --- | --- | --- |']
    fo = lambda r: [x for x in r['com_foto'] if x['fundo'] == 'original']
    for r in v:
        md.append(f'| {r["equipa"]} | {len(r["com_foto"]) + len(r["sem_foto"])} | {len(r["com_foto"])} | {len(r["sem_foto"])} | {len(fo(r))} | {len(r["pastas_sem_jogador"])} |')
    soma = lambda g: sum(len(g(r)) for r in v)
    md.append(f'| **Total** | {soma(lambda r: r["com_foto"] + r["sem_foto"])} | {soma(lambda r: r["com_foto"])} | {soma(lambda r: r["sem_foto"])} | {soma(fo)} | {soma(lambda r: r["pastas_sem_jogador"])} |')
    for nome, r in rel.items():
        if 'erro' in r:
            md += ['', f'## {nome}', '', f'- {r["erro"]}']
            continue
        md += ['', f'## {r["equipa"]}', '']
        if not r['tem_pasta']: md.append('A equipa não tem pasta de fotos.')
        for x in r['com_foto']:
            md.append(f'- **{x["ref"]} {x["nome"]}**: {x["ficheiro"]}, fundo {x["fundo"]}' + (f' ({"; ".join(x["motivos"])})' if x['motivos'] else '') + (f'. {"; ".join(x["avisos"])}' if x['avisos'] else ''))
            for g in x['alternativas']: md.append(f'  - alternativa: {g["ficheiro"]} (nota {g["nota"]}; a escolhida tem {x["nota"]})')
            if x['copias_iguais']: md.append(f'  - {x["copias_iguais"]} cópia(s) igual(is) ignorada(s)')
        if r['pastas_sem_jogador']:
            md += ['', 'Pastas sem correspondência:', ''] + [f'- "{x["pasta"]}" ({x["ficheiros"]} ficheiro(s)); parecidos: {", ".join(x["parecidos"]) or "nenhum"}' for x in r['pastas_sem_jogador']]
        if r['ignorados']: md += ['', 'Ficheiros que não abriram: ' + ', '.join(r['ignorados'])]
        if r['sem_foto']: md += ['', 'Sem foto: ' + ', '.join(f'{x["ref"]} {x["nome"]}' for x in r['sem_foto']) + '.']
    return '\n'.join(md) + '\n'


def pico() -> str:
    return f'{resource.getrusage(resource.RUSAGE_SELF).ru_maxrss / 1024 / 1024:.2f} GB'


def principal():
    so = set(sys.argv[sys.argv.index('--so') + 1].split(',')) if '--so' in sys.argv else None
    saida = SAIDA / 'teste' if so else SAIDA
    ajustes = json.loads((SAIDA / 'ajustes.json').read_text()) if (SAIDA / 'ajustes.json').exists() else {}
    por_equipa = defaultdict(dict)
    nomes_equipa = {}
    oficiais = {ref: nome for nome, ref in EQUIPAS.items()}  # o último de cada equipa é o oficial
    for j in ler(RAIZ / 'privado' / 'jogadores.tsv'):
        n = normal(j['nome'])
        if n in por_equipa[j['ref'][:2]]:
            sys.exit(f'Dois jogadores com o mesmo nome na equipa {j["equipa"]}: {j["nome"]}')
        por_equipa[j['ref'][:2]][n] = j
        nomes_equipa[j['ref'][:2]] = oficiais[j['ref'][:2]]
    refs = {normal(k).replace(' ', ''): v for k, v in EQUIPAS.items()}
    raiz = next(p for p in ORIGEM.iterdir() if p.is_dir())
    pastas, rel = {}, {}
    for p in sorted(p for p in raiz.iterdir() if p.is_dir() and normal(p.name) != 'logos'):
        eq = refs.get(normal(p.name).replace(' ', ''))
        if eq: pastas[eq] = p
        else: rel[p.name] = {'erro': 'pasta de equipa sem correspondência'}
    for eq in sorted(SLUGS):
        r = rel[eq] = {'equipa': nomes_equipa[eq], 'slug': SLUGS[eq], 'tem_pasta': eq in pastas, 'com_foto': [], 'sem_foto': [], 'pastas_sem_jogador': [], 'ignorados': []}
        linhas, vistos = [], set()
        for p in sorted(x for x in pastas[eq].iterdir() if x.is_dir()) if eq in pastas else []:
            j = por_equipa[eq].get(normal(p.name))
            ficheiros = sorted(f for f in p.rglob('*') if f.is_file())
            if not j:
                perto = difflib.get_close_matches(normal(p.name), por_equipa[eq], 2, 0.5)
                r['pastas_sem_jogador'].append({'pasta': p.name, 'ficheiros': len(ficheiros), 'parecidos': [f'{por_equipa[eq][n]["ref"]} {por_equipa[eq][n]["nome"]}' for n in perto]})
                continue
            if so and j['ref'] not in so:
                continue
            aj = ajustes.get(j['ref'], {})
            # Um PDF só conta se não houver imagens (os do Arada já estão em JPEG).
            imagens = [f for f in ficheiros if f.suffix.lower() != '.pdf']
            feitas, hashes, iguais = [], set(), 0
            for f in imagens or ficheiros:
                h = hashlib.sha256(f.read_bytes()).hexdigest()
                if h in hashes:
                    iguais += 1
                    continue
                hashes.add(h)
                im = abrir(f)
                if im is None:
                    r['ignorados'].append(f.name)
                    continue
                t = tratar(im, aj if aj.get('foto', f.name) == f.name else {})
                if f.suffix.lower() == '.pdf': t['avisos'].append('extraída do PDF')
                if 'digitaliza' in normal(f.name): t['avisos'].append('DIGITALIZAÇÃO: confirmar que é uma foto e não um documento')
                mini = im.copy()
                mini.thumbnail((250, 250), Image.LANCZOS)
                feitas.append({**t, 'ficheiro': f.name, 'tamanho': im.size, 'original': mini})
                del im, t
                gc.collect()
            if not feitas:
                continue
            vistos.add(j['ref'])
            feitas.sort(key=lambda t: (t['ficheiro'] != aj.get('foto'), -t['nota'], 'digitaliza' in normal(t['ficheiro'])))
            t, *alt = feitas
            destino = saida / 'mestres' / SLUGS[eq] / f'{j["ref"]}.png'
            destino.parent.mkdir(parents=True, exist_ok=True)
            Image.fromarray(t['depois']).save(destino, optimize=True)
            if aj.get('aprovada'): t['avisos'] = [x for x in t['avisos'] if 'confirmar' not in x]
            if aj.get('nota'): t['avisos'].insert(0, aj['nota'].upper())
            if alt and not aj.get('foto'): t['avisos'].append(f'ESCOLHA A CONFIRMAR: {t["ficheiro"]} (há mais {len(alt)})')
            mini = lambda t: {**t, 'antes': cv2.resize(t['antes'], (250, 250), interpolation=cv2.INTER_AREA), 'depois': cv2.resize(t['depois'], (250, 250), interpolation=cv2.INTER_AREA)}
            linhas.append({'ref': j['ref'], 'nome': j['nome'], **mini(t)})
            if not t['branco'] and not aj.get('fundo') and not aj.get('aprovada'):  # para comparar e decidir
                im = abrir(next(f for f in ficheiros if f.name == t['ficheiro']))
                b = tratar(im, {**aj, 'fundo': 'branco'})
                linhas.append({'ref': j['ref'], 'nome': 'a mesma, com fundo branco (não escolhida)', **mini({**b, 'original': t['original'], 'avisos': []})})
                del im, b
            linhas += [{'ref': j['ref'], 'nome': f'alternativa {k}: {g["ficheiro"]}', **mini(g)} for k, g in enumerate(alt, 1)]
            r['com_foto'].append({'ref': j['ref'], 'nome': j['nome'], 'ficheiro': t['ficheiro'], 'tamanho': t['tamanho'], 'copias_iguais': iguais, 'nota': t['nota'],
                                  'alternativas': [{k: g[k] for k in ('ficheiro', 'tamanho', 'nota', 'avisos', 'motivos')} for g in alt],
                                  'fundo': 'branco' if t['branco'] else 'original', 'motivos': t['motivos'], 'avisos': t['avisos'], 'medidas': t['medidas']})
            print(f'  {j["ref"]} {"branco  " if t["branco"] else "ORIGINAL"} {t["medidas"]} {t["motivos"]} {t["avisos"]}  pico {pico()}', flush=True)
            del feitas, t, alt
        if so: r['sem_foto'] = []
        else: r['sem_foto'] = [{'ref': j['ref'], 'nome': j['nome']} for j in por_equipa[eq].values() if j['ref'] not in vistos]
        if linhas:
            folha(r['equipa'], linhas, saida / 'prova' / f'{SLUGS[eq]}.jpg')
        if linhas or not so:
            print(f'{eq} {r["equipa"]:28} com foto {len(r["com_foto"]):2}  sem foto {len(r["sem_foto"]):2}  fundo original {sum(x["fundo"] == "original" for x in r["com_foto"])}', flush=True)
    saida.mkdir(parents=True, exist_ok=True)
    (saida / 'relatorio.json').write_text(json.dumps(rel, ensure_ascii=False, indent=1))
    (saida / 'relatorio.md').write_text(relatorio_md(rel))
    print('pico de memória do processo:', pico())


if __name__ == '__main__':
    principal()
