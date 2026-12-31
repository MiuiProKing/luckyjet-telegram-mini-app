# Lucky Jet 2.9 · Web Mini App

Mobile browser port of the Lucky Jet iPhone UI. The pilot asset and navigation are preserved; this is not the native Swift/TDLib binary.
- User-owned Telegram account: MTProto via teleproto 1.237.0, API ID/hash from my.telegram.org, number/code/2FA via in-page controls. In-memory session only; no bot token, no credentials published or sent to a project server. Can load all dialogs, archive, group/channel histories, send text, voice/audio and photos where browser codecs support them. Folders and chat filters.
- Gemini user API key stays in memory. Optional Google Search. Camera preview after native permissions; an image from the enabled camera is sent only on a question, when the user enables that checkbox. Microphone voice recordings are sent to Gemini for transcription, never automatically executed until reviewed by the owner.
- Attachments up to 5 and 10 MB, opt-in per request. Music from the owner's local files. No bundled music.
- Automatic replies to a selected personal chat only, on new text after the recipient explicitly opts in using /ai_on after receiving the disclosure. /ai_off or leaving foreground disables. Chat messages are not provided to general AI.
- LIVE reads the same-origin existing public statistics page. Historical estimates do not guarantee future results.

Install dependencies and reproduce: npm ci && npm run build. Deploy contents of dist under /lucky-jet-miniapp-v29/ in the existing Pages repository; LIVE expects ../flight-live-supabase/. Telegram Mini App camera/microphone permissions, actual account auth, and media codec support vary by WebView. This implementation does not duplicate every native Telegram or iOS feature.
