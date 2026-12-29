import { defineConfig } from "vite";

export default defineConfig({
  define: { "import.meta.env.STANDALONE_DEMO": "true" },
});
