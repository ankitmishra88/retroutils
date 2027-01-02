# RetroUtils

[Voice Rooms](https://gurumitra.com/) · [Image converter](https://gurumitra.com/#converter) · [Background remover](https://gurumitra.com/#background-remover) · [Video & audio](https://gurumitra.com/#youtube) · [Quick Share](https://gurumitra.com/#share) · [Deployment runs](https://github.com/ankitmishra88/retroutils/actions/workflows/pages.yml)

Convert, resize, compress, and remove image backgrounds in the browser. Quick Share sends originals directly to one person. The homepage lists live public voice rooms, with private invitations and in-room chat also available. RetroUtils is a static React and TypeScript application built with Vite and Tailwind CSS. A Web Worker handles image decoding, resizing, encoding, previews, EXIF handling, and ZIP creation. It loads WebAssembly codecs on demand.

## Convert an image

1. Open [Converter](https://gurumitra.com/#converter). Drop files on the page, paste an image, or use **Choose images**. A quick conversion such as **HEIC → JPG** preselects the output format.
2. Select a format. Adjust quality or compression when available. Enable **Resize images** to specify the width or height in pixels. With the lock on, the last dimension you edit applies to the batch and the other dimension is calculated per image.
3. Leave **Remove EXIF metadata** checked to omit the original camera and location details.
4. Convert, select **Compare** to review the before and after images, then save individual results or download the ZIP. Conflicting filenames are numbered. Files that fail are identified separately and never replace successful results.
5. **Reset** restores the settings and keeps the originals. **Clear all** cancels ongoing work and releases the queue. Changing conversion settings discards the current results, so save any copies you want to keep first.

## Remove a background

1. Open **Background remover** and add a single image or batch. Switching tools keeps your source files and resets export settings. Save any previous results first.
2. Leave **Transparent** selected for a PNG cutout. Choose a preset or use the eyedropper to pick a custom background color. JPG becomes available with a solid background.
3. Choose **Remove background**. Compare the original and result. Changing color, size, compression, or format reuses the current subject mask when you select **Apply changes**. Changing **Fast mode** recomputes the mask.
4. Download a file with the `-cutout` suffix or save the batch as a ZIP. **Clear all** stops the worker and releases the images, masks, and model session.

The first removal loads about 59 MB of assets before HTTP compression. The model and runtime are served by the app itself and can be cached by the browser. Standard conversions never request them. A single-threaded WebAssembly session runs inside the conversion worker without an inference service. The full-detail mask uses a 1024 × 1024 input. **Fast mode** uses 640 × 640 for lower memory use. Both preserve the source dimensions unless you choose to resize or export an icon.

Use a photo with one clear subject. Fine hair, glass, shadows, busy scenes, and subjects that blend into the background can leave gaps or halos. Review the preview before downloading. On memory-constrained devices, try Fast mode. The model is [IS-Net](https://github.com/xuebinqin/DIS) with [quantized weights, attribution, and license details](src/assets/NOTICE.md), run using ONNX Runtime Web. The model file is included in this repository.

## Download your YouTube uploads and convert local media

1. Open [Video & audio](https://gurumitra.com/#youtube). For one of your own uploads, paste its video or Shorts URL and select **Open Studio**. The link opens the video's details in YouTube Studio. You can also leave the field empty to open the dashboard.
2. Sign into the channel that owns the upload. In Studio, use **Content → ⋮ → Download** as described in [YouTube's instructions](https://support.google.com/youtube/answer/56100). You can also use a file from [Google Takeout](https://takeout.google.com/) after extracting it.
3. Drop the saved file onto the tool or use **Choose file**. If you already have a video or audio file, start here. The tool accepts MP4, M4V, MOV, WebM, MKV, AVI, MP3, M4A, WAV, AAC, OGG, Opus and FLAC. Codec compatibility and previews vary.
4. Select **Audio** for MP3, M4A, WAV or FLAC. MP3 and M4A offer 128, 192, 256 and 320 kbps. Select **Video** for MP4, MOV or MKV with H.264 and AAC, or WebM with VP9 and Opus. Pick a quality and optionally limit the shorter side to 1080, 720, 480 or 360 pixels. Silent videos stay silent.
5. Select **Convert**, keep the tab open, then **Download**. Save each result before changing settings, replacing the file or leaving the tool. You can cancel and retry with the original file.

The URL field only prepares a Studio link from the video ID. YouTube handles the download. RetroUtils does not fetch arbitrary watch links, request Google credentials or contact YouTube while you type. The encoder loads from this site on first use. A dedicated worker reads the selected file on demand and holds the output in memory. Very large files can exhaust browser memory, particularly on phones. Video re-encoding can take several minutes. The tool exports the first video and audio tracks as applicable and omits subtitles, chapters and source metadata.

Run `npm run test:e2e -- tests/media.spec.ts` to generate a local test clip, verify Studio routing and privacy, download all eight formats, inspect their streams and decode the results. The suite also checks cancellation, invalid files and silent videos.

## Share photos and videos privately

1. Open [Quick Share](https://gurumitra.com/#share), select images or videos, and choose **Create private link**. The sharing queue is separate from the converter. Files are sent unchanged, including EXIF or location information. To strip EXIF from a photo, convert it first and select the downloaded copy.
2. Share the complete link in a private conversation or let your peer scan the QR code. Treat both like a password. Anyone with the link can request a connection. **Revoke link** ends the invitation immediately.
3. Your peer opens the link and selects **Request files**. Check the six-digit code with them over a trusted chat or call. Approve only if the codes match. You have ten minutes from link creation to approve. Declining closes the session.
4. Your peer reviews the file count and total size and selects **Receive files** within two minutes. Leave both tabs open and devices awake during transfer. The recipient must save the files before closing the page or clearing the list. Saved copies cannot be revoked.

**Storage and network privacy.** GitHub Pages serves the app. RetroUtils has no media storage service or offline inbox. Creating or requesting a link contacts [PeerJS Cloud](https://peerjs.com/docs/) for connection setup. Google STUN helps the browsers find a network path. These services can see connection information such as IP addresses. A peer can also learn your IP address. The app supplies no filenames, file bytes or invitation key to these services. Your messaging app, browser history or clipboard may keep a copy of a shared link.

**Direct transfers.** A random 256-bit key is in the [URL fragment](https://developer.mozilla.org/en-US/docs/Web/URI/Reference/Fragment). Only its SHA-256 digest identifies the sender to the pairing service. Once the invitation is authenticated the browsers disconnect from signaling. Files use an ordered [WebRTC data channel](https://developer.mozilla.org/en-US/docs/Web/API/WebRTC_API/Using_data_channels) with no TURN relay. In addition to WebRTC transport encryption, Web Crypto uses HKDF with fresh randomness from both browsers and separate AES-GCM keys and counters for each direction. Neither filenames nor contents are sent before both approvals. The recipient acknowledges blocks as they arrive, and the sender reports completion after the last acknowledgement.

**Limits.** Use HTTPS or localhost in a browser with WebRTC and Web Crypto. Direct connections can fail due to browser privacy settings, firewalls or network configuration. Try another browser such as Chrome or Firefox, a different network, and a fresh link. A lost connection or a stalled block can end the transfer. Browser memory and temporary storage limit how much data can be received together. Split large batches as needed. Supported [file extensions](src/share/media.ts) include HEIC, JPG, PNG, MP4, MOV and WebM. Preview support depends on the device. SVG and active document types are excluded. The app checks names and sizes and does not scan the contents for malware. Accept files only from people you trust.

## Voice Rooms and chat

1. Open [Voice Rooms](https://gurumitra.com/). The homepage lists live public rooms, newest first. Each row shows how many people are in the room and how many of the nine seats are taken. Choose **Join** to enter as a listener.
2. To host, enter an optional room name of up to 20 characters and choose **Create room**. A blank title gets a random lounge name independent of your profile. Rooms are public by default. Turn on **Private room** before creating a room to keep it off the homepage. A private room only accepts guests who have the invitation. Anyone who receives the link can forward it.
3. Select **Invite** to copy a link or show a QR code. The address in the host’s browser is the homepage. Use the invitation to bring someone to that specific room. Guests choose **Join room** from the invitation screen.
4. The host takes the top center seat. Opening a room turns on the host microphone with browser permission. If access is blocked, the room still opens and **Unmute** lets you retry. Guests can tap a seat in either row of four and allow microphone access to speak. The host’s browser resolves competing requests. A green ring shows who is speaking. Tap your own seat to **Mute**, **Unmute** or **Leave seat**. Leaving your seat stops microphone capture and keeps you in the room. Tap another empty seat and confirm **Switch seat** to move without changing your mic state. Only the host can use the top seat. The speaker button controls what you hear. If playback is paused, choose **Enable audio**.
5. The room opens with just the stage and controls. Select **Chat** to open or hide the conversation. Listeners and speakers can send plain text using Enter or the send button. A badge shows unread messages. Messages are visible to everyone currently in the room. Guests receive no earlier messages when they join. Each tab keeps the last 150 messages in memory, with a 500-character limit per message and short burst protection.
6. **Lock room** hides a public listing and blocks new joins, including invitations. Unlocking a public room lists it again. Lock before removing someone to prevent them from immediately rejoining. The host manages seats, admissions and removal. To rename a room, the current host selects the pencil beside the room title and chooses **Save name**. The new name appears for participants and on the public listing. A locked room stays hidden until unlocked. Private room names stay out of the directory. Renaming preserves the invitation and the original start time.
7. **Exit** disconnects your microphone and takes you straight back to the homepage. When the host leaves or closes their tab, the earliest remaining participant becomes host, even if they are a listener. The successor moves into the top center seat, freeing their previous seat if they had one. Other seats, mute states, the invitation, title, mode, privacy and lock stay the same. It can take a few seconds to detect a disconnect and resume accepting new joins.
8. To disconnect everyone, the current host can open **People in room**, choose **End room** and confirm. The room also closes when the last person leaves. Keep at least one participant connected and awake. There is no persistent server running an empty room.

### Midi fun room

**Chill Room** is the default. Choose **Midi fun room** when creating or editing a room, or use the mode selector beside **Speakers** while hosting. Switching modes keeps the call, seat assignments, microphones and chat intact.

- The first guest seat becomes **OnBoard**. If someone is already there, they gain piano controls. A guest can take an empty OnBoard seat without microphone access and use **Unmute** later. A seated guest can tap **OnBoard** and choose **Switch seat**.
- Only the host and the OnBoard guest can play and scroll the 88-key piano. Tap or hold keys, or use the computer keyboard shortcuts from C4 to C6. Everyone can follow the highlighted keys and note names. Purple marks the host, teal marks OnBoard and a split key shows both playing together.
- The piano uses the available screen width and fits whole keys. On phones, the room opens in landscape along the long edge of the screen, even with rotation locked. If you hold your phone upright, tap the rotate button beside your profile to switch between portrait and landscape. This only changes your view.
- Swipe along the keys, use a horizontal trackpad gesture or drag the slider to move the keyboard for the whole room. The arrows move one octave. **C4** returns to the middle. Smaller screens follow notes played on wider screens. Use the slider to scroll silently.
- Each browser synthesizes the sound locally with Web Audio. The host checks the sender against the current seat assignment and forwards held keys and keyboard position over the existing WebRTC connections. Piano audio is independent of microphone mute. Use the speaker button to silence local playback of voices and piano.
- To pass the keyboard to someone else, the OnBoard player can move or leave their seat. Switching to Chill Room stops the piano for everyone. No notes are saved.

### My room

Each browser profile has one saved room. Creating it replaces the creation form with **My room**. **Open my room** uses your saved name, mode, public or private visibility, and lock setting. Use the pencil to edit these settings between conversations. Changes you make to your own room’s name, mode or lock while hosting are saved immediately. Joining another room or taking over as its host leaves your settings alone.

**Rejoin room** appears when other participants could still be talking. The browser keeps the invitation locally to reconnect under the current host. Locking still prevents new joins. If that conversation has gone away, the browser checks again before offering to open the saved room with a fresh invitation. A closed conversation’s link cannot be used to enter a new one. Opening a fresh room requests microphone access. Joining, rejoining or taking over from a departing host never turns on a muted microphone automatically. Audio, seat assignments and chat history are never saved with your settings.

### Profiles on this device

Select the pencil beside **Join as** on the homepage or invitation screen. Set a display name, add a photo, zoom and drag to crop, then choose **Save profile**. You can also edit your profile from the controls in a room. The name and photo update in the speaker seats, listener list, people panel and chat. The converter’s local worker reads the original, including HEIC. Only a small 96 × 96 JPEG thumbnail is saved and shared.

The site creates a random ID for this browser profile. No hardware ID, sign-in or server database is involved. Local storage holds the ID, nickname, avatar and optional thumbnail. A separate identifier derived for each invitation lets that room recognize a returning participant. The room host sees a room-specific token over the encrypted channel. Other participants receive the corresponding member number. **People in room** shows a short suffix to distinguish matching names. Recent member numbers transfer to the next host. Rejoining starts in the audience with the microphone off. A device profile can be in one active room at a time, including as a listener.

All tabs and windows using the same browser profile share one room slot. Creating a room and joining one through an invite or the public list all use that slot. Leaving, closing the tab, ending the room or a failed connection releases it. Leaving frees your slot even when the next host keeps the conversation going. The browser uses Web Locks where available and checks other open tabs with BroadcastChannel as a fallback. This is local coordination and does not link separate browsers, private sessions or devices.

Display names, photos and short numbers are not proof of identity. Use a nickname and avoid personal photos if you prefer anonymity. People can recognize your chosen name and photo across rooms. The directory does not receive profile information. A name you type into the public room title is visible to everyone.

Anyone using this browser profile can use the saved identity. To start fresh, leave the room and choose **Edit profile → Reset profile**. Resetting replaces the stored ID, name and thumbnail and removes the saved room and rejoin link. It cannot erase copies other participants already received. A different browser, a different device or clearing site data starts a new identity. Private browsing may discard the profile when the private session ends. If site storage is blocked, the app offers a temporary profile.

### Room networking

**Public discovery.** GitHub Pages serves static files. The homepage uses the public Nostr relays at `relay.primal.net` and `nos.lol` for [ephemeral events](https://github.com/nostr-protocol/nips/blob/master/01.md) of kind 26234. The creator of a public room generates a fresh signing key in the browser for that listing. Its public key is the public invitation code. The host announces the room title, mode, start time and counts when asked, on changes and every 30 seconds. Listings expire after about 90 seconds without updates. The current host shares the temporary listing key with the next host over their encrypted connection so the same listing can continue. Locking, ending the room or the last participant leaving sends a withdrawal. Interrupted connections or suspended tabs may leave a stale listing until it expires. Relay outages or filtering may affect discovery. Use **Invite** if a listing is unavailable.

**Privacy.** Public listings can be read and copied by anyone, including relay operators. Avoid personal information in public room names. Browsing the homepage connects to the relays, which can see network addresses. Private room names and invitation keys, audio and chat never go into the directory. A private invitation contains a random key in the URL fragment. Treat it like a password. RetroUtils has no user accounts, server-side chat history or recording. Nicknames cannot hide your voice or network address. Participants may save messages, record audio or forward invitations.

**Connections.** PeerJS Cloud helps browsers pair and Google STUN helps them discover network addresses. Participants may see each other’s network addresses. Chat, profile updates and handoff messages travel directly between participants over encrypted connections. Guest-to-guest connections are ready for handoff but carry no voice while both participants are guests.

**Backup pairing.** Public and private rooms listen on a separate invitation-derived topic on the two Nostr relays. If PeerJS is unavailable to either side, browsers exchange encrypted setup messages via ephemeral events of kind 26235. The app accepts these events for 45 seconds. A host relying on this path waits for a relay to acknowledge a write before opening the room. Connection descriptions use pairwise NIP-44 encryption with temporary keys. Relays can observe IP addresses, topic identifiers and timing. Private links, profile details, voice and chat stay out of these messages. If neither service is available, retry opening the room once connectivity returns. Saved settings remain in the browser. A direct WebRTC path between browsers is still required.

**Host audio forwarding.** Each unmuted guest sends their microphone to the host once. The host mixes the active microphones, including their own when speaking, and sends each guest one stream that excludes that guest’s voice. No stream is sent to a guest when there are no other speakers. The host can forward voice without granting microphone access. Mute silences your own contribution. The speaker button only changes local playback, so turning it off as host leaves everyone else’s audio intact.

**Voice quality and bandwidth.** WebRTC negotiates audio using browser defaults. RetroUtils leaves the audio bitrate, channel count and handling of quiet pauses to the browser. The host receives a stream per active guest speaker and uploads up to one mix per guest. Guests receive at most one voice stream and send at most one. Packet headers, chat and connection traffic add to network usage. A larger audience requires more host upload bandwidth and processing power.

**Handoff.** The current host admits new arrivals and shares an ordered participant list. Each browser keeps a copy of the seating plan and lock state. If the host disconnects, the next person takes over mixing and forwarding. Guests switch their microphone to the new host. Audio can pause during the switch. A temporary pairing outage can delay new joins. The nine-seat release uses a separate directory and pairing addresses because older clients cannot display the new host seat. To move an older room to this release, finish the call, refresh all tabs and share a fresh invite. Saved profiles and room preferences carry over.

**Limits.** HTTPS or localhost, WebRTC and Web Audio are required. This design suits small groups. RetroUtils has no TURN server to relay audio if a direct connection to the host fails. Restrictive networks, suspended mobile tabs or simultaneous disconnects can interrupt handoff, split a group or prevent the public listing from transferring. Use headphones to reduce echo.

## Format support

The same ten formats can be selected as destinations for any supported still image, including when resizing within a format. Files are identified by their contents. A container can contain codecs or features that a particular decoder cannot read.

| Input | Output | Details |
| --- | --- | --- |
| HEIC, HEIF | HEIC | Uses the native decoder when available, then heifer-js and a libheif fallback. Local HEVC encoding uses elheif at fixed compression. |
| JPG, JPEG | JPG | Adjustable quality. Transparent regions become white. |
| PNG | PNG | Lossless. Fast uses the browser encoder. Balanced and High use PNG scanline filters and adjustable DEFLATE effort. |
| WebP | WebP | Adjustable quality. Uses WebAssembly when native encoding is unavailable. |
| AVIF | AVIF | Native decoding and WebAssembly encoding with adjustable quality. |
| BMP | BMP | Exports a 32-bit bitmap with explicit alpha masks. Some older viewers ignore alpha. |
| GIF | GIF | First frame only. Adjustable palette of up to 256 colors with binary transparency. |
| TIFF, TIF | TIFF | First page only. Exports uncompressed RGBA. Uncommon compression and planar layouts may be unsupported. |
| ICO | ICO | Reads the largest entry. Exports one PNG-backed icon, scaled proportionally to fit within 256 × 256 pixels. |
| SVG | SVG | Renders static, self-contained SVGs using resvg in WebAssembly. Text uses a bundled fallback font. SVG output wraps a PNG without tracing vectors. |

**Image fidelity.** The pipeline creates still images using an 8-bit browser canvas. It applies orientation to the pixels. Browser color management and HDR tone mapping can affect brightness and color. Original RAW data, depth maps, Live Photo video, multi-frame animation, ICC profiles, and editable SVG structure are not retained. Preview images are scaled to at most 960 pixels on the longest edge. Output sizes depend on the codec and source, and can increase.

## Privacy and resource use

- The browser requests the app, fonts, lazily loaded codecs, and optional segmentation model from the same static site. Conversion and background removal make no requests containing image data, filenames, EXIF, or conversion results. The Voice Rooms homepage contacts public directory relays. Only joining or hosting a room or using Quick Share sets up peer connections. No account, server-side conversion, analytics, external font service, or API key is needed.
- Local storage holds your theme, voice profile, room settings and any pending rejoin link. Converter files and previews stay in the browser session. Downloaded copies remain on the device.
- By default the source EXIF is discarded. Opting in to preservation can copy GPS coordinates, dates, camera details, and other standard tags into JPG, PNG, WebP, HEIC, AVIF, or TIFF. The metadata writer updates dimensions and normalizes orientation. It omits obsolete thumbnails, private MakerNotes, and XMP. A warning identifies failed or unsupported metadata transfers.
- Work runs sequentially to avoid decoding an entire batch simultaneously. Browser memory, canvas dimensions, and codec support set practical limits. Classic ZIP archives support up to 65,535 entries and less than 4 GiB. If an archive is too large, download the individual images or split the batch.
- Use a current browser with module workers, WebAssembly, OffscreenCanvas, createImageBitmap, and DecompressionStream. Keep the tab open during processing. Large AVIF, HEIC, or high-compression PNG jobs may take time. The first use of a codec needs access to the static assets.

## Local setup

Install Node.js 24 with npm, then run the following commands.

```sh
git clone https://github.com/ankitmishra88/retroutils.git
cd retroutils
npm ci
npm run dev
```

Open the printed URL, normally [localhost:5173](http://localhost:5173/). To preview the optimized bundle, run these commands.

```sh
npm run build
npm run preview
```

Serve the output over HTTP or HTTPS. Opening the HTML directly from disk prevents the module worker from loading.

## Test

```sh
npm test
npx playwright install chromium firefox webkit
npm run test:e2e
```

Vitest covers image headers, alpha, PNG checksums, EXIF, TIFF orientation, resizing, and filename collisions. Playwright exercises all 100 source and destination pairs in Chromium, Firefox, and WebKit. The suite downloads ZIPs and decodes the contents to check dimensions, sampled colors, and transparency. It also checks drag and drop, errors, phone layout, resets, theme persistence, quick conversions, metadata, comparison previews, and quality changes. Background tests check transparent and opaque output, recoloring, lazy loading, batch exports, and model download failures. Firefox uses a disposable test profile configured to save WebP and AVIF downloads instead of also opening them in its viewer.

Quick Share tests cover invitation handling, encrypted messages, rejected requests, expiry, revocation, and byte-for-byte downloads. By default Playwright handles the pairing messages locally and the browsers open real WebRTC data channels. The WebKit project pairs with Chromium because some WebKit installations provide only local addresses. Set `SAME_ENGINE=1` to test two WebKit contexts. To check the public pairing service and a sample WebM, use a synthetic video and run the following command. The two test peers both run locally.

```sh
LIVE_PAIRING=1 VIDEO_FIXTURE=/path/to/test.webm npm run test:e2e -- tests/share.spec.ts -g "one peer"
```

Voice Room tests use synthetic microphones and silence the test output. Run `npm run test:e2e -- tests/voice.spec.ts -g "piano room"` for the nine-seat layout, shared piano playback, permissions, late joins and host handoff. Use `FULL_STAGE=1 npm run test:e2e -- tests/voice.spec.ts --project=chromium -g "full nine-seat"` to fill all seats and verify a tenth listener can hear and take over the piano. They check host forwarding, guest upload count, browser audio defaults, the received audio signal, microphone cleanup, permission denial, mute, seat availability, locking, removal, signaling outages, host departure, public and private handoff, original invite reuse, saved room settings, profile persistence and reset, live photo and name updates, duplicate tabs and room closure. Run `npm run test:e2e -- tests/voice.spec.ts tests/lobby.spec.ts` to test audio, public listing order, locking, invite-only rooms, chat, and the privacy of directory traffic. Tests simulate the relay by default. Use `LIVE_DIRECTORY=1 LIVE_PAIRING=1 npm run test:e2e -- tests/lobby.spec.ts tests/voice.spec.ts --project=chromium` with a local preview to test real public relays in a separate local topic. The test publishes short-lived synthetic listings, so avoid running live directory tests on a shared production topic. Set `LIVE_PAIRING=1` to exercise the public pairing service in the audio test.

Run `npm run test:e2e -- tests/voice.spec.ts -g "backup pairing"` to cover refusal on either side, saved-room retry, and an outage affecting both services. To test the real relays with a private room and PeerJS disabled, run `LIVE_DIRECTORY=1 npm run test:e2e -- tests/voice.spec.ts -g "encrypted backup pairing"`.

Small synthetic fixtures are included. The optional full-resolution iPhone test skips unless you set `HEIC_FIXTURE` to a local path. It verifies JPG, PNG, and WebP conversions. Supply `HEIC_SIZE` as the expected upright dimensions if different from 3024x4032. The third-party photographs are excluded from the repository.

```sh
HEIC_FIXTURE=/path/to/IMG_1159.HEIC HEIC_SIZE=3024x4032 npm run test:e2e
BASE_URL=https://gurumitra.com/ npm run test:e2e
```

Public regression examples include an [iPhone 15 Pro image from iOS 18](https://github.com/strukturag/libheif/issues/1190) and [original and edited iPhone 13 Pro images](https://github.com/drewnoakes/metadata-extractor/issues/594). Test private images on a local build you trust. Never place them under `public/` or commit them to the repository.

## Deployment

[The Pages workflow](.github/workflows/pages.yml) runs on pushes and pull requests targeting `main` and supports manual runs. It installs locked dependencies, runs unit tests, type-checks the app, builds it, and runs Chromium tests against the production preview. Successful runs on `main` publish only `dist/` to the `github-pages` environment. Pull requests cannot deploy. No personal token is needed in repository secrets.

To set up another copy, enable **GitHub Actions** as the source under **Settings → Pages**, allow the workflow to run, and push to `main`. Vite uses relative asset paths so the same build works at a domain root or a Pages project path. Update the canonical link in [index.html](index.html), the repository link in [App.tsx](src/App.tsx), and the published links in this README for your copy.

For a [custom domain](https://docs.github.com/en/pages/configuring-a-custom-domain-for-your-github-pages-site/managing-a-custom-domain-for-your-github-pages-site), verify ownership in your account’s Pages settings, then set the domain in the repository’s Pages settings before pointing DNS to GitHub. Enable **Enforce HTTPS** when the certificate is ready. Test the published address with `BASE_URL` as shown above.

## Code map

- [Video & audio](src/MediaExport.tsx) handles the Studio handoff, preview and downloads. The [media worker](src/media/encode.worker.ts) uses the single-threaded [FFmpeg WebAssembly core](https://github.com/ffmpegwasm/ffmpeg.wasm/tree/v0.13.0), with a local file as its only input.

- [App](src/App.tsx), [Workspace](src/Workspace.tsx), and [Dialog](src/Dialog.tsx) provide the interface.
- [useConverter](src/useConverter.ts) owns the queue, cancellation, and object URLs.
- [Lobby](src/Lobby.tsx) and [the directory](src/voice/directory.ts) manage public discovery. [Voice Room](src/VoiceRoom.tsx), [chat](src/RoomChat.tsx) and the [voice modules](src/voice) manage membership, host handoff, chat, microphone access, local audio mixing and direct WebRTC connections.
- [Quick Share](src/QuickShare.tsx) presents the sender and recipient flows. The [sharing modules](src/share) handle pairing, encryption, file validation and transfer.
- [Worker](src/conversion.worker.ts), [formats](src/formats.ts), and [codecs](src/codecs) implement the processing pipeline. [SVG rendering](src/svg.ts) runs without inserting source XML in the document.
- [Metadata](src/metadata) reads and rebuilds EXIF only when the user requests retention.
- [Tests](tests) contain Playwright coverage and synthetic inputs. Unit tests live next to their modules.

The production build includes [third-party notices](https://gurumitra.com/licenses.txt). Additional image processing sources include [heifer-js](https://github.com/HarpeLm/Heifer), [elheif](https://github.com/hpp2334/elheif) with libheif, libde265 and Kvazaar, [jSquash](https://github.com/jamsinclair/jSquash), and [resvg](https://github.com/thx/resvg-js).
