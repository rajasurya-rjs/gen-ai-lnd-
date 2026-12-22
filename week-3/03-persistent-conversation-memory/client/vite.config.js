import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// The client talks only to /api; Vite forwards it to the Assignment 03 MongoDB-backed server on 4303.
const backend = process.env.TUTOR_BACKEND_URL || "http://localhost:4303";

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5303,
    strictPort: true,
    proxy: { "/api": backend },
  },
});
