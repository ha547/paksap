#!/usr/bin/env bash
# CI-only; secrets are held by the app owner and never committed.
set -euo pipefail
umask 077
: "${GITHUB_OUTPUT:?}"
if [[ -z "${IOS_CERTIFICATE_B64:-}${IOS_CERTIFICATE_PASSWORD:-}${IOS_PROFILE_B64:-}${IOS_TEAM_ID:-}" ]]; then
  echo 'No Apple signing credentials configured. Only unsigned inspection and simulator builds are available.'
  echo 'ready=false' >> "$GITHUB_OUTPUT"
  exit 0
fi
if [[ -z "${IOS_CERTIFICATE_B64:-}" || -z "${IOS_CERTIFICATE_PASSWORD:-}" || -z "${IOS_PROFILE_B64:-}" || ! "${IOS_TEAM_ID:-}" =~ ^[A-Z0-9]{10}$ ]]; then
  echo 'Incomplete iOS production signing configuration.' >&2
  exit 1
fi
: "${RUNNER_TEMP:?}"
tmp="$(mktemp -d "$RUNNER_TEMP/paksap-ios.XXXXXX")"
keychain="$tmp/signing.keychain-db"
profile_dest=''
cleanup(){
  [[ -z "$profile_dest" ]] || rm -f "$profile_dest"
  security delete-keychain "$keychain" 2>/dev/null || true
  rm -rf "$tmp"
}
trap cleanup EXIT
printf '%s' "$IOS_CERTIFICATE_B64" | base64 -D > "$tmp/cert.p12"
printf '%s' "$IOS_PROFILE_B64" | base64 -D > "$tmp/profile.mobileprovision"
security cms -D -i "$tmp/profile.mobileprovision" > "$tmp/profile.plist"
profile_id="$(/usr/libexec/PlistBuddy -c 'Print :UUID' "$tmp/profile.plist")"
profile_name="$(/usr/libexec/PlistBuddy -c 'Print :Name' "$tmp/profile.plist")"
app_id="$(/usr/libexec/PlistBuddy -c 'Print :Entitlements:application-identifier' "$tmp/profile.plist")"
[[ "$profile_id" =~ ^[0-9A-Fa-f-]{36}$ && "$app_id" == "$IOS_TEAM_ID.com.paksap.app" ]] || { echo 'Provisioning profile is not for the PAKSAP bundle and team.' >&2; exit 1; }
python3 - "$tmp/profile.plist" <<'PY'
import datetime,plistlib,sys
with open(sys.argv[1],'rb') as f: p=plistlib.load(f)
assert p['ExpirationDate']>datetime.datetime.now(datetime.timezone.utc).replace(tzinfo=None), 'Expired provisioning profile'
assert not p.get('ProvisionedDevices') and not p.get('ProvisionsAllDevices'), 'An App Store distribution profile is required'
assert not p.get('Entitlements',{}).get('get-task-allow'), 'Development provisioning profiles are not valid'
PY
keypass="$(openssl rand -hex 32)"
echo "::add-mask::$keypass"
security create-keychain -p "$keypass" "$keychain"
security set-keychain-settings -lut 1800 "$keychain"
security unlock-keychain -p "$keypass" "$keychain"
security import "$tmp/cert.p12" -k "$keychain" -P "$IOS_CERTIFICATE_PASSWORD" -T /usr/bin/codesign
security set-key-partition-list -S apple-tool:,apple:,codesign: -s -k "$keypass" "$keychain" >/dev/null
security list-keychains -d user -s "$keychain"
security find-identity -v -p codesigning "$keychain" | grep -F 'Apple Distribution:'
mkdir -p "$HOME/Library/MobileDevice/Provisioning Profiles"
profile_dest="$HOME/Library/MobileDevice/Provisioning Profiles/$profile_id.mobileprovision"
cp "$tmp/profile.mobileprovision" "$profile_dest"
build=$((100000 + GITHUB_RUN_NUMBER))
xcodebuild -project ios/App/App.xcodeproj -scheme App -destination 'generic/platform=iOS' -configuration Release -archivePath "$tmp/PAKSAP.xcarchive" CODE_SIGN_STYLE=Manual DEVELOPMENT_TEAM="$IOS_TEAM_ID" CODE_SIGN_IDENTITY="Apple Distribution" PROVISIONING_PROFILE_SPECIFIER="$profile_name" CURRENT_PROJECT_VERSION="$build" MARKETING_VERSION=2.8 archive
python3 - "$tmp/ExportOptions.plist" "$IOS_TEAM_ID" "$profile_name" <<'PY'
import plistlib,sys
with open(sys.argv[1],'wb') as f: plistlib.dump({'method':'app-store-connect','signingStyle':'manual','teamID':sys.argv[2],'provisioningProfiles':{'com.paksap.app':sys.argv[3]},'destination':'export'},f)
PY
xcodebuild -exportArchive -archivePath "$tmp/PAKSAP.xcarchive" -exportPath "$tmp/export" -exportOptionsPlist "$tmp/ExportOptions.plist"
mkdir -p release-ios
ipa="$(find "$tmp/export" -maxdepth 1 -name '*.ipa' -type f -print -quit)"
[[ -n "$ipa" ]]
cp "$ipa" release-ios/PAKSAP-iOS.ipa
unzip -tq release-ios/PAKSAP-iOS.ipa
mkdir "$tmp/verify"
unzip -q release-ios/PAKSAP-iOS.ipa -d "$tmp/verify"
app="$(find "$tmp/verify/Payload" -maxdepth 1 -name '*.app' -type d -print -quit)"
codesign --verify --deep --strict "$app"
test -f "$app/public/index.html"
[[ "$(/usr/libexec/PlistBuddy -c 'Print :CFBundleIdentifier' "$app/Info.plist")" == com.paksap.app ]]
[[ "$(/usr/libexec/PlistBuddy -c 'Print :CFBundleVersion' "$app/Info.plist")" == "$build" ]]
echo 'ready=true' >> "$GITHUB_OUTPUT"
