import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "vite";

/**
 * Vite builds only the site's style sheet and its one small script (`src/client.ts`), with
 * hashed names and the fonts beside them; `scripts/build.ts` writes the pages themselves.
 */
export default defineConfig({
  plugins: [tailwindcss()],
  publicDir: "public",
  build: {
    outDir: "dist",
    emptyOutDir: true,
    manifest: true,
    rollupOptions: { input: "src/client.ts" },
  },
});
