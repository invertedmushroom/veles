import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig(({ mode }) => {
  const allEnv = loadEnv(mode, ".", "");
  const openAiKey =
    allEnv.VITE_OPENAI_API_KEY ||
    allEnv.OPENAI_API_KEY ||
    Object.entries(allEnv).find(
      ([k, v]) =>
        (k.toUpperCase().includes("OPENAI") ||
          k.toUpperCase().includes("API_KEY")) &&
        typeof v === "string" &&
        v.trim().length > 10,
    )?.[1] ||
    "";
  return {
    envPrefix: ["VITE_", "OPENAI_", "OPENROUTER_", "VELES_"],
    define: {
      __VELES_OPENAI_KEY__: JSON.stringify(openAiKey.trim()),
      __VELES_OPENROUTER_KEY__: JSON.stringify(
        (allEnv.VITE_OPENROUTER_API_KEY || allEnv.OPENROUTER_API_KEY || "").trim(),
      ),
    },
    plugins: [react()],
    server: {
      port: 5173,
      strictPort: true,
      proxy: {
        "/v1": {
          target: allEnv.VELES_GATEWAY_URL || "http://127.0.0.1:4319",
        },
      },
    },
  };
});
