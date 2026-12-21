# PAKSAP Windows desktop client

This WPF + WebView2 desktop client opens the deployed PAKSAP web application in a dedicated Windows window. It preserves the application's same-origin HTTPS API and WebSocket signaling model instead of introducing a second, divergent desktop backend.

## Build

```powershell
dotnet publish windows/Paksap.Desktop/Paksap.Desktop.csproj --configuration Release --runtime win-x64 --self-contained true -p:PublishSingleFile=true -p:IncludeNativeLibrariesForSelfExtract=true --output windows/publish
```

The Windows CI workflow builds and uploads this client. The Microsoft Edge WebView2 Evergreen Runtime must be present on the target Windows machine; it is preinstalled on most current Windows 10/11 systems. The first launch opens https://paksap.com. Existing installations at the previous address retain that origin until the user explicitly switches after saving and verifying an encrypted backup. Restore the backup at paksap.com. Recover previous local data remains available without deleting either local vault. The app limits navigation to its active PAKSAP origin. The address is stored in the current Windows user's LocalAppData settings. The window has no browser address bar or extra Quit button. Settings → Application Management → Uninstall from this device opens the portable app’s folder and closes PAKSAP after confirmation; remove the extracted application files in File Explorer.

Camera and microphone permissions are individually confirmed in the native shell before WebView2 grants them. This is an unsigned client build; code signing and installer distribution remain release tasks.

## Deployment dependency

This client is a desktop shell, not a self-hosting server. It requires the PAKSAP web/signaling service to be deployed and reachable. Do not distribute it until the production URL, WebRTC TURN configuration, Firebase auth redirect behavior, and camera/microphone permissions have been smoke-tested.
