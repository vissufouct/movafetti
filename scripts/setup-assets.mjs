// Copies the pinned MediaPipe WASM runtime from node_modules into public/ and
// verifies (or restores) the pinned pose model files. Everything is then served
// from the app's own origin: no CDN or remote inference at runtime.
import { createHash } from 'node:crypto'
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const pkgDir = join(root, 'node_modules', '@mediapipe', 'tasks-vision')
const wasmOut = join(root, 'public', 'mediapipe', 'wasm')
const modelOut = join(root, 'public', 'models')

const MODELS = [
  {
    file: 'pose_landmarker_lite.task',
    url: 'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task',
    sha256: '59929e1d1ee95287735ddd833b19cf4ac46d29bc7afddbbf6753c459690d574a',
  },
  {
    file: 'pose_landmarker_full.task',
    url: 'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_full/float16/1/pose_landmarker_full.task',
    sha256: '5134a3aad27a58b93da0088d431f366da362b44e3ccfbe3462b3827a839011b1',
  },
]

const sha = (buf) => createHash('sha256').update(buf).digest('hex')

mkdirSync(wasmOut, { recursive: true })
for (const f of [
  'vision_wasm_internal.js',
  'vision_wasm_internal.wasm',
  'vision_wasm_module_internal.js',
  'vision_wasm_module_internal.wasm',
]) {
  copyFileSync(join(pkgDir, 'wasm', f), join(wasmOut, f))
}
for (const f of ['LICENSE', 'NOTICE']) {
  if (existsSync(join(pkgDir, f))) copyFileSync(join(pkgDir, f), join(root, 'public', 'mediapipe', f))
}
const version = JSON.parse(readFileSync(join(pkgDir, 'package.json'), 'utf8')).version
writeFileSync(join(root, 'public', 'mediapipe', 'VERSION.txt'), `@mediapipe/tasks-vision ${version}\n`)

mkdirSync(modelOut, { recursive: true })
for (const m of MODELS) {
  const p = join(modelOut, m.file)
  if (existsSync(p) && sha(readFileSync(p)) === m.sha256) continue
  console.log(`[assets] fetching ${m.file} (one-time, pinned by SHA-256)`)
  const res = await fetch(m.url)
  if (!res.ok) throw new Error(`Failed to download ${m.url}: ${res.status}`)
  const buf = Buffer.from(await res.arrayBuffer())
  const got = sha(buf)
  if (got !== m.sha256) throw new Error(`Checksum mismatch for ${m.file}: ${got}`)
  writeFileSync(p, buf)
}
console.log(`[assets] MediaPipe ${version} runtime and ${MODELS.length} pose models ready`)
