#!/bin/sh
# Шрифты сайта (public/fonts): Onest — текст, Unbounded — заголовки и цены. Из полных файлов берём только нужные толщины и знаки:
# латиницу, кириллицу, валюты и стрелки. Вместе ~95 КБ; с Google Fonts те же страницы качали ~300 КБ с чужого сервера.
# Исходники: github.com/google/fonts, ofl/onest и ofl/unbounded. Нужен fonttools с brotli: pip install fonttools brotli
# Запуск: sh scripts/build-fonts.sh Onest[wght].ttf Unbounded[wght].ttf v2
# Новая сборка — новое имя (v2, v3…): поменяйте его в public/styles.css, старый файл удалите.
set -eu
cd "$(dirname "$0")/.."
ONEST=$1 UNBOUNDED=$2 V=$3
CHARS=U+0020-007E,U+00A0-00FF,U+0301,U+0400-045F,U+0490-0491,U+2010-2015,U+2018-201E,U+2020-2022,U+2026,U+202F,U+2030,U+2032-2033,U+2039-203A,U+2044,U+20AC,U+20B4,U+20B8,U+20BA,U+20BD,U+2116,U+2122,U+2190-2193,U+2196-2199,U+2212,U+2248,U+2260,U+2264-2265,U+2713,U+25B2,U+25BC
NAMES=U+0100-017F,U+0492-0493,U+049A-049B,U+04A2-04A3,U+04AE-04B1,U+04BA-04BB,U+04D8-04D9,U+04E8-04E9 # турецкие и казахские буквы в именах
TMP=$(mktemp -d); trap 'rm -rf "$TMP"' EXIT
build() { # исходник, толщины, знаки, имя
  fonttools varLib.instancer "$1" "wght=$2" -o "$TMP/$4.ttf"
  fonttools subset "$TMP/$4.ttf" --unicodes="$3" --layout-features=calt,ccmp,kern,liga,locl,mark,mkmk,rlig,tnum,pnum \
    --flavor=woff2 --output-file="public/fonts/$4-$V.woff2"
}
build "$ONEST" 400:700 "$CHARS,$NAMES" onest
build "$UNBOUNDED" 500:800 "$CHARS" unbounded
ls -l public/fonts
