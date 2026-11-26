import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// The voice engine runs many threads in the browser, which needs a cross-origin isolated page (same headers as vercel.json).
const isolation = {
  "Cross-Origin-Opener-Policy": "same-origin",
  "Cross-Origin-Embedder-Policy": "credentialless",
};

export default defineConfig({
  plugins: [react()],
  server: { headers: isolation, proxy: { "/api": "http://localhost:3001" } },
  preview: { headers: isolation },
});
