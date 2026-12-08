#!/bin/sh
# Фоны карточек товаров (public/assets/cards) из баннеров игр (public/assets/banners):
# верх картинки чёткий, чуть ниже середины начинается размытие, а затемнение — чуть раньше, под номиналом.
#   FROM — где начинается размытие (доля высоты), TO — где оно уже в полную силу, SIGMA — сила размытия,
#   DARK — где начинается затемнение (номинал стоит примерно с 40% высоты карточки).
# Запуск: sh scripts/build-cards.sh [папка-вывода]   (нужен ffmpeg с libwebp)
set -eu
cd "$(dirname "$0")/.."
OUT=${1:-public/assets/cards}
FROM=${FROM:-0.55} TO=${TO:-0.8} SIGMA=${SIGMA:-14} DARK=${DARK:-0.3}
FROM0=$FROM TO0=$TO
mkdir -p "$OUT"
# маска размытия M: 0 выше FROM, 1 ниже TO (задаётся в цикле)
D="clip((Y/H-$DARK)/(0.62-$DARK)\,0\,1)*(0.62+0.3*clip((Y/H-0.62)/0.38\,0\,1))"  # затемнение: 0 → 0.62 к 62% высоты → 0.92 к низу
# У этих баннеров логотип стоит ровно там, где номинал («50» поверх «ROBLOX»): размываем их раньше и сильнее, как было.
LOGO=" roblox 8-ball-pool ea-fc minecraft battle-net r6-mobile "
n=0
for f in public/assets/banners/*.webp; do
  id=$(basename "$f" .webp)
  case "$LOGO" in *" $id "*) FROM=0.3 TO=0.5 S=26 ;; *) FROM=$FROM0 TO=$TO0 S=$SIGMA ;; esac
  M="clip((Y/H-$FROM)/($TO-$FROM)\,0\,1)"
  ffmpeg -v error -y -i "$f" -f lavfi -i "color=c=0x09090C:s=560x420" -filter_complex \
    "[0:v]scale=560:420,format=gbrp,split[a][b];[b]gblur=sigma=$S[bl];[a][bl]blend=all_expr='A+(B-A)*$M'[m];[1:v]format=gbrp[c];[m][c]blend=all_expr='A+(B-A)*$D'" \
    -frames:v 1 -c:v libwebp -quality 82 "$OUT/$id.webp"
  n=$((n+1))
done
echo "готово: $n карточек в $OUT"
