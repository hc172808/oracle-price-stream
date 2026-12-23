// @lovable.dev/vite-tanstack-config already includes the following — do NOT add them manually
// or the app will break with duplicate plugins:
//   - TanStack devtools (dev-only, first), tanstackStart, viteReact, tailwindcss, tsConfigPaths,
//     nitro (build-only using cloudflare as a default target), VITE_* env injection, @ path alias,
//     React/TanStack dedupe, error logger plugins, and sandbox detection (port/host/strictPort).
// You can pass additional config via defineConfig({ vite: { ... }, etc... }) if needed.
import { defineConfig } from "@lovable.dev/vite-tanstack-config";

export default defineConfig({
  // Self-hosted builds run as a plain Node server behind nginx (.output/server).
  nitro: { preset: "node-server" },
  tanstackStart: {
    // Redirect TanStack Start's bundled server entry to src/server.ts (our SSR error wrapper).
    // nitro/vite builds from this
    server: { entry: "server" },
  },
  vite: {
    // Dev-only: the preview has no nginx in front, so proxy the oracle's own
    // routes (never served by this app's router) to a local oracle process.
    // /admin/customers* is proxied, while the /admin page stays with the app.
    server: {
      proxy: {
        "/v1": { target: "http://127.0.0.1:8787", changeOrigin: true },
        "/admin/customers": { target: "http://127.0.0.1:8787", changeOrigin: true },
        "/health": { target: "http://127.0.0.1:8787", changeOrigin: true },
        "/healthz": { target: "http://127.0.0.1:8787", changeOrigin: true },
        "/pubkey": { target: "http://127.0.0.1:8787", changeOrigin: true },
        "/metrics": { target: "http://127.0.0.1:8787", changeOrigin: true },
      },
    },
  },
});
