#!/bin/sh
# Фоны карточек товаров (public/assets/cards) из баннеров игр (public/assets/banners, 560×420):
# верх картинки чёткий, размытие — только в нижней трети, затемнение начинается чуть раньше, под номиналом.
#   FROM — где начинается размытие (доля высоты), TO — где оно уже в полную силу, SIGMA — сила размытия,
#   DARK — где начинается затемнение (номинал стоит примерно с 40% высоты карточки).
# Запуск: sh scripts/build-cards.sh [папка-вывода]   (нужен ffmpeg с libwebp)
set -eu
cd "$(dirname "$0")/.."
OUT=${1:-public/assets/cards}
FROM=${FROM:-0.66} TO=${TO:-0.9} SIGMA=${SIGMA:-14} DARK=${DARK:-0.36}
mkdir -p "$OUT"
M="clip((Y/H-$FROM)/($TO-$FROM)\,0\,1)"                                              # размытие: 0 выше FROM, 1 ниже TO
D="clip((Y/H-$DARK)/(0.66-$DARK)\,0\,1)*(0.6+0.32*clip((Y/H-0.66)/0.34\,0\,1))"      # затемнение: 0 → 0.6 к 66% → 0.92 к низу

# Логотип игры посередине баннера попадает под номинал («50» поверх «ROBLOX»).
# Такие баннеры сдвигаем вверх на SHIFT пикселей: логотип встаёт над номиналом и остаётся чётким,
# а освободившийся низ заполняем нижней полосой баннера — она всё равно под размытием и затемнением.
shift_of() {
  case "$1" in
    roblox) echo 92 ;; 8-ball-pool) echo 96 ;; ea-fc) echo 92 ;; minecraft) echo 76 ;;
    r6-mobile) echo 84 ;; battle-net) echo 150 ;; *) echo 0 ;;
  esac
}

n=0
for f in public/assets/banners/*.webp; do
  id=$(basename "$f" .webp)
  SH=$(shift_of "$id")
  if [ "$SH" -gt 0 ]; then
    PRE="[0:v]scale=560:420,split[s1][s2];[s1]crop=560:$((420 - SH)):0:$SH[t];[s2]crop=560:$SH:0:$((420 - SH))[bt];[t][bt]vstack"
  else
    PRE="[0:v]scale=560:420"
  fi
  ffmpeg -v error -y -i "$f" -f lavfi -i "color=c=0x09090C:s=560x420" -filter_complex \
    "$PRE,format=gbrp,split[a][b];[b]gblur=sigma=$SIGMA[bl];[a][bl]blend=all_expr='A+(B-A)*$M'[m];[1:v]format=gbrp[c];[m][c]blend=all_expr='A+(B-A)*$D'" \
    -frames:v 1 -c:v libwebp -quality 82 "$OUT/$id.webp"
  n=$((n+1))
done
echo "готово: $n карточек в $OUT"
