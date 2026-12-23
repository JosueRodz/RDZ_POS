import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import path from "node:path";

const host = process.env.TAURI_DEV_HOST;

// https://vite.dev/config/
export default defineConfig(() => ({
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: {
      "@": path.resolve(import.meta.dirname, "./src"),
    },
  },

  build: {
    chunkSizeWarningLimit: 600,
    reportCompressedSize: false,
    rollupOptions: {
      output: {
        // NOTE: a dynamic-import boundary for Firestore was attempted and
        // reverted: rolldown (vite 8) still hoists the shared @firebase core
        // into the firestore chunk, the eagerly-loaded auth chunk imports it
        // back, and the initial preloads end up including the whole ~500 kB
        // plus duplication. Since assets load from local disk in Tauri, the
        // split buys cache granularity, not network savings — keep it simple.
        manualChunks(id) {
          if (id.includes("node_modules")) {
            if (id.includes("firebase/firestore") || id.includes("@firebase/firestore")) {
              return "firebase-firestore";
            }
            if (id.includes("firebase/auth") || id.includes("@firebase/auth")) return "firebase-auth";
            if (id.includes("firebase") || id.includes("@firebase")) return "firebase";
            if (id.includes("lucide") || id.includes("sonner") || id.includes("@radix")) return "ui";
            if (id.includes("react-router")) return "router";
            if (id.includes("@tauri-apps")) return "tauri";
            return "vendor";
          }
          // Dictionary + stores are needed by the login screen too; own chunk so
          // screen changes don't bust their cache (and vice versa).
          if (id.includes("/src/lib/i18n/")) return "i18n";
        },
      },
    },
  },

  // Vite options tailored for Tauri development and only applied in `tauri dev` or `tauri build`
  //
  // 1. prevent Vite from obscuring rust errors
  clearScreen: false,
  // 2. tauri expects a fixed port, fail if that port is not available
  server: {
    port: 1420,
    strictPort: true,
    host: host || false,
    hmr: host
      ? {
          protocol: "ws",
          host,
          port: 1421,
        }
      : undefined,
    watch: {
      // 3. tell Vite to ignore watching `src-tauri`
      ignored: ["**/src-tauri/**"],
    },
  },
}));
