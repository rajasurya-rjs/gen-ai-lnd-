import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// The dev server proxies /api to the Express backend, so the browser only ever
// talks to one origin. API_TARGET lets a second dev server point at another
// backend (used once for the induced-failure screenshot).
const apiTarget = process.env.API_TARGET || "http://localhost:4203";
const port = Number(process.env.CLIENT_PORT || 5203);

export default defineConfig({
  plugins: [react()],
  server: {
    port,
    strictPort: true,
    proxy: { "/api": { target: apiTarget, changeOrigin: true } },
  },
});
