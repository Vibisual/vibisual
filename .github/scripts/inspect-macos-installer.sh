#!/bin/bash
# Mount exactly the DMG for this version and native runner. A smoke test can keep an installed copy.
set -euo pipefail
dir=${1:?installer directory required}
version=${2:?version required}
arch=${3:?architecture required}
mode=${4:?expected signing mode required}
destination=${5:-}
case "$arch" in
  arm64) native=arm64; dmg="$dir/Vibisual-$version-arm64.dmg" ;;
  x64) native=x86_64; dmg="$dir/Vibisual-$version.dmg" ;;
  *) echo "Unknown installer architecture" >&2; exit 2 ;;
esac
[[ "$(uname -m)" == "$native" && -f "$dmg" ]] || { echo "::error::Missing $arch installer or wrong runner"; exit 1; }
if [[ -n "$destination" && ( -e "$destination" || -L "$destination" ) ]]; then
  echo "::error::A fresh destination is required to verify the exact app from this DMG"
  exit 1
fi
printf '## %s\n\n' "${dmg##*/}" | tee -a "${GITHUB_STEP_SUMMARY:-/dev/null}"
verifier="$(dirname "$0")/verify-macos-trust.sh"
# electron-builder signs and notarizes the app. Report the outer container's own evidence separately.
bash "$verifier" observe "$dmg"
work=$(mktemp -d "${RUNNER_TEMP:-${TMPDIR:-/tmp}}/vibisual-dmg.XXXXXX")
mountpoint="$work/volume"
mkdir "$mountpoint"
hdiutil attach -readonly -nobrowse -quiet -mountpoint "$mountpoint" "$dmg"
cleanup() {
  hdiutil detach -quiet "$mountpoint" || hdiutil detach -force "$mountpoint" || return 1
  rm -rf "$work"
}
trap cleanup EXIT
# stapler needs a writable parent directory. ditto preserves the bundle's extended attributes.
app=${destination:-"$work/Vibisual.app"}
ditto "$mountpoint/Vibisual.app" "$app"
lipo "$app/Contents/MacOS/Vibisual" -verify_arch "$native"
bash "$verifier" "$mode" "$app"
