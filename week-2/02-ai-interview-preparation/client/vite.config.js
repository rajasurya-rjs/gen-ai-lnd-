import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// The browser only talks to the Vite dev server; /api is proxied to Express,
// so no CORS setup is needed. API_PROXY_TARGET lets a second dev server point
// at a different backend (used for the provider-error screenshot).
const target = process.env.API_PROXY_TARGET || "http://localhost:4202";

export default defineConfig({
  plugins: [react()],
  server: {
    port: Number(process.env.CLIENT_PORT || 5202),
    strictPort: true,
    proxy: { "/api": { target, changeOrigin: true } },
  },
});
