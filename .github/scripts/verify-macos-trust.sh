#!/bin/bash
# Keep certificate identities and raw Apple diagnostics out of logs.
set +x
set -euo pipefail
export LC_ALL=C
mode=${1:?expected signing mode required}
target=${2:?app or disk image required}
case "$mode" in observe|unsigned|signed|notarized) ;; *) echo "Unknown signing mode" >&2; exit 2 ;; esac
case "$target" in
  *.app)
    [[ -d "$target" ]] || { echo "Missing application bundle" >&2; exit 1; }
    object=Vibisual.app
    verify=(--verify --deep --strict)
    assess=(--type execute)
    ;;
  *.dmg)
    [[ -f "$target" ]] || { echo "Missing disk image" >&2; exit 1; }
    object="DMG container"
    verify=(--verify --strict)
    assess=(--type open --context context:primary-signature)
    ;;
  *) echo "Expected .app or .dmg" >&2; exit 2 ;;
esac
for tool in codesign xcrun spctl; do
  command -v "$tool" >/dev/null || { echo "Missing tool: $tool" >&2; exit 1; }
done
xcrun --find stapler >/dev/null 2>&1 || { echo "Missing stapler" >&2; exit 1; }

# Apple's Developer ID Application requirement (TN3127). Deep verification also checks nested code.
developer_id='anchor apple generic and certificate 1[field.1.2.840.113635.100.6.2.6] exists and certificate leaf[field.1.2.840.113635.100.6.1.13] exists'
if metadata=$(codesign --display --verbose=2 "$target" 2>&1); then
  if ! codesign "${verify[@]}" "$target" >/dev/null 2>&1; then
    signature="invalid signature"
    if [[ "$metadata" == *"Signature=adhoc"* ]]; then signature="ad-hoc (integrity check failed)"; fi
  elif codesign --verify -R "=$developer_id" "$target" >/dev/null 2>&1; then
    signature="valid Developer ID Application"
  elif [[ "$metadata" == *"Signature=adhoc"* ]]; then
    signature="ad-hoc"
  else
    signature="valid signature, Developer ID Application requirement unmet"
  fi
elif [[ "$metadata" == *"code object is not signed at all"* ]]; then
  signature="unsigned"
else
  signature="unable to inspect signature"
fi

ticket_status=0
xcrun stapler validate "$target" >/dev/null 2>&1 || ticket_status=$?
if [[ "$ticket_status" == 0 ]]; then
  ticket="valid stapled ticket"
else
  ticket="no verified stapled ticket (stapler exit $ticket_status)"
fi

# Gatekeeper can report a revocation outside its usual policy-denial exit code (3).
assessment_status=0
assessment=$(spctl --assess "${assess[@]}" --ignore-cache --no-cache --verbose=4 "$target" 2>&1) || assessment_status=$?
if ! policy=$(spctl --status 2>/dev/null) || [[ "$policy" != "assessments enabled" || "$assessment" == *"override=security disabled"* ]]; then
  gatekeeper="assessment unavailable (policy disabled or unknown)"
elif [[ "$assessment_status" == 0 ]]; then
  gatekeeper="accepted"
elif [[ "$assessment" == *"revoked"* ]]; then
  gatekeeper="rejected (revoked)"
elif [[ "$assessment_status" == 3 ]]; then
  gatekeeper="rejected"
else
  gatekeeper="assessment error (spctl exit $assessment_status)"
fi

notarization="unconfirmed"
if [[ "$ticket_status" == 0 ]]; then
  notarization="confirmed by stapled ticket"
elif [[ "$gatekeeper" == "accepted" && "$assessment"$'\n' == *$'\nsource=Notarized Developer ID\n'* ]]; then
  notarization="confirmed by Gatekeeper's notarized source"
fi

{
  echo "### $object ($(uname -m), requested mode: $mode)"
  echo
  echo "- Code signature: $signature"
  echo "- Apple notarization: $notarization"
  echo "- Stapled ticket: $ticket"
  echo "- Gatekeeper (${assess[1]}): $gatekeeper"
} | tee -a "${GITHUB_STEP_SUMMARY:-/dev/null}"

if [[ "$signature" == "unable to inspect signature" ]]; then exit 1; fi
if [[ "$mode" == unsigned && "$signature" != unsigned && "$signature" != ad-hoc* ]]; then
  echo "::error::Unexpected signature for a build without a signing identity"
  exit 1
fi
if [[ "$mode" == signed || "$mode" == notarized ]]; then
  [[ "$signature" == "valid Developer ID Application" ]] || { echo "::error::Developer ID Application signature required"; exit 1; }
fi
if [[ "$mode" == notarized ]]; then
  [[ "$ticket_status" == 0 && "$gatekeeper" == accepted ]] || { echo "::error::Valid stapled ticket and Gatekeeper acceptance required"; exit 1; }
fi
