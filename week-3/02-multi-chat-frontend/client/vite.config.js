import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// The client talks only to /api; Vite forwards it to the Assignment 01 backend (MEMORY_MODE=map) on 4301.
const backend = process.env.TUTOR_BACKEND_URL || "http://localhost:4301";

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5302,
    strictPort: true,
    proxy: { "/api": backend },
  },
});
