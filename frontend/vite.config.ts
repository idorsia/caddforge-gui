import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { resolve } from "path";

export default defineConfig({
  plugins: [react()],
  base: "/static/",
  build: {
    outDir: resolve(__dirname, "../src/caddforge_gui/static"),
    emptyOutDir: false,
    rollupOptions: {
      input: resolve(__dirname, "index.html"),
    },
  },
});
