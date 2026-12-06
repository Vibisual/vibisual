#!/bin/bash
set -euo pipefail

verifier="$(dirname "$0")/verify-macos-trust.sh"
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
app="$work/Test App.app"
dmg="$work/Test Disk.dmg"
mkdir "$app"
touch "$dmg"
export GITHUB_STEP_SUMMARY="$work/summary"
export canary=PRIVATE_TEST_IDENTITY

# The verifier reads the same tool output and exit codes it would receive on a Mac.
codesign() {
  local target="${!#}"
  if [[ "$1" == --display ]]; then
    case "$signature" in
      unsigned) echo "$target: code object is not signed at all" >&2; return 1 ;;
      adhoc) echo 'Signature=adhoc' >&2 ;;
      *) echo "Authority=$canary" >&2 ;;
    esac
  elif [[ "$1 $2" == '--verify -R' ]]; then
    [[ "$3" == *'anchor apple generic'* && "$3" == *'1.2.840.113635.100.6.2.6'* && "$3" == *'1.2.840.113635.100.6.1.13'* && "$signature" == developer ]]
  elif [[ "$target" == *.app && "$1 $2 $3" == '--verify --deep --strict' || "$target" == *.dmg && "$1 $2" == '--verify --strict' ]]; then
    [[ "$signature" != broken ]]
  else
    return 2
  fi
}
xcrun() {
  [[ "$1 $2" != '--find stapler' ]] || return 0
  [[ "$1 $2" == 'stapler validate' ]] || return 2
  echo "$canary" >&2
  return "$ticket"
}
spctl() {
  if [[ "$1" == --status ]]; then
    echo 'assessments enabled'
    return
  fi
  local target="${!#}"
  if [[ "$target" == *.dmg ]]; then
    [[ "$1 $2 $3 $4 $5" == '--assess --type open --context context:primary-signature' ]] || return 2
  else
    [[ "$1 $2 $3" == '--assess --type execute' ]] || return 2
  fi
  echo "origin=$canary" >&2
  case "$assessment" in
    accepted) echo 'source=Developer ID' >&2 ;;
    notarized) echo 'source=Notarized Developer ID' >&2 ;;
    override) echo 'override=security disabled' >&2 ;;
    denied) return 3 ;;
    revoked) echo 'notarization indicates this code has been revoked' >&2; return 1 ;;
    error) return 1 ;;
  esac
}
export -f codesign xcrun spctl

check() {
  local expected=$1 mode=$2 target=$3 status=0 line
  export signature=$4 ticket=$5 assessment=$6
  shift 6
  : > "$GITHUB_STEP_SUMMARY"
  bash "$verifier" "$mode" "$target" > "$work/log" 2>&1 || status=$?
  if [[ "$status" != "$expected" ]] || grep -Fq "$canary" "$work/log" "$GITHUB_STEP_SUMMARY"; then
    echo "Failed $mode/$signature/$ticket/$assessment (exit $status or unfiltered diagnostics)" >&2
    return 1
  fi
  for line in "$@"; do
    grep -Fxq -- "- $line" "$GITHUB_STEP_SUMMARY" || { echo "Missing expected result: $line" >&2; return 1; }
  done
}

check 0 unsigned "$app" unsigned 66 denied 'Code signature: unsigned' 'Apple notarization: unconfirmed' 'Gatekeeper (execute): rejected'
check 0 unsigned "$app" adhoc 66 revoked 'Code signature: ad-hoc' 'Gatekeeper (execute): rejected (revoked)'
check 1 unsigned "$app" developer 0 notarized 'Code signature: valid Developer ID Application'
check 0 signed "$app" developer 66 denied 'Apple notarization: unconfirmed' 'Gatekeeper (execute): rejected'
check 1 signed "$app" broken 66 denied 'Code signature: invalid signature'
check 1 signed "$app" adhoc 66 accepted 'Code signature: ad-hoc'
check 0 notarized "$app" developer 0 notarized 'Apple notarization: confirmed by stapled ticket' 'Gatekeeper (execute): accepted'
check 1 notarized "$app" developer 66 notarized "Apple notarization: confirmed by Gatekeeper's notarized source" 'Stapled ticket: no verified stapled ticket (stapler exit 66)'
check 1 notarized "$app" developer 0 denied 'Apple notarization: confirmed by stapled ticket' 'Gatekeeper (execute): rejected'
check 1 notarized "$app" developer 0 override 'Gatekeeper (execute): assessment unavailable (policy disabled or unknown)'
check 1 notarized "$app" developer 0 error 'Gatekeeper (execute): assessment error (spctl exit 1)'
check 0 observe "$dmg" developer 66 accepted 'Code signature: valid Developer ID Application' 'Apple notarization: unconfirmed' 'Gatekeeper (open): accepted'
echo "macOS trust verifier tests passed"
