import { defineConfig } from "vite";

export default defineConfig({
  clearScreen: false,
  server: {
    port: 5175,
    strictPort: true,
    watch: { ignored: ["**/src-tauri/**"] },
  },
});
