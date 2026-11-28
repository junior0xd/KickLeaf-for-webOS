#!/usr/bin/env bash
set -euo pipefail
lab=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
work="$lab/.work"
mode=${1:-}
if [[ "$mode" != docker && "$mode" != namespace ]]; then
  echo "Uso: $0 docker|namespace [diretório de saída]" >&2
  exit 2
fi
out=${2:-"$work/results"}
mkdir -p -- "$out"
versions=$(python3 -c 'import json,sys; print(*json.load(open(sys.argv[1]))["runtimes"])' "$lab/inputs.json")
for version in $versions; do
  echo "Node $version ($mode)" >&2
  name="$out/node-$version.$mode.json"
  if [[ "$mode" == docker ]]; then
    image=$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))["runtimes"][sys.argv[2]]["image"])' "$lab/inputs.json" "$version")
    timeout 60s docker run --rm --pull=never --platform linux/amd64 --network none \
      --read-only --cap-drop ALL --security-opt no-new-privileges --user "$(id -u):$(id -g)" \
      --mount "type=bind,source=$lab/runtime.cjs,target=/lab/runtime.cjs,readonly" \
      --mount "type=bind,source=$work/source,target=/source,readonly" \
      --mount "type=bind,source=$work/pki,target=/pki,readonly" \
      --entrypoint /usr/local/bin/node "$image" /lab/runtime.cjs /source /pki > "$name.tmp"
  else
    timeout 60s unshare -Urn bash -euc '
      ip link set lo up
      [[ $(ip -o link show | cut -d: -f2 | xargs) == lo ]]
      exec env -i PATH=/usr/bin:/bin "$1" "$2" "$3" "$4"
    ' _ "$work/node/$version/node" "$lab/runtime.cjs" "$work/source" "$work/pki" > "$name.tmp"
  fi
  mv -- "$name.tmp" "$name"
done
