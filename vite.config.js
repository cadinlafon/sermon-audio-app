import { defineConfig } from 'vite'
import { execSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa' // 🔥 THIS WAS MISSING

// Version shown on the Dev Info page: the build's date + time (and the
// git commit it was built from). Because it's baked into the bundle, every
// deploy gets a new one — and the same bundle change is what makes the
// service worker update, so "New version available" and a new Version
// always arrive together.
function buildVersion() {
  const d = new Date()
  const p = (n) => String(n).padStart(2, '0')
  const stamp = `${d.getFullYear()}.${p(d.getMonth() + 1)}.${p(d.getDate())}.${p(d.getHours())}${p(d.getMinutes())}`
  let commit = ''
  try {
    commit = execSync('git rev-parse --short HEAD', { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim()
  } catch {
    // not a git checkout — the timestamp alone is still unique
  }
  return commit ? `${stamp} (${commit})` : stamp
}

const APP_VERSION = buildVersion()

// ── Which church is this build for? ─────────────────────────────────
// CHURCH=pf (default) → "Palouse Fellowship/", CHURCH=vc → "Valley Covenant/".
// Shared code lives in src/ and public/; each church folder holds only its
// own config (church.config.js), data and branded public files (banner,
// icons, manifest, sitemap…). See README → "Two churches, one codebase".
const ROOT = path.dirname(fileURLToPath(import.meta.url))
const CHURCH_DIRS = { pf: 'Palouse Fellowship', vc: 'Valley Covenant' }
const CHURCH_ID = (process.env.CHURCH || 'pf').toLowerCase()
if (!CHURCH_DIRS[CHURCH_ID]) {
  throw new Error(`Unknown CHURCH="${process.env.CHURCH}". Use one of: ${Object.keys(CHURCH_DIRS).join(', ')}`)
}
const CHURCH_DIR = path.join(ROOT, CHURCH_DIRS[CHURCH_ID])
const { default: church } = await import(new URL(`./${encodeURIComponent(CHURCH_DIRS[CHURCH_ID])}/church.config.js`, import.meta.url))
const SHARED_PUBLIC = path.join(ROOT, 'public')
const CHURCH_PUBLIC = path.join(CHURCH_DIR, 'public')

// Vite only has one publicDir, so the church's public/ is the publicDir and
// this plugin layers the shared public/ underneath it (church files win).
function sharedPublic() {
  const copyDir = (from, to) => {
    for (const entry of fs.readdirSync(from, { withFileTypes: true })) {
      const src = path.join(from, entry.name)
      const dest = path.join(to, entry.name)
      if (entry.isDirectory()) { fs.mkdirSync(dest, { recursive: true }); copyDir(src, dest) }
      else if (!fs.existsSync(dest)) fs.copyFileSync(src, dest)
    }
  }
  let outDir
  return {
    name: 'church-shared-public',
    configResolved(config) { outDir = config.build.outDir },
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const urlPath = decodeURIComponent((req.url || '').split('?')[0])
        const file = path.join(SHARED_PUBLIC, urlPath)
        if (!file.startsWith(SHARED_PUBLIC) || fs.existsSync(path.join(CHURCH_PUBLIC, urlPath))) return next()
        if (fs.existsSync(file) && fs.statSync(file).isFile()) return res.end(fs.readFileSync(file))
        next()
      })
    },
    writeBundle() { copyDir(SHARED_PUBLIC, outDir) },
  }
}

// Fills %CHURCH_NAME% / %CHURCH_INITIALS% / %APP_URL% in index.html.
function churchHtml() {
  const values = { CHURCH_NAME: church.name, CHURCH_INITIALS: church.initials, APP_URL: church.appUrl }
  return {
    name: 'church-html',
    transformIndexHtml: (html) => html.replace(/%(CHURCH_NAME|CHURCH_INITIALS|APP_URL)%/g, (_, k) => values[k]),
  }
}

// How a deploy reaches people already using the app (src/utils/appUpdate.js):
//   "auto"   (default) small updates: the app refreshes itself as soon as it
//            is safe — nothing playing, nobody typing, not in the admin area.
//            If it isn't safe it falls back to the "New version available" bar.
//   "prompt" big updates: always show the "New version available" bar and wait
//            for the Refresh button.
// Pick per deploy:  PF_UPDATE_MODE=prompt npm run build
// It's written to dist/version.json, which running apps fetch when a new
// version is detected — so the NEW deploy decides how it is delivered.
const UPDATE_MODE = process.env.PF_UPDATE_MODE === 'prompt' ? 'prompt' : 'auto'

function emitVersionFile() {
  return {
    name: 'pf-emit-version-file',
    apply: 'build',
    generateBundle() {
      this.emitFile({
        type: 'asset',
        fileName: 'version.json',
        source: JSON.stringify({ version: APP_VERSION, mode: UPDATE_MODE }),
      })
    },
  }
}

export default defineConfig({
  define: {
    __APP_VERSION__: JSON.stringify(APP_VERSION),
  },
  publicDir: CHURCH_PUBLIC,
  resolve: {
    alias: { '@church': CHURCH_DIR },
  },
  build: {
    outDir: `dist/${CHURCH_ID}`,
    emptyOutDir: true,
  },
  plugins: [
    sharedPublic(),
    churchHtml(),
    emitVersionFile(),
    react(),
    VitePWA({
      // 'prompt': a new service worker installs in the background and
      // WAITS — the page is told (onNeedRefresh -> src/utils/appUpdate.js)
      // and shows a "New version available — Refresh" prompt. With the
      // old 'autoUpdate' the new worker took over immediately and the
      // page was force-reloaded with no warning, which would cut off
      // whatever someone was listening to.
      registerType: 'prompt',

      workbox: {
        // Pages stay controlled from first install (offline-ready
        // without a second visit); updates still wait for the prompt.
        clientsClaim: true,

        // The main bundle has grown past workbox's 2 MiB default precache
        // limit (Media3-adjacent web features: QR codes, Cast, etc.) —
        // raise the cap rather than leaving the service worker un-buildable.
        maximumFileSizeToCacheInBytes: 5 * 1024 * 1024,
        navigateFallback: '/index.html',
        navigateFallbackDenylist: [
          /\/[^/?]+\.[^/]+$/,
        ],

        // 🔥 DON'T CACHE SITEMAP
        globIgnores: ['**/sitemap*.xml'],

        runtimeCaching: [
          {
            urlPattern: ({ url }) => url.pathname.endsWith('.xml'),
            handler: 'NetworkOnly',
          },
        ],
      },

      manifest: {
        name: `${church.name} Sermons`,
        short_name: 'Sermons',
        start_url: '/',
        display: 'standalone',
        background_color: '#ffffff',
        theme_color: '#111111',
        icons: [
          {
            src: '/icon-192.png',
            sizes: '192x192',
            type: 'image/png',
          },
          {
            src: '/icon-512.png',
            sizes: '512x512',
            type: 'image/png',
          },
        ],
      },
    }),
  ],
})
