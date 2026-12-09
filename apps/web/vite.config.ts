import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// The API of `bun run dev:api` (its PORT). The browser speaks to one address, here as when
// deployed, so the session cookie and the origin the API trusts (its PUBLIC_URL) are this one.
const api = process.env["TINBOX_DEV_API"] ?? "http://127.0.0.1:8080";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: { port: 5173, proxy: { "/api": { target: api } } },
});
