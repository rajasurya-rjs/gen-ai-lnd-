import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// React dev server on 5201; /api is proxied to the Express API on 4201 (server CLIENT_ORIGIN must match).
export default defineConfig({
  plugins: [react()],
  server: { port: 5201, strictPort: true, proxy: { "/api": "http://localhost:4201" } },
});
