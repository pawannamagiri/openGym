#!/usr/bin/env bash
# Stage immutable data outside the image and the repository. Never update a live mount in place.
set -euo pipefail
dest="${1:?Usage: prepare.sh /absolute/path/to/new/talktofit-v2}"
rev=f28f0b3bc43bdb826dd366a48aceba1b00261d20
[[ "$dest" = /* && ! -e "$dest" ]] || { echo "Use a new absolute destination." >&2; exit 1; }
mkdir -p "$(dirname "$dest")"
tmp="$(mktemp -d "$(dirname "$dest")/.talktofit-XXXXXX")"
trap 'rm -rf -- "$tmp"' EXIT
git clone --quiet --depth=1 --branch v2.0.0 "${TALKTOFIT_SOURCE:-https://github.com/cihataykas/talktofit-3d-exercises.git}" "$tmp/player"
cd "$tmp/player"
test "$(git rev-parse HEAD)" = "$rev"
test -f data/equipment/gym3d-LICENSE.txt
test "$(find data/clips -name '*.bin' | wc -l)" -eq 1360
cp LICENSE data/LICENSE.txt
cp PROVENANCE.md data/PROVENANCE.md
chmod -R a+rX data
mv -T data "$dest"
echo "Prepared TalktoFit v2 at $dest"
