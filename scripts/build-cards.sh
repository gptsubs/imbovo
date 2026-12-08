#!/bin/sh
# Фоны карточек товаров (public/assets/cards) из баннеров игр (public/assets/banners, 560×420):
# верхние 60% картинки — чистые, размытие с затемнением только в нижних 40%.
#   FROM — где начинаются размытие и затемнение (доля высоты), TO — где они в полную силу, SIGMA — сила размытия.
# Запуск: sh scripts/build-cards.sh [папка-вывода]   (нужен ffmpeg с libwebp)
set -eu
cd "$(dirname "$0")/.."
OUT=${1:-public/assets/cards}
FROM=${FROM:-0.6} TO=${TO:-0.88} SIGMA=${SIGMA:-14}
mkdir -p "$OUT"
M="clip((Y/H-$FROM)/($TO-$FROM)\,0\,1)"                                              # размытие: 0 выше FROM, 1 ниже TO
D="0.9*$M"                                                                            # затемнение растёт вместе с размытием: 0 → 0.9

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
# Версия карточек в po.js (только при сборке в public/): новый ?v= — браузеры сразу берут новые картинки.
if [ "$OUT" = public/assets/cards ]; then
  V=$(cat "$OUT"/*.webp | sha256sum | cut -c1-8)
  sed -i "s/const CARDS_V = '[^']*'/const CARDS_V = '$V'/" public/po.js
  echo "версия карточек в po.js: $V"
fi
