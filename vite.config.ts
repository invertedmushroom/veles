import { lookup } from "node:dns/promises";
import { defineConfig, loadEnv, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import {
  buildIsolatedWorkerBootstrapSource,
  isBlockedPrivateHost,
  PUBLIC_FETCH_PROXY_HEADER,
  PUBLIC_FETCH_PROXY_VERSION,
} from "./src/kernel/tools.ts";

async function assertPublicProxyDestination(parsed: URL): Promise<void> {
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    throw new Error("ERR_FETCH_PRIVATE_HOST_BLOCKED");
  }
  const rawHost = parsed.hostname;
  if (isBlockedPrivateHost(rawHost)) {
    throw new Error("ERR_FETCH_PRIVATE_HOST_BLOCKED");
  }
  const lookupHost = rawHost.replace(/^\[|\]$/g, "");
  let resolved: Array<{ address: string }>;
  try {
    resolved = await lookup(lookupHost, { all: true, verbatim: true });
  } catch {
    throw new Error("ERR_FETCH_DNS_RESOLUTION_FAILED");
  }
  if (
    resolved.length === 0 ||
    resolved.some((entry) => isBlockedPrivateHost(entry.address))
  ) {
    throw new Error("ERR_FETCH_PRIVATE_HOST_BLOCKED");
  }
}

async function fetchPublicUpstreamWithManualRedirects(
  initialTarget: string,
): Promise<Response> {
  let currentUrl = new URL(initialTarget);
  for (let hop = 0; hop <= 5; hop++) {
    await assertPublicProxyDestination(currentUrl);
    const upstream = await fetch(currentUrl.toString(), {
      method: "GET",
      redirect: "manual",
    });
    if (upstream.status >= 300 && upstream.status < 400) {
      const location = upstream.headers.get("location");
      if (!location) return upstream;
      currentUrl = new URL(location, currentUrl);
      continue;
    }
    return upstream;
  }
  throw new Error("ERR_FETCH_TOO_MANY_REDIRECTS");
}

function registerVelesMiddlewares(middlewares: {
  use: (
    route: string,
    fn: (
      req: { url?: string },
      res: {
        statusCode: number;
        setHeader(k: string, v: string): void;
        end(body?: string | Buffer): void;
      },
    ) => void | Promise<void>,
  ) => void;
}): void {
  middlewares.use("/api/sandbox/worker.js", (_req, res) => {
    res.statusCode = 200;
    res.setHeader("Content-Type", "application/javascript; charset=utf-8");
    res.setHeader(
      "Content-Security-Policy",
      "default-src 'none'; script-src 'unsafe-eval'; connect-src 'none'",
    );
    res.end(buildIsolatedWorkerBootstrapSource());
  });
  middlewares.use("/api/proxy/fetch", async (req, res) => {
    res.setHeader(PUBLIC_FETCH_PROXY_HEADER, PUBLIC_FETCH_PROXY_VERSION);
    try {
      const reqUrl = new URL(req.url ?? "", "http://127.0.0.1");
      const targetRaw = reqUrl.searchParams.get("url") ?? "";
      const upstream = await fetchPublicUpstreamWithManualRedirects(targetRaw);
      res.statusCode = upstream.status;
      const ct = upstream.headers.get("content-type");
      if (ct) res.setHeader("Content-Type", ct);
      const buf = Buffer.from(await upstream.arrayBuffer());
      res.end(buf);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Bad Gateway";
      res.statusCode = msg === "ERR_FETCH_PRIVATE_HOST_BLOCKED" ? 403 : 502;
      res.end(msg);
    }
  });
}

function velesCorsFetchProxyPlugin(): Plugin {
  return {
    name: "veles-cors-fetch-proxy",
    configureServer(server) {
      registerVelesMiddlewares(server.middlewares);
    },
    configurePreviewServer(server) {
      registerVelesMiddlewares(server.middlewares);
    },
  };
}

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
    plugins: [react(), velesCorsFetchProxyPlugin()],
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
          rewrite: () => "/v1/systemone",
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
