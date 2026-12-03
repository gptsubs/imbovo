"""Генератор концептов логотипа Vaigame (SVG, сетка 256).
Запуск: <venv>/bin/python logos/build.py <путь к Unbounded[wght].ttf>
"""
import math, sys, os
from fontTools.ttLib import TTFont
from fontTools.varLib.instancer import instantiateVariableFont
from fontTools.pens.svgPathPen import SVGPathPen
from fontTools.pens.transformPen import TransformPen

OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'concepts')
INK = '#0B0B0C'


def f(n):
    return f'{n:.2f}'.rstrip('0').rstrip('.')


def roundpoly(pts, r):
    """Многоугольник со скруглёнными углами (дуги касаются сторон)."""
    n = len(pts)
    out = []
    for i in range(n):
        p0, p1, p2 = pts[i - 1], pts[i], pts[(i + 1) % n]
        v1 = (p0[0] - p1[0], p0[1] - p1[1]); v2 = (p2[0] - p1[0], p2[1] - p1[1])
        l1 = math.hypot(*v1); l2 = math.hypot(*v2)
        u1 = (v1[0] / l1, v1[1] / l1); u2 = (v2[0] / l2, v2[1] / l2)
        ang = math.acos(max(-1, min(1, u1[0] * u2[0] + u1[1] * u2[1])))
        rr = r[i] if isinstance(r, (list, tuple)) else r
        d = min(rr / math.tan(ang / 2), l1 / 2.05, l2 / 2.05)
        rr = d * math.tan(ang / 2)
        a = (p1[0] + u1[0] * d, p1[1] + u1[1] * d); b = (p1[0] + u2[0] * d, p1[1] + u2[1] * d)
        cross = v1[0] * v2[1] - v1[1] * v2[0]
        sweep = 1 if cross < 0 else 0
        out.append((a, b, rr, sweep))
    d = f'M{f(out[0][0][0])} {f(out[0][0][1])}'
    for i, (a, b, rr, sw) in enumerate(out):
        if i:
            d += f'L{f(a[0])} {f(a[1])}'
        d += f'A{f(rr)} {f(rr)} 0 0 {sw} {f(b[0])} {f(b[1])}'
    return d + 'Z'


def svg(body, w=256, h=256, title='Vaigame'):
    return (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {w} {h}" width="{w}" height="{h}" role="img" '
            f'aria-labelledby="t"><title id="t">{title}</title>{body}</svg>\n')


# ───────── A. «Play-V»: кнопка Play, повёрнутая вниз, с вырезом — читается как V ─────────
def concept_a():
    # единый контур: треугольник остриём вниз, сверху клиновидный вырез — получается V
    t60 = math.tan(math.radians(60)); top = 51
    pts = [(28, top), (90, top), (128, top + 38 * t60), (166, top), (228, top), (128, top + 100 * t60)]
    d = roundpoly(pts, [24, 8, 10, 8, 24, 22])
    return f'<g id="symbol"><path fill="{INK}" d="{d}"/></g>'


# ───────── B. «Плюс в V»: буква V как чаша, в которую падает «+» (пополнение) ─────────
def concept_b():
    w = 46                                               # толщина штриха
    t60 = math.tan(math.radians(60)); top, bot = 100, 228
    v = [(28, top), (74, top), (128, top + 54 * t60), (182, top), (228, top),
         (228 - (bot - top) / t60, bot), (28 + (bot - top) / t60, bot)]
    d = roundpoly(v, [14, 14, 6, 14, 14, 18, 18])
    cx, cy, s, t = 128, 62, 58, 22                      # плюс: размер и толщина
    plus = [(cx - t / 2, cy - s / 2), (cx + t / 2, cy - s / 2), (cx + t / 2, cy - t / 2), (cx + s / 2, cy - t / 2),
            (cx + s / 2, cy + t / 2), (cx + t / 2, cy + t / 2), (cx + t / 2, cy + s / 2), (cx - t / 2, cy + s / 2),
            (cx - t / 2, cy + t / 2), (cx - s / 2, cy + t / 2), (cx - s / 2, cy - t / 2), (cx - t / 2, cy - t / 2)]
    rp = [6, 6, 0.01, 6, 6, 0.01, 6, 6, 0.01, 6, 6, 0.01]
    return (f'<g id="symbol"><path fill="{INK}" d="{d}"/>'
            f'<path fill="{INK}" d="{roundpoly(plus, rp)}"/></g>')


# ───────── C. «Вай!»: пузырь реплики, внутри негативом — V (восклицание + живая поддержка) ─────────
def concept_c():
    bubble = [(28, 36), (228, 36), (228, 188), (100, 188), (52, 228), (60, 188), (28, 188)]
    d = roundpoly(bubble, [44, 44, 44, 6, 4, 4, 44])
    t75 = math.tan(math.radians(75)); vt, vb = 70, 158
    di = (118 - vt) / t75; do = (vb - vt) / t75
    v = [(74, vt), (128 - 12 - di + di, vt), (128, 118), (128 + 12 + di - di, vt), (182, vt), (182 - do, vb), (74 + do, vb)]
    v[1] = (128 - di, vt); v[3] = (128 + di, vt)
    d += roundpoly(v, [6, 6, 4, 6, 6, 10, 10])
    return f'<g id="symbol"><path fill="{INK}" fill-rule="evenodd" d="{d}"/></g>'


# ───────── D. «Двойной шеврон»: две V одна над другой — «зачислено вниз» и ранг уровня ─────────
def chevron(top, arm=104, thick=34):
    t60 = math.tan(math.radians(60)); cx = 128
    h = arm * math.sin(math.radians(60))
    dx = arm * math.cos(math.radians(60))  # полуширина по горизонтали
    o = thick / math.sin(math.radians(60))       # горизонтальная толщина
    pts = [(cx - dx, top), (cx - dx + o, top), (cx, top + (dx - o) * t60), (cx + dx - o, top),
           (cx + dx, top), (cx, top + dx * t60)]
    return roundpoly(pts, [8, 6, 6, 6, 8, 12])


def concept_d():
    return (f'<g id="symbol"><path fill="{INK}" d="{chevron(33, arm=130, thick=30)}"/>'
            f'<path fill="{INK}" d="{chevron(121, arm=130, thick=30)}"/></g>')


# ───────── E. «Заряд»: батарейка, в которой вырезана V — пополнение как зарядка ─────────
def concept_e():
    body = roundpoly([(28, 70), (204, 70), (204, 186), (28, 186)], 30)
    nub = roundpoly([(212, 104), (230, 104), (230, 152), (212, 152)], 7)
    t = math.tan(math.radians(65)); vt, vb = 96, 160
    di = 22; do = (vb - vt) / t
    v = [(66, vt), (98, vt), (116, vt + 40), (134, vt), (166, vt), (116 + 18 + (do - 18) * 0, vb), (98, vb)]
    t60 = math.tan(math.radians(60))
    v = [(64, vt), (96, vt), (116, vt + 20 * t60), (136, vt), (168, vt), (168 - 64 / t60, vb), (64 + 64 / t60, vb)]
    return (f'<g id="symbol"><path fill="{INK}" fill-rule="evenodd" d="{body}{roundpoly(v, [4, 4, 3, 4, 4, 8, 8])}"/>'
            f'<path fill="{INK}" d="{nub}"/></g>')


# ───────── F. «Блок-стопка»: квадрат, разрезанный на два блока (как VAI/GAME), сверху клин V ─────────
def concept_f():
    t60 = math.tan(math.radians(60))
    top = [(32, 32), (128 - 96 / t60, 32), (128, 128), (128 + 96 / t60, 32), (224, 32), (224, 128), (32, 128)]
    bot = [(32, 146), (224, 146), (224, 224), (32, 224)]
    return (f'<g id="symbol"><path fill="{INK}" d="{roundpoly(top, [36, 6, 0.01, 6, 36, 0.01, 0.01])}"/>'
            f'<path fill="{INK}" d="{roundpoly(bot, [8, 8, 36, 36])}"/></g>')


# ───────── G. «Вай-смайл»: круглая рожица, у которой улыбка — буква V ─────────
def concept_g():
    c = 'M128 28A100 100 0 1 1 127.99 28Z'
    eye = lambda x: roundpoly([(x - 12, 78), (x + 12, 78), (x + 12, 122), (x - 12, 122)], 11.9)
    t = math.tan(math.radians(35)); w = 26
    smile = [(78, 146), (78 + w, 146), (128, 146 + 50 * t * 0 + 30), (178 - w, 146), (178, 146), (128, 204)]
    smile = [(76, 144), (104, 144), (128, 168), (152, 144), (180, 144), (128, 196)]
    return (f'<g id="symbol"><path fill="{INK}" fill-rule="evenodd" d="{c}{eye(96)}{eye(160)}'
            f'{roundpoly(smile, [8, 6, 6, 6, 8, 12])}"/></g>')


# ───────── H. «Пиксельная V»: буква из игровых пикселей ─────────
def concept_h():
    u, g, x0, y0 = 36, 5, 28, 28
    cells = [(0, 0), (4, 0), (0, 1), (4, 1), (1, 2), (3, 2), (1, 3), (3, 3), (2, 4)]
    d = ''
    for cx, cy in cells:
        X = x0 + cx * (u + g); Y = y0 + cy * (u + g)
        d += roundpoly([(X, Y), (X + u, Y), (X + u, Y + u), (X, Y + u)], 7)
    return f'<g id="symbol"><path fill="{INK}" d="{d}"/></g>'


# ───────── I. «Лента»: одна полоса, сложенная в V — премиальная, «упаковка подарка» ─────────
def isect(p1, p2, p3, p4):
    """Пересечение прямых p1p2 и p3p4."""
    x1, y1 = p1; x2, y2 = p2; x3, y3 = p3; x4, y4 = p4
    den = (x1 - x2) * (y3 - y4) - (y1 - y2) * (x3 - x4)
    a = x1 * y2 - y1 * x2; b = x3 * y4 - y3 * x4
    return ((a * (x3 - x4) - (x1 - x2) * b) / den, (a * (y3 - y4) - (y1 - y2) * b) / den)


def concept_i():
    # правая полоса лежит поверх левой; левая обрезана параллельно правой с зазором — виден «сгиб»
    t60 = math.tan(math.radians(60)); w = 46; top = 58; bot = 200; gap = 9
    hx = (bot - top) / t60
    L0, L1 = (128 - hx - w / 2, top), (128 - hx + w / 2, top)
    L2, L3 = (128 + w / 2, bot), (128 - w / 2, bot)
    R0, R1 = (128 + hx - w / 2, top), (128 + hx + w / 2, top)
    R2, R3 = (128 + w / 2, bot), (128 - w / 2, bot)
    # прямая левого края правой полосы, сдвинутая влево на gap (по нормали)
    dx, dy = R3[0] - R0[0], R3[1] - R0[1]; ln = math.hypot(dx, dy); nx, ny = -dy / ln, dx / ln
    if nx > 0: nx, ny = -nx, -ny
    A = (R0[0] + nx * gap, R0[1] + ny * gap); B = (R3[0] + nx * gap, R3[1] + ny * gap)
    P = isect(L1, L2, A, B); Q = isect(L0, L3, A, B)
    left = [L0, L1, P, Q]
    right = [R0, R1, R2, R3]
    return (f'<g id="symbol"><path fill="{INK}" d="{roundpoly(left, [10, 10, 3, 3])}"/>'
            f'<path fill="{INK}" d="{roundpoly(right, [10, 10, 14, 14])}"/></g>')

# ───────── Словесная часть «Стопка»: VAI над GAME (Unbounded 800, в кривых) ─────────
def text_paths(font, s, x, y, size, track=-0.02):
    gs = font.getGlyphSet(); cmap = font.getBestCmap(); upm = font['head'].unitsPerEm
    k = size / upm; out = []; cx = x
    for ch in s:
        g = cmap[ord(ch)]; pen = SVGPathPen(gs)
        gs[g].draw(TransformPen(pen, (k, 0, 0, -k, cx, y)))
        out.append(pen.getCommands()); cx += gs[g].width * k + track * size
    return ''.join(out), cx - track * size - x


def lockup(symbol_body, font, name):
    size = 92
    vai, wv = text_paths(font, 'VAI', 300, 120, size)
    game, wg = text_paths(font, 'GAME', 300, 214, size)
    w = int(300 + max(wv, wg) + 8)
    body = symbol_body + f'<g id="wordmark"><path fill="{INK}" d="{vai}{game}"/></g>'
    return svg(body, w, 256, f'Vaigame — {name}')


if __name__ == '__main__':
    var = TTFont(sys.argv[1])
    font = instantiateVariableFont(var, {'wght': 800})
    os.makedirs(OUT, exist_ok=True)
    for key, fn, name in [('a', concept_a, 'Play-V'), ('b', concept_b, 'Плюс в V'), ('c', concept_c, 'Вай!'),
                          ('d', concept_d, 'Двойной шеврон'), ('e', concept_e, 'Заряд'), ('f', concept_f, 'Блок-стопка'),
                          ('g', concept_g, 'Вай-смайл'), ('h', concept_h, 'Пиксельная V'), ('i', concept_i, 'Лента')]:
        body = fn()
        open(f'{OUT}/{key}-symbol.svg', 'w').write(svg(body, title=f'Vaigame — {name}'))
        open(f'{OUT}/{key}-lockup.svg', 'w').write(lockup(body, font, name))
    print('ok')
