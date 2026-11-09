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
    envPrefix: ["VITE_", "OPENAI_", "OPENROUTER_", "VELES_", "TYPESAFE_", "JEV_", "LAYA_"],
    define: {
      __VELES_OPENAI_KEY__: JSON.stringify(openAiKey.trim()),
      __VELES_OPENROUTER_KEY__: JSON.stringify(
        (allEnv.VITE_OPENROUTER_API_KEY || allEnv.OPENROUTER_API_KEY || "").trim(),
      ),
      __VELES_TYPESAFE_KEY__: JSON.stringify(
        (
          allEnv.VITE_TYPESAFE_API_KEY ||
          allEnv.TYPESAFE_API_KEY ||
          allEnv.JEV_API_KEY ||
          ""
        ).trim(),
      ),
      __VELES_LAYA_URL__: JSON.stringify(
        (
          allEnv.VITE_LAYA_API_URL ||
          allEnv.LAYA_API_URL ||
          "http://127.0.0.1:11434/v1/decisions"
        ).trim(),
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
        "/api/proxy/typesafe": {
          target: "https://api.typesafe.ai",
          changeOrigin: true,
          rewrite: () => "/v1/jev/decide",
        },
        "/api/proxy/laya": {
          target: "http://127.0.0.1:11434",
          changeOrigin: true,
          rewrite: () => "/v1/decisions",
        },
      },
    },
  };
});
