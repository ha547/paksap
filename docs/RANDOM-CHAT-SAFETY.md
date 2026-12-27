# Pax app random chat — safety and transport design
Adults only. No advertisements or paid preferences. No raw camera, microphone, audio, image or transcript is accepted by the matchmaking API. The old frame relay returns HTTP 410 for valid sessions. The production feature is hard-disabled until independently validated on-device image and speech moderation, age assurance and report handling are in place.

## Matching
Self-declared man, woman, another gender, or prefer not to say; optional preference: opposite gender first, men only, women only, anyone. Both participants' preferences must permit a match. Prioritize opposite-gender pairs; the default waits 10 seconds before accepting a compatible fallback. No preferential access for payment. Gender is not verified and is not disclosed to peers by the server.

## Lightweight transport
The server only keeps small ephemeral matchmaking entries and bounded SDP/ICE signaling messages, with session expiry, fixed capacity (100) and bounded admission and report maps. Raw media endpoints are removed. No relay fallback is enabled. This is a signaling foundation, not a finished P2P audiovisual client. Direct network paths may fail behind restrictive NAT; bandwidth and quality depend on each device and network. The service still consumes RAM and bandwidth for signaling.

## Required launch gate
Implement and independently evaluate local image/video and speech recognition/classification (including multilingual speech, profanity, threats, hate, grooming, exploitation and graphic content); require opt-in camera and microphone, screen before send and again before playback, fail closed if models are missing, delayed, unsupported or uncertain, suppress bad frames and audio, and require consecutive clean checks before resuming. Client-only screening cannot guarantee compliance by modified clients; independent receiver screening is essential, and age assurance and a staffed reporting process are needed. Do not claim perfect detection. A private on-device inference solution must be tested for safety, accessibility, latency, battery, network quality and device support; neither unmoderated WebRTC nor a fake classifier is a substitute.

Policy forbids minors, sexual content, exploitation, grooming, hate, harassment, threats, graphic violence, obscene language, scams, doxxing, unwanted recordings and evading restrictions. Reports terminate the session; temporary network quarantine is not a verified permanent identity ban or evidence of guilt. The owner must review and validate the policy and moderation escalation before activation.

Production page: /random. Main messaging and existing private calls are unchanged.
