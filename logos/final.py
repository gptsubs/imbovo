"""Финальный комплект логотипа Vaigame — «Двойной шеврон».
Запуск: <venv>/bin/python logos/final.py <путь к Unbounded[wght].ttf>
"""
import math, os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from build import roundpoly, text_paths, f  # noqa: E402
from fontTools.ttLib import TTFont
from fontTools.varLib.instancer import instantiateVariableFont

OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'final')

# Палитра
INK = '#0E0C14'        # почти чёрный (фон тёмных панелей сайта)
VIOLET = '#7B3CFF'     # основной фирменный
LILAC = '#B79BFF'      # верхний шеврон — «дальний», светлее
LILAC_DARK = '#A98BFF' # акцент текста на тёмном
WHITE = '#FFFFFF'
T60 = math.tan(math.radians(60))


def chevron(top, cx=128, half=65, thick=30, r=(8, 6, 6, 6, 8, 12)):
    """Шеврон 60°: внешняя полуширина half, толщина штриха thick (по нормали)."""
    o = thick / math.sin(math.radians(60))  # толщина по горизонтали
    pts = [(cx - half, top), (cx - half + o, top), (cx, top + (half - o) * T60), (cx + half - o, top),
           (cx + half, top), (cx, top + half * T60)]
    return roundpoly(pts, list(r))


def symbol_paths(small=False):
    """Два шеврона: зазор между ними по нормали ≈ 14 (обычный) или ≈ 17 (мелкий кегль)."""
    if small:
        thick, gap, half = 36, 17, 66
    else:
        thick, gap, half = 30, 14, 65
    vstroke = thick / math.cos(math.radians(60))       # вертикальная толщина штриха
    step = vstroke + gap / math.cos(math.radians(60))  # шаг между шевронами по вертикали
    h = half * T60 - (10 if small else 12)  # скругление острия «съедает» ~r по высоте
    top1 = (256 - (h + step)) / 2 - 3                   # чуть выше геометрического центра
    r = (6, 4, 4, 4, 6, 10) if small else (8, 6, 6, 6, 8, 12)
    return chevron(top1, half=half, thick=thick, r=r), chevron(top1 + step, half=half, thick=thick, r=r)


def svg(body, w, h, title='Vaigame'):
    return (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {f(w)} {f(h)}" width="{f(w)}" height="{f(h)}" '
            f'role="img" aria-labelledby="t"><title id="t">{title}</title>{body}</svg>\n')


def symbol_group(top_c, bot_c, small=False, tx=0, ty=0, s=1):
    a, b = symbol_paths(small)
    tr = f' transform="translate({f(tx)} {f(ty)}) scale({f(s)})"' if (tx or ty or s != 1) else ''
    return f'<g id="symbol"{tr}><path fill="{top_c}" d="{a}"/><path fill="{bot_c}" d="{b}"/></g>'


def write(name, content):
    with open(os.path.join(OUT, name), 'w') as fh:
        fh.write(content)


if __name__ == '__main__':
    font = instantiateVariableFont(TTFont(sys.argv[1]), {'wght': 800})
    os.makedirs(OUT, exist_ok=True)

    # 1. Символ: цветной (двухтонный), одноцветный, мелкий кегль
    write('vaigame-symbol.svg', svg(symbol_group(LILAC, VIOLET), 256, 256, 'Vaigame'))
    write('vaigame-symbol-violet.svg', svg(symbol_group(VIOLET, VIOLET), 256, 256, 'Vaigame'))
    write('vaigame-symbol-small.svg', svg(symbol_group(LILAC, VIOLET, small=True), 256, 256, 'Vaigame'))
    write('vaigame-symbol-on-dark.svg', svg(symbol_group(VIOLET, LILAC_DARK), 256, 256, 'Vaigame'))

    # 2. Горизонтальный логотип: символ + «стопка» VAI / GAME
    size = 92
    vai, wv = text_paths(font, 'VAI', 0, 0, size)
    game, wg = text_paths(font, 'GAME', 0, 0, size)
    tw = max(wv, wg)
    sym_w = 2 * 66  # фактическая ширина символа ≈ 130
    gapx = 40
    x_text = 28 + sym_w + gapx - 63  # символ занимает 63..193 в своём квадрате; сдвигаем к левому краю
    def wordmark(x, c1, c2, base1=120, base2=214):
        a, _ = text_paths(font, 'VAI', x, base1, size)
        b, _ = text_paths(font, 'GAME', x, base2, size)
        return f'<g id="wordmark"><path fill="{c1}" d="{a}"/><path fill="{c2}" d="{b}"/></g>'
    W = 130 + gapx + tw + 8
    sym = symbol_group(LILAC, VIOLET, tx=-63 + 0, ty=0)
    write('vaigame-horizontal.svg', svg(sym + wordmark(130 + gapx, INK, VIOLET), W, 256, 'Vaigame'))
    write('vaigame-horizontal-on-dark.svg',
          svg(symbol_group(VIOLET, LILAC_DARK, tx=-63) + wordmark(130 + gapx, WHITE, LILAC_DARK), W, 256, 'Vaigame'))

    # 3. Вертикальный: символ сверху, VAI GAME строкой снизу
    line, wl = text_paths(font, 'VAIGAME', 0, 0, 64)
    vai2, w1 = text_paths(font, 'VAI', 0, 0, 64)
    SW = max(256, wl + 40)
    xs = (SW - wl) / 2
    a2, _ = text_paths(font, 'VAI', xs, 320, 64)
    b2, _ = text_paths(font, 'GAME', xs + w1 + 64 * 0.0, 320, 64)
    write('vaigame-stacked.svg', svg(symbol_group(LILAC, VIOLET, tx=(SW - 256) / 2) +
                                     f'<g id="wordmark"><path fill="{INK}" d="{a2}"/><path fill="{VIOLET}" d="{b2}"/></g>',
                                     SW, 340, 'Vaigame'))

    # 4. Только надпись
    write('vaigame-wordmark.svg', svg(wordmark(0, INK, VIOLET, 92, 186), tw, 210, 'Vaigame'))

    # 5. Аватарки 512×512 (содержимое в центральном круге)
    s = 1.9; off = 256 - 128 * s
    write('avatar-dark.svg', svg(f'<rect width="512" height="512" fill="{INK}"/>' +
                                 symbol_group(VIOLET, LILAC_DARK, tx=off, ty=off, s=s), 512, 512, 'Vaigame'))
    write('avatar-violet.svg', svg(f'<rect width="512" height="512" fill="{VIOLET}"/>' +
                                   symbol_group('#D9C8FF', WHITE, tx=off, ty=off, s=s), 512, 512, 'Vaigame'))
    write('avatar-light.svg', svg(f'<rect width="512" height="512" fill="#F6F5F1"/>' +
                                  symbol_group(LILAC, VIOLET, tx=off, ty=off, s=s), 512, 512, 'Vaigame'))
    print('ok')
