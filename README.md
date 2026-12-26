# RetroUtils

[Image converter](https://ankitmishra88.github.io/retroutils/) · [Background remover](https://ankitmishra88.github.io/retroutils/#background-remover) · [Deployment runs](https://github.com/ankitmishra88/retroutils/actions/workflows/pages.yml)

Convert, resize, compress, and remove image backgrounds in the browser. RetroUtils is a static React and TypeScript application built with Vite and Tailwind CSS. A Web Worker handles image decoding, resizing, encoding, previews, EXIF handling, and ZIP creation. It loads WebAssembly codecs on demand.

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

- The browser requests the app, fonts, lazily loaded codecs, and optional segmentation model from the same static site. The app makes no requests containing image data, filenames, EXIF, or conversion results. No account, server-side conversion, analytics, external font service, or API key is needed.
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

Open the printed URL, normally [localhost:5173/retroutils/](http://localhost:5173/retroutils/). Use the URL with the trailing slash. To preview the optimized bundle, run these commands.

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

Small synthetic fixtures are included. The optional full-resolution iPhone test skips unless you set `HEIC_FIXTURE` to a local path. It verifies JPG, PNG, and WebP conversions. Supply `HEIC_SIZE` as the expected upright dimensions if different from 3024x4032. The third-party photographs are excluded from the repository.

```sh
HEIC_FIXTURE=/path/to/IMG_1159.HEIC HEIC_SIZE=3024x4032 npm run test:e2e
BASE_URL=https://ankitmishra88.github.io/retroutils/ npm run test:e2e
```

Public regression examples include an [iPhone 15 Pro image from iOS 18](https://github.com/strukturag/libheif/issues/1190) and [original and edited iPhone 13 Pro images](https://github.com/drewnoakes/metadata-extractor/issues/594). Test private images on a local build you trust. Never place them under `public/` or commit them to the repository.

## Deployment

[The Pages workflow](.github/workflows/pages.yml) runs on pushes and pull requests targeting `main` and supports manual runs. It installs locked dependencies, runs unit tests, type-checks the app, builds it, and runs Chromium tests against the production preview. Successful runs on `main` publish only `dist/` to the `github-pages` environment. Pull requests cannot deploy. No personal token is needed in repository secrets.

To set up another copy, enable **GitHub Actions** as the source under **Settings → Pages**, allow the workflow to run, and push to `main`. For a different repository path, update `base` in [vite.config.ts](vite.config.ts), the canonical link in [index.html](index.html), the repository link in [App.tsx](src/App.tsx), and the paths in [playwright.config.ts](playwright.config.ts). For a custom domain served at its root, set the base path to `/`. Check the workflow log and the Pages environment for the deployed URL.

## Code map

- [App](src/App.tsx), [Workspace](src/Workspace.tsx), and [Dialog](src/Dialog.tsx) provide the interface.
- [useConverter](src/useConverter.ts) owns the queue, cancellation, and object URLs.
- [Worker](src/conversion.worker.ts), [formats](src/formats.ts), and [codecs](src/codecs) implement the processing pipeline. [SVG rendering](src/svg.ts) runs without inserting source XML in the document.
- [Metadata](src/metadata) reads and rebuilds EXIF only when the user requests retention.
- [Tests](tests) contain Playwright coverage and synthetic inputs. Unit tests live next to their modules.

The production build includes [third-party notices](https://ankitmishra88.github.io/retroutils/licenses.txt). Additional image processing sources include [heifer-js](https://github.com/HarpeLm/Heifer), [elheif](https://github.com/hpp2334/elheif) with libheif, libde265 and Kvazaar, [jSquash](https://github.com/jamsinclair/jSquash), and [resvg](https://github.com/thx/resvg-js).
