import { appendFileSync, readFileSync } from 'node:fs'

// Vite's main bundle notices do not include worker-only modules or font files.
const packages = [
  ['@fontsource-variable/inter'],
  ['@fontsource-variable/manrope'],
  ['@expo-google-fonts/inter', 'LICENSE_FONT'],
  ['heifer-js', 'LICENSE-MIT'],
  ['elheif'],
  ['@jsquash/webp'],
  ['wasm-feature-detect'],
  ['gifenc', 'LICENSE.md'],
  ['utif2'],
  ['pako'],
  ['fflate'],
]
for (const [name, file = 'LICENSE'] of packages) {
  const path = 'node_modules/' + name
  const { version } = JSON.parse(readFileSync(path + '/package.json', 'utf8'))
  const text = readFileSync(path + '/' + file, 'utf8')
  appendFileSync('dist/licenses.txt', '\n\n## ' + name + ' - ' + version + '\n\n' + text)
}
appendFileSync(
  'dist/licenses.txt',
  `

## Additional WebAssembly sources and notices

@resvg/resvg-wasm is distributed under the Mozilla Public License 2.0
https://www.mozilla.org/MPL/2.0/
https://github.com/thx/resvg-js/tree/v2.6.2

elheif bundles libheif, libde265 and Kvazaar.
https://github.com/hpp2334/elheif
https://github.com/strukturag/libheif
https://github.com/strukturag/libde265
https://github.com/ultravideo/kvazaar

WebP reference codec
https://chromium.googlesource.com/webm/libwebp/
https://chromium.googlesource.com/webm/libwebp/+/refs/heads/main/COPYING
`,
)

for (const file of ['NOTICE.md', 'IS-Net-LICENSE.txt', 'ONNX-Runtime-LICENSE.txt']) {
  appendFileSync('dist/licenses.txt', '\n\n' + readFileSync('src/assets/' + file, 'utf8'))
}
