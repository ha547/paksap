# Independent Paksap device mode: security and evolution

The main application links to the same-origin standalone `/device-p2p.html` from the landing page, Calls, Contacts and the workspace menu. The independent document has no account, WebSocket, HTTP signaling or TURN client. Its public SHA-256 device ID fingerprints a locally generated ECDSA P-256 key. Offers, answers and restart rounds are signed and bound to both IDs and the session. Media and data use encrypted WebRTC. Optional STUN is address discovery, not a media relay. An offline copy can work where peers can exchange signed invitations and establish a network route.

Contact links carry only a public device fingerprint in a URL fragment. Verify the fingerprint with the intended person over a trusted channel; a link does not itself establish trust or initiate a call. Contact records are local, paginated and migrated atomically without rewriting the existing identity. Independent device IDs are deliberately distinct from account IDs; there is no automatic account/contact synchronization, global lookup, remote ringing, or unattended inbox in this mode. Browser/profile/origin changes can produce different identities. Clearing site data removes the local identity and contacts. The independent mode does not enforce the account's app lock or account-level blocking; it must be used on a trusted, protected device.

## Compatibility and replacement policy

- Keep v1 parsing strict. New versions need an authenticated protocol and algorithm identifier inside every signed envelope; do not reinterpret v1 signatures under a new format or accept silent downgrade. Preserve old identities and records during a migration until verification succeeds.
- Use audited, standardized cryptography and browser/native cryptographic providers, not homegrown primitives. Assess current standards periodically. P-256 is not post-quantum secure; future migration to standardized hybrid/post-quantum authentication and transport requires supported implementations and independent review. Use signed identity-transition records and explicit fingerprint re-verification when old trust cannot safely authorize a transition.
- Maintain recoverable versioned data formats, signed release provenance, reproducible builds, independent security reviews, fuzz/property tests, rollback procedures and device/browser network compatibility testing. Nonextractable browser keys cannot be exported as plaintext recovery keys; future recovery requires a separately reviewed design.
- For a fully distributed online directory or offline presence, define consent, authenticated discovery, anti-Sybil and abuse policies, local resource limits, revocation, partition behavior, relay consent and user-funded bandwidth before implementing. Do not equate a manual invitation exchange with global discovery. No device should relay unrelated peers' traffic without explicit consent.
- No fixed global call/contact count is imposed by the standalone client. Local device storage, bandwidth, CPU, OS browser limits, routing and network policies are finite. NAT/firewall combinations can prevent direct WebRTC; device-to-device communication without a relay cannot be guaranteed for every network. A successful local media test is not an international capacity or availability test. No claim of one trillion simultaneous calls or a 100–200-year guarantee is warranted without supporting evidence. Maintain algorithm agility and periodically revalidate assumptions rather than promise perpetual compatibility or security.

## Peer-operated automatic discovery (v1, opt-in)

The discoverable client is built from the unchanged manual engine, available at
`/device-discovery.html`. Its configurable discovery nodes are ordinary users'
publicly reachable computers, not Paksap hosting or a default external service.
Download `paksap-discovery-node.mjs`, run Node.js 24+, and set
`PAKSAP_DISCOVERY_HOST`, `PAKSAP_DISCOVERY_PORT`, `PAKSAP_TLS_KEY` and
`PAKSAP_TLS_CERT` to host an HTTPS node on equipment you control. HTTP binds
only to loopback. Download both HTML files into the same folder to use the
self-hosted browser application. The main Paksap hosted version only distributes
the static app; it does not provide a discovery node. Use exactly the same node
origin list on participating devices. Identities are stable per browser/origin.

Two deterministic rendezvous-hash owners are selected per device ID from the
configured list. Each user registers short-lived, signed ephemeral ECDH presence
on their own owners. The caller looks up the ID on the target owners, validates
the public key fingerprint and signed presence, and sends a signed, ephemeral
ECDH/HKDF/AES-GCM encrypted signaling envelope. The recipient validates it,
explicitly accepts, and automatically returns a signed encrypted answer. Only
WebRTC direct candidates are accepted, and TURN is not used. Recipient
registrations, tokens and encrypted queues expire; polling acknowledges receipt.
Node operators can see connection metadata and public IDs, and can withhold
messages; the node is not an anonymity service. Explicit local budgets and
rate limits protect device and node resources. The client will not accept
unknown certificates or silently use default discovery services.

This is a federated/sharded, user-operated rendezvous network, **not** a
fully automatic public DHT. A fresh installation cannot discover unknown
nodes without at least a shared bootstrap list. Nodes must be publicly
reachable for worldwide use; restrictive NATs may still block media without
TURN. Nodes do not handle media. Unattended web browser notification/background
ringing is not guaranteed. The configured list must be updated consistently
when adding nodes; no universal registry, Internet-wide membership consensus,
or trillions-user test exists. No fixed global user count is enforced by code;
node capacity must be provisioned and measured and endpoint list size has
practical processing costs. Nodes default to 10,000 local registrations and
can be configured with PAKSAP_DISCOVERY_CAPACITY, subject to real resources.

### Local automatic configuration and signed setup links

The discovery client now stores an explicitly approved network configuration
in its own device's IndexedDB and automatically reconnects when the page
reopens if the user enabled that option. Disabling discovery persists the
opt-out. A Web Lock prevents competing discovery registrations in browser
tabs where supported. A node that serves the browser app identifies itself
in its HTML response, allowing the local client to fill its own origin
without issuing discovery traffic before consent.

A signed setup link includes the sharing device's public ID, public signing
key and canonical HTTPS node list, bound to a limited validity window.
The receiving device verifies the signature and fingerprint locally, fills
the ID and network list, and asks the user to approve any new network;
the device may reconnect automatically on an already approved network.
The URL fragment is removed after parsing and carries no private key,
session token or media candidate. A remote website cannot silently enlist
a user's computer as a public node, and the first reachable user-operated
node is still required. Nodes and client software can self-host the entire
discovery page; the production site serves the static distribution only.

### Embedded account and guest discovery

The regular signed-in workspace and unauthenticated/guest landing page now
share one persistent, same-origin independent document. The UI opens the
automatic device-calling panel instead of replacing the account workspace.
The local identity and previously approved node configuration remain in
IndexedDB. After the account/guest interface is ready, an opted-in network
can automatically resume; unapproved networks are not activated. The
independent UI can explicitly open even before account initialization.
No account ID, credential, private key, call packet or peer address crosses
the host/frame UI bridge. Same-origin and window-source checks restrict
messages to boolean readiness, call state and UI availability. The server
permits same-origin framing only for this specific independent document
(and the pre-existing reels player); other routes remain denied.

Incoming verified device calls produce an in-app notification while the
workspace is idle. Existing regular calls block new independent calls;
app lock pauses the engine, and the independent panel is not dismissed
while an independent call or media action is active. Automatic application
updates are held during active independent calls. Browser background
execution remains subject to OS policies. Account-level discovery and
account IDs are still distinct from the independently generated device IDs;
normal account services continue to use their existing infrastructure.
Worldwide independent discovery still requires a reachable user-operated
node network approved on the device, which is not provisioned by this release.

### Device-aware media quality
The standard account/guest and independent P2P modes use the same six-level adaptive media controller. Camera capture starts within a conservative device budget (RAM/CPU hints, where exposed), with 180p–1080p ceilings and audio priority. Local WebRTC measurements detect encoding/decoding strain, packet loss, and constrained bandwidth, and the receiver can communicate a validated video ceiling over the direct call channel. Quality recovers gradually; older engines fall back to their supported controls. Group mesh capture is bounded based on peer count. These measurements, media encoding/decoding, and adaptation remain on endpoints: no new server media processing, telemetry or TURN relay is introduced. Maximum resolution and worldwide connection availability remain dependent on available hardware, browser and network reachability.
