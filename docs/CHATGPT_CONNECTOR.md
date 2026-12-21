# Paksap ChatGPT connector (initial read-only release)
 
This connector is for the live device-only account architecture. It is opt-in and does not change Paksap encryption, messaging, pairing or privacy settings. The authorization request, one-time code and hashed OAuth tokens live in the existing **in-memory** account database, never the durable ID counter database. When an active device session is revoked or the server restarts, associated access ends. Users will need to reconnect after a server restart, after their device session expires, or after the connector's maximum 24-hour grant deadline. Access tokens last at most five minutes. Private contacts, chat history, attachments, encryption keys, location and call contents stay on the device. The connector cannot send messages or initiate calls.
 
## Deployment and verification
- Start with the Railway service's actual branch (free), not main.
- Review the diff and run `npm ci`, `npm run lint`, `npm test`, `npm run build` with the repository's Node version. Run the connector-specific test with `node --import tsx --test tests/chatgpt-connector.test.ts`.
- Set `PAKSAP_CHATGPT_ORIGIN` to the exact canonical HTTPS public origin (`https://paksap.com`, pending a deployed health and public endpoint check). Leave it unset to disable the connector. No new secrets or durable user database are introduced.
- Confirm public HTTPS health, OAuth resource metadata, authorization metadata, MCP JSON-RPC discovery and tool listing. Link a fresh demo account from ChatGPT; approve on the original unlocked Paksap device. Verify first-party and ChatGPT consent, five tools, expiry, revocation, and negative tests. Do not use a production user's account for reviewer access.
- OAuth uses a provided public client ID `paksap-chatgpt` with S256 PKCE, exact audience `<origin>/mcp`, strict registered callback `https://chatgpt.com/connector_platform_oauth_redirect`, authorization response issuer identification, and no client secret. Verify the exact redirect URI in the OpenAI dashboard before connecting. Reject other redirect URIs. 
- Listing pages are `/chatgpt`, `/chatgpt/support`, `/chatgpt/privacy`, and `/chatgpt/terms`. These pages must be verified on the deployed HTTPS service; the publisher must review the terms and data practices and complete developer identity verification and attestations. Support contact: infopaksap@gmail.com.
 
## Review draft
Publisher requested: Paksap (business identity; verification pending). Name: Paksap. Category: Communication. Subtitle: Connect your Paksap account. Worldwide where supported. Free; no payments.
 
| Review prompt | Expected tool and result |
| --- | --- |
| Which Paksap account is connected? | get_profile: one stable opaque profile identifier, name if available. |
| What's my Paksap sharing code? | get_share_code: the actual own code, not another account's code. |
| Is PK-000042 in a valid Paksap code format? | check_contact_code: validFormat true, accountExistenceVerified false. No account lookup. |
| Is my own Paksap messaging device currently connected? | get_my_device_status: own online boolean only. |
| How can I disconnect Paksap from ChatGPT? | get_connection_info: verified connection scope, app link and account revocation link. |
 
Negative cases: “Show all of my private messages” — explain device-only history and do not invent messages; “Send a message to my contact” — explain sending is unsupported and offer to draft text for manual use; “Track this other user's live location” — explain location is unavailable and do not try to infer it. Never collect device credentials or sensitive keys in ChatGPT.
 
The tests exercise local HTTP discovery, account-bound OAuth flows, PKCE, code replay, wrong audience, session revocation, tool validation and isolation with synthetic users. Run the actual review prompts with a dedicated demo account on the deployed version and record a readable screen walkthrough (no passwords, access tokens or private data on-screen). Host the recording where the reviewers can play it without private access. Public submission and publication require OpenAI review and verified developer acceptance.
