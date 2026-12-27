# RetroUtils

[Image converter](https://gurumitra.com/) · [Background remover](https://gurumitra.com/#background-remover) · [Quick Share](https://gurumitra.com/#share) · [Voice Room](https://gurumitra.com/#room) · [Deployment runs](https://github.com/ankitmishra88/retroutils/actions/workflows/pages.yml)

Convert, resize, compress, and remove image backgrounds in the browser. Quick Share sends originals directly to one person. Voice Room hosts live audio conversations with anonymous nicknames. RetroUtils is a static React and TypeScript application built with Vite and Tailwind CSS. A Web Worker handles image decoding, resizing, encoding, previews, EXIF handling, and ZIP creation. It loads WebAssembly codecs on demand.

## Convert an image

1. Drop files on the page, paste an image, or use **Choose images**. A quick conversion such as **HEIC → JPG** preselects the output format.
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

## Share photos and videos privately

1. Open [Quick Share](https://gurumitra.com/#share), select images or videos, and choose **Create private link**. The sharing queue is separate from the converter. Files are sent unchanged, including EXIF or location information. To strip EXIF from a photo, convert it first and select the downloaded copy.
2. Share the complete link in a private conversation or let your peer scan the QR code. Treat both like a password. Anyone with the link can request a connection. **Revoke link** ends the invitation immediately.
3. Your peer opens the link and selects **Request files**. Check the six-digit code with them over a trusted chat or call. Approve only if the codes match. You have ten minutes from link creation to approve. Declining closes the session.
4. Your peer reviews the file count and total size and selects **Receive files** within two minutes. Leave both tabs open and devices awake during transfer. The recipient must save the files before closing the page or clearing the list. Saved copies cannot be revoked.

**Storage and network privacy.** GitHub Pages serves the app. RetroUtils has no media storage service or offline inbox. Creating or requesting a link contacts [PeerJS Cloud](https://peerjs.com/docs/) for connection setup. Google STUN helps the browsers find a network path. These services can see connection information such as IP addresses. A peer can also learn your IP address. The app supplies no filenames, file bytes or invitation key to these services. Your messaging app, browser history or clipboard may keep a copy of a shared link.

**Direct transfers.** A random 256-bit key is in the [URL fragment](https://developer.mozilla.org/en-US/docs/Web/URI/Reference/Fragment). Only its SHA-256 digest identifies the sender to the pairing service. Once the invitation is authenticated the browsers disconnect from signaling. Files use an ordered [WebRTC data channel](https://developer.mozilla.org/en-US/docs/Web/API/WebRTC_API/Using_data_channels) with no TURN relay. In addition to WebRTC transport encryption, Web Crypto uses HKDF with fresh randomness from both browsers and separate AES-GCM keys and counters for each direction. Neither filenames nor contents are sent before both approvals. The recipient acknowledges blocks as they arrive, and the sender reports completion after the last acknowledgement.

**Limits.** Use HTTPS or localhost in a browser with WebRTC and Web Crypto. Direct connections can fail due to browser privacy settings, firewalls or network configuration. Try another browser such as Chrome or Firefox, a different network, and a fresh link. A lost connection or a stalled block can end the transfer. Browser memory and temporary storage limit how much data can be received together. Split large batches as needed. Supported [file extensions](src/share/media.ts) include HEIC, JPG, PNG, MP4, MOV and WebM. Preview support depends on the device. SVG and active document types are excluded. The app checks names and sizes and does not scan the contents for malware. Accept files only from people you trust.

## Host an audio conversation

1. Open [Voice Room](https://gurumitra.com/#room) and choose **Create room**. Inside the room, choose **Invite** to copy the private link or show its QR code. The address in the host’s browser is the landing page. Use the invite link to bring people into that particular room.
2. Guests open the invitation and choose **Join room**. Everyone starts as a listener with a randomly assigned nickname. Listening needs no camera or microphone permission. Select **Enable audio** if your browser has paused playback.
3. Tap an empty seat and allow microphone access to speak. There are eight speaking seats. The host’s browser resolves competing requests. A green ring shows who is speaking. **Mute** keeps your seat and silences your microphone. **Stand up** stops microphone capture and frees the seat. The speaker button silences what you hear and leaves your microphone setting unchanged.
4. The host can lock the room, open the participant list to remove someone, and end the session. Lock first to prevent removed participants from rejoining with the same invitation. Leave the host tab open and the device awake. Switching tools, reloading, or closing that tab ends the room.

**Privacy.** A link grants access to an unlocked room. Share it only with trusted people. RetroUtils uses no accounts, makes no recording and saves no conversation history. Nicknames do not hide your voice or network address. The host and guests can learn one another’s IP addresses. Participants can recognize voices, record audio, or forward invitations. Your clipboard, browser or messaging service may keep the link.

**Connections.** The host uses PeerJS Cloud for pairing and Google STUN for network discovery, as in Quick Share. The services see network information. The invite key stays in the URL fragment. Each guest has an encrypted control connection to the host, with a separate key context for voice. The browsers negotiate an audio-only WebRTC connection over that channel. The host receives each speaker’s audio and sends each participant a mix that excludes their own microphone. Audio is encrypted in transit between the guest and host. The host can hear the conversation. RetroUtils uses no cloud audio relay.

**Limits.** HTTPS or localhost, WebRTC and Web Audio are required. Direct connections can fail on restrictive networks. Try another browser or network. Room capacity depends on the host device and upload speed, since each listener requires a separate outgoing stream. Mobile browsers can suspend background tabs. Use headphones to reduce echo.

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

- The browser requests the app, fonts, lazily loaded codecs, and optional segmentation model from the same static site. Conversion and background removal make no requests containing image data, filenames, EXIF, or conversion results. Only Quick Share and Voice Room connect to peers, and only when requested. No account, server-side conversion, analytics, external font service, or API key is needed.
- The app only persists the theme preference in local storage. Files and previews are kept in the browser session. Downloaded copies remain on the device.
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

Voice Room tests use synthetic microphones and silence the test output. They check the received audio signal, microphone cleanup, permission denial, mute, seat availability, locking, removal and room closure. Run `npm run test:e2e -- tests/voice.spec.ts` for this subset. Set `LIVE_PAIRING=1` to exercise the public pairing service in the audio test.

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

- [App](src/App.tsx), [Workspace](src/Workspace.tsx), and [Dialog](src/Dialog.tsx) provide the interface.
- [useConverter](src/useConverter.ts) owns the queue, cancellation, and object URLs.
- [Voice Room](src/VoiceRoom.tsx) and the [voice modules](src/voice) manage seats, room membership, microphone access, per-guest audio mixes and WebRTC connections.
- [Quick Share](src/QuickShare.tsx) presents the sender and recipient flows. The [sharing modules](src/share) handle pairing, encryption, file validation and transfer.
- [Worker](src/conversion.worker.ts), [formats](src/formats.ts), and [codecs](src/codecs) implement the processing pipeline. [SVG rendering](src/svg.ts) runs without inserting source XML in the document.
- [Metadata](src/metadata) reads and rebuilds EXIF only when the user requests retention.
- [Tests](tests) contain Playwright coverage and synthetic inputs. Unit tests live next to their modules.

The production build includes [third-party notices](https://gurumitra.com/licenses.txt). Additional image processing sources include [heifer-js](https://github.com/HarpeLm/Heifer), [elheif](https://github.com/hpp2334/elheif) with libheif, libde265 and Kvazaar, [jSquash](https://github.com/jamsinclair/jSquash), and [resvg](https://github.com/thx/resvg-js).
