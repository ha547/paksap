# Receiving a text with Paksap closed

Sign in or use a guest ID, add the other person as a contact and choose **Settings → Notifications → Enable** on each device. Use Pause to stop. The device must first finish registration while it is online.

| Device | What stays active |
| --- | --- |
| Supported browsers and installed web apps | The browser's push service can wake the service worker after the tab closes. Use HTTPS. |
| iPhone and iPad | On iOS or iPadOS 16.4 or later, add the website to the Home Screen and enable notifications from that icon. The separate native simulator build has no APNs integration. |
| Android APK | The updated APK runs a foreground service with an ongoing notification. It connects directly to the official Paksap host with a temporary receive-only ticket. The OS can stop the service. Reopen Paksap if the notification disappears. |
| Windows desktop | Enable notifications and close to the tray. Use the tray to open Paksap or quit. Quitting exits the receiver. |

## Delivery and privacy

- Only registered routes for approved contacts receive background texts. A mute prevents background text pushes. Blocking or revocation stops further routing. Existing provider requests may already be in flight.
- Web Push sends an encrypted envelope through the browser vendor's push service. Alerts contain no sender name or message preview. The browser vendor can observe routing and timing. In counter-only mode the server holds routing records, session state and the Web Push signing key in RAM. Reopen each app after a server restart. Use one signaling instance unless routing is coordinated.
- The sender retains the pending message until an authenticated recipient receipt. The service worker and Android receiver cannot decrypt or acknowledge it. The unlocked app checks the owner, contact, signature and expiry before importing it into encrypted history. Receipt delivery can wait for reconnection.
- Web Push accepts text packets up to 3,800 bytes including encryption and metadata. A larger packet triggers a generic alert. Voice notes, files and other content may need both peers online. Group synchronization and edits use their existing transport.
- Each staging inbox holds at most 256 envelopes. New pushes expire after at most 24 hours or earlier for a disappearing message. Expired items are ignored and cleaned on access. The server limits bursts per receiving session and suppresses duplicate pushes. Sleep, power management, revoked permission, storage pressure, connectivity and provider availability can all delay delivery.

## Checks

Run `npm ci`, `npm run lint`, `npm test` and `npm run build`. Then run `npm run test:background` with `CHROME_BIN` pointing to a Chromium executable. The test uses synthetic accounts, simulated notification consent and a local stand-in for the browser push provider. It sends through the real composer and WebSocket server, closes both app pages, injects the encrypted request into Chromium and checks that each recipient can read the text offline. The suite also checks a receive-only socket, mutes, revocation, recipient mismatch and expiry.

Before release, exercise actual provider delivery, Android lock-screen behavior and Windows tray reopening. Verify privacy, retry, notification tap, restart, sign-out and account switching with separate test devices and non-sensitive messages.
