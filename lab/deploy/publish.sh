#!/bin/bash
# Публикация выбранной ревизии только на стенд. Запуск из репозитория Vaigame.
set -euo pipefail
umask 022
cd "$(git rev-parse --show-toplevel)"
tree=$(git rev-parse --verify "${1:-HEAD}^{tree}")
root=/opt/vaigame-test
sudo -n install -d -m 0755 "$root/releases"
release=$(sudo -n mktemp -d "$root/releases/${tree:0:12}-XXXXXX")
git archive "$tree" -- package.json server.js '*.mjs' suppliers.json public winter lab \
    | sudo -n tar --no-same-owner --no-same-permissions -xf - -C "$release"
sudo -n chmod 0755 "$release"
sudo -n -u vaigame-test test -r "$release/lab/gateway.mjs"
sudo -n -u vaigame-test /usr/local/bin/node --check "$release/server.js"
previous=$(sudo -n readlink "$root/app" || true)
link_release() {
    sudo -n ln -s "$1" "$release.link"
    sudo -n mv -Tf "$release.link" "$root/app"
}
link_release "$release"
if sudo -n systemctl restart vaigame-test.service; then
    for attempt in {1..15}; do
        if sudo -n -u www-data test -S /run/vaigame-test/shop.sock &&
           sudo -n -u vaigame-test test -s /var/lib/vaigame-test/storefront.json; then
            echo "test.vaigame.com $tree"
            exit 0
        fi
        sleep 1
    done
fi
if [[ -n $previous ]]; then
    link_release "$previous"
    sudo -n systemctl restart vaigame-test.service
fi
echo 'Test deployment failed' >&2
exit 1
