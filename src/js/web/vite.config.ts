import path from "node:path"
import tailwindcss from "@tailwindcss/vite"
import { tanstackRouter } from "@tanstack/router-plugin/vite"
import react from "@vitejs/plugin-react"
import litestar from "litestar-vite-plugin"
import { defineConfig } from "vite"

const isVitest = Boolean(process.env.VITEST)

export default defineConfig({
  clearScreen: false,
  publicDir: "public",
  plugins: [
    !isVitest && tanstackRouter({ target: "react", autoCodeSplitting: true }),
    tailwindcss(),
    react(),
    !isVitest &&
      litestar({
        input: ["index.html"],
      }),
  ].filter(Boolean),
  build: {
    sourcemap: "hidden",
    rolldownOptions: {
      output: {
        manualChunks: (id) => (id.includes("node_modules/react") ? "react-vendor" : undefined),
      },
    },
  },
  resolve: {
    alias: {
      "@": path.resolve(import.meta.dirname, "./src"),
    },
  },
})
