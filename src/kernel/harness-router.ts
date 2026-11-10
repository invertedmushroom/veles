/**
 * @module SYS-KERNEL/harness-router
 * In-Browser Runtime Harness Router (Layer 2 of ContextBuilder).
 * - Tier 0: Deterministic keyword & workspace path/extension matching (0ms, offline).
 * - Tier 1: Optional bounded classifier adapter (TypeSafe Jev, OpenAI Decisions API,
 *   or Local Laya) with explicit `"undecided"` fallback on timeout or network error
 *   so Veles never depends on a second service to function.
 * Cyclomatic complexity V(G) <= 10 per function.
 */
import type { DecisionServiceConfigSpec } from "../protocol/types.ts";

export interface InBrowserSpecialistProfile {
    readonly id: string;
    readonly title: string;
    readonly priority: number;
    readonly keywords: readonly string[];
    readonly pathPatterns: readonly RegExp[];
    readonly capsulePrompt: string;
}

export type ClassifierDecision =
    | { readonly status: "matched"; readonly specialistIds: readonly string[] }
    | { readonly status: "undecided"; readonly reason: string };

export type OptionalClassifierAdapter = (
    prompt: string,
    filePaths: readonly string[],
    profiles: readonly InBrowserSpecialistProfile[],
    signal: AbortSignal,
) => Promise<ClassifierDecision>;

export const DEFAULT_BROWSER_SPECIALISTS: readonly InBrowserSpecialistProfile[] = [
    {
        id: "canvas-game-builder",
        title: "HTML5 Canvas & Interactive Game Specialist",
        priority: 100,
        keywords: [
            "game",
            "mario",
            "platformer",
            "canvas",
            "physics",
            "sprite",
            "collision",
            "arcade",
            "controls",
            "jump",
            "app",
            "page",
            "layout",
        ],
        pathPatterns: [/^preview\/.*\.(html|js|css)$/i],
        capsulePrompt: [
            "[Specialist: HTML5 Canvas & Game Builder]",
            "- Organize multi-file apps/games under `preview/index.html`, `preview/style.css`, and `preview/script.js` (ensure `<link href=\"style.css\">` and `<script src=\"script.js\">` match your saved file paths).",
            "- Always reference workspace images by their exact workspace path (e.g. `<img src=\"assets/horse.png\">`) in both HTML and JS.",
            "- Never write empty `gameLoop()` or placeholder render stubs: always deliver a complete, playable game on the first turn (visible background/ground, player physics/jumping, keyboard controls Arrow/WASD, obstacles/coins, and HUD score).",
            "- Use `requestAnimationFrame` with delta-time clamping for games, and attach DOM listeners safely.",
        ].join("\n"),
    },
    {
        id: "sensor-bridge",
        title: "Device Sensor & Preview Capability Bridge Specialist",
        priority: 95,
        keywords: [
            "sensor",
            "sensors",
            "tilt",
            "gyro",
            "gyroscope",
            "accelerometer",
            "orientation",
            "kv",
            "veles",
        ],
        pathPatterns: [],
        capsulePrompt: [
            "[Specialist: Device Sensor & Capability Bridge]",
            "- For device tilt or pointer sensors in preview, read `window.veles.sensors.latest` (`{ tiltX, tiltY, pointerX, pointerY }`) or subscribe via `window.veles.sensors.onUpdate(cb)`.",
            "- Use `window.veles.kv.get(key)` / `window.veles.kv.set(key, val)` (or `getItem`/`setItem`) for preview-scoped key-value storage (always sync `<input>`/`<select>.value = savedValue` on load) and `window.veles.log(msg, detail)` for diagnostics inside `preview/index.html` or `preview/script.js` (never inside `workspace.run_script`, which has no `window`).",
        ].join("\n"),
    },
    {
        id: "data-script-compute",
        title: "Dataset & Script Computation Specialist",
        priority: 92,
        keywords: [
            "csv",
            "dataset",
            "average",
            "mean",
            "median",
            "calculate",
            "statistics",
            "histogram",
            "histograms",
            "scatter",
            "plot",
            "bins",
            "chart",
        ],
        pathPatterns: [/^assets\/.*\.(csv|tsv)$/i],
        capsulePrompt: [
            "[Specialist: Dataset & Script Computation]",
            "- When fetching a dataset with `web.fetch_url`, pass `saveToPath` (e.g. `assets/data.csv`) so the complete file is saved in OPFS.",
            "- Use `workspace.run_script` (`readFile(path)`, `writeFile(path, data)`, `return result`) to compute exact statistics or transformations (`readFile(path).trim().split(/\\r?\\n/)`). Never reference `window` inside `workspace.run_script`.",
            "- In `preview/index.html`, load precomputed JSON via `await fetch('stats.json')`, render a `<canvas>` for every requested series (e.g. both eruption and waiting-time charts), persist filter state with `window.veles.kv.get(key)` / `window.veles.kv.set(key, val)` (syncing `<select>`/`<input>.value` on load), log filter changes via `window.veles.log(msg)`, and update Chart.js in-place via `chart.data.labels = ...; chart.data.datasets[0].data = ...; chart.update();` (never assign a full `{ type, data, options }` config object to `chart.data`, and never call `location.reload()`).",
        ].join("\n"),
    },
    {
        id: "preview-debugger",
        title: "Sandboxed Preview Runtime Debugger",
        priority: 110,
        keywords: [
            "error",
            "bug",
            "fix",
            "broken",
            "uncaught",
            "typeerror",
            "referenceerror",
            "crash",
            "blank",
        ],
        pathPatterns: [],
        capsulePrompt: [
            "[Specialist: Preview Runtime Debugger]",
            "- Inspect the current OPFS file via `workspace.read_file` and immediately apply the fix using `workspace.write_file` in the same turn (never stop to ask for confirmation).",
            "- Verify DOM element IDs, Chart.js dataset structures (`chart.data = { labels, datasets }`), and script load order inside `preview/index.html`.",
            "- Remember the preview runs in an opaque origin (`origin === \"null\"` without `allow-same-origin`): never call `localStorage`, `sessionStorage`, or `indexedDB` directly. However, `window.veles.kv` (`get`/`set`/`remove`/`getItem`/`setItem`), `window.veles.log(msg, detail)`, `window.veles.sensors`, and `window.veles.files` ARE built-in Veles host bridge APIs—always preserve them and never replace them with mock objects or `console.log`.",
        ].join("\n"),
    },
    {
        id: "svg-multimodal-designer",
        title: "SVG & Multimodal Asset Specialist",
        priority: 90,
        keywords: [
            "svg",
            "image",
            "sprite",
            "icon",
            "lora",
            "flux",
            "transform",
            "describe",
            "diagram",
            "presentation",
        ],
        pathPatterns: [/^assets\/.*\.(svg|png|jpe?g|webp|gif)$/i],
        capsulePrompt: [
            "[Specialist: SVG & Multimodal Asset Designer]",
            "- Store generated or transformed media under `assets/` using `image.generate` or `image.transform`.",
            "- Use `workspace.inspect_image` to load existing workspace images into vision context before describing or transforming them.",
        ].join("\n"),
    },
];

function matchDeterministicTier0(
    prompt: string,
    filePaths: readonly string[],
    profiles: readonly InBrowserSpecialistProfile[],
): InBrowserSpecialistProfile[] {
    const lowerPrompt = prompt.toLowerCase();
    const matched: InBrowserSpecialistProfile[] = [];

    for (const profile of profiles) {
        const keywordHit = profile.keywords.some((kw) => {
            const escaped = kw.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
            return new RegExp(`(?<!\\w)${escaped}(?!\\w)`, "i").test(lowerPrompt);
        });
        const pathHit =
            !keywordHit &&
            profile.pathPatterns.some((re) =>
                filePaths.some((p) => re.test(p) && lowerPrompt.includes(p.toLowerCase())),
            );
        if (keywordHit || pathHit) {
            matched.push(profile);
        }
    }

    return matched.sort((a, b) => b.priority - a.priority).slice(0, 2);
}

const SECRET_TOKEN_RE =
    /(sk-[A-Za-z0-9_-]{20,}|gsk_[A-Za-z0-9_-]{20,}|apikey_[A-Za-z0-9_-]{20,}|ghp_[A-Za-z0-9]{20,}|AIza[0-9A-Za-z_-]{30,}|Bearer\s+[A-Za-z0-9_.~+/-]+=*)/gi;

export function redactClassifierSecrets(text: string): string {
    return (text || "").replace(SECRET_TOKEN_RE, "<REDACTED>").slice(-3000);
}

function buildDecisionRequestPayload(
    decision: DecisionServiceConfigSpec,
    contextText: string,
    profiles: readonly InBrowserSpecialistProfile[],
): Record<string, unknown> {
    if (decision.mode === "typesafe") {
        const predicates: Record<string, string> = {};
        for (const p of profiles) {
            predicates[p.id] = `${p.title}: ${p.keywords.join(", ")}`;
        }
        return {
            model: decision.model || "jev-1.14.0",
            mode: "multi_predicate",
            context: contextText,
            predicates,
        };
    }
    return {
        model:
            decision.model ||
            (decision.mode === "local-laya" ? "laya-latest" : "gpt-6-luna"),
        input: contextText,
        questions: profiles.map((p) => ({
            type: "predicate",
            name: p.id,
            instructions: `${p.title} (${p.keywords.join(", ")})`,
        })),
    };
}

function parseDecisionScoresMap(raw: unknown): Record<string, number> {
    if (typeof raw !== "object" || raw === null) return {};
    const obj = raw as {
        probabilities?: Record<string, unknown>;
        answers?: Array<{ type?: string; name?: string; probability?: unknown }>;
    };
    const scores: Record<string, number> = {};
    if (obj.probabilities && typeof obj.probabilities === "object") {
        for (const [k, v] of Object.entries(obj.probabilities)) {
            const num = Number(v);
            if (Number.isFinite(num)) scores[k] = num;
        }
    }
    for (const ans of obj.answers ?? []) {
        const num = Number(ans.probability);
        if (typeof ans.name === "string" && Number.isFinite(num)) {
            scores[ans.name] = num;
        }
    }
    return scores;
}

function extractMatchedSpecialistIds(
    raw: unknown,
    profiles: readonly InBrowserSpecialistProfile[],
    threshold: number,
): string[] {
    const scores = parseDecisionScoresMap(raw);
    return profiles
        .filter((p) => (scores[p.id] ?? 0) >= threshold)
        .sort((a, b) => (scores[b.id] ?? 0) - (scores[a.id] ?? 0))
        .slice(0, 2)
        .map((p) => p.id);
}

function resolveDecisionRequestCredentials(
    decision: DecisionServiceConfigSpec | undefined,
    chatApiKey: string | undefined,
): { readonly ok: true; readonly apiKey: string } | { readonly ok: false; readonly reason: string } {
    if (!decision || decision.mode === "tier0-only") {
        return { ok: false, reason: "tier0_only" };
    }
    const apiKey =
        decision.apiKey?.trim() ||
        (decision.mode === "openai-decisions" ? chatApiKey?.trim() ?? "" : "");
    if (decision.mode !== "local-laya" && !apiKey) {
        return { ok: false, reason: "missing_api_key" };
    }
    return { ok: true, apiKey };
}

function resolveDecisionEndpointUrl(rawUrl: string): string {
    const trimmed = rawUrl.trim();
    const origin = (globalThis as { location?: { origin?: string } }).location?.origin;
    if (
        typeof origin === "string" &&
        origin.startsWith("http") &&
        trimmed === "https://api.typesafe.ai/v1/jev/decide"
    ) {
        return `${origin}/api/proxy/typesafe`;
    }
    return trimmed;
}

/**
 * Creates a live Tier-1 System-1 Decision API adapter supporting TypeSafe (`jev-1.14.0`),
 * OpenAI Decisions API (`gpt-6-luna`), and Local Laya (`laya-latest`), with automatic
 * `"undecided"` fallback to Tier-0 deterministic rules when `mode === "tier0-only"`,
 * missing credentials, low confidence, or network/timeout errors.
 */
export function createDecisionClassifierAdapter(
    getConfig: () =>
        | {
              readonly decision?: DecisionServiceConfigSpec;
              readonly chatApiKey?: string;
          }
        | undefined,
): OptionalClassifierAdapter {
    const unreachableEndpoints = new Set<string>();
    return async (prompt, filePaths, profiles, signal) => {
        const cfg = getConfig();
        const creds = resolveDecisionRequestCredentials(cfg?.decision, cfg?.chatApiKey);
        if (!creds.ok || !cfg?.decision) {
            return { status: "undecided", reason: creds.ok ? "tier0_only" : creds.reason };
        }
        const decision = cfg.decision;
        const targetUrl = resolveDecisionEndpointUrl(decision.endpointUrl);
        if (
            typeof globalThis.fetch !== "function" ||
            !targetUrl ||
            unreachableEndpoints.has(targetUrl)
        ) {
            return { status: "undecided", reason: "endpoint_unavailable" };
        }

        const contextText = redactClassifierSecrets(
            `${prompt}\n[Workspace files: ${filePaths.slice(0, 20).join(", ")}]`,
        );
        const headers: Record<string, string> = {
            "Content-Type": "application/json",
            ...(creds.apiKey ? { Authorization: `Bearer ${creds.apiKey}` } : {}),
        };
        try {
            const resp = await globalThis.fetch(targetUrl, {
                method: "POST",
                headers,
                body: JSON.stringify(
                    buildDecisionRequestPayload(decision, contextText, profiles),
                ),
                signal,
            });
            if (!resp.ok) {
                unreachableEndpoints.add(targetUrl);
                return { status: "undecided", reason: `http_${resp.status}` };
            }
            const matchedIds = extractMatchedSpecialistIds(
                await resp.json(),
                profiles,
                decision.threshold ?? 0.75,
            );
            return matchedIds.length > 0
                ? { status: "matched", specialistIds: matchedIds }
                : { status: "undecided", reason: "below_threshold" };
        } catch {
            unreachableEndpoints.add(targetUrl);
            return { status: "undecided", reason: "network_error" };
        }
    };
}

export class VelesHarnessRouter {
    private readonly profiles: readonly InBrowserSpecialistProfile[];
    private readonly classifier?: OptionalClassifierAdapter;
    private readonly timeoutMsOrGetter: number | (() => number);

    constructor(
        profiles: readonly InBrowserSpecialistProfile[] = DEFAULT_BROWSER_SPECIALISTS,
        classifier?: OptionalClassifierAdapter,
        timeoutMs: number | (() => number) = 800,
    ) {
        this.profiles = profiles;
        this.classifier = classifier;
        this.timeoutMsOrGetter = timeoutMs;
    }

    private resolveTimeoutMs(): number {
        const raw =
            typeof this.timeoutMsOrGetter === "function"
                ? this.timeoutMsOrGetter()
                : this.timeoutMsOrGetter;
        return Number.isFinite(raw) && raw > 0 ? raw : 800;
    }

    public selectTier0Capsules(
        prompt: string,
        filePaths: readonly string[],
    ): InBrowserSpecialistProfile[] {
        return matchDeterministicTier0(prompt, filePaths, this.profiles);
    }

    public async routeWithOptionalClassifier(
        prompt: string,
        filePaths: readonly string[],
    ): Promise<{
        readonly source: "tier1_classifier" | "tier0_deterministic";
        readonly profiles: readonly InBrowserSpecialistProfile[];
    }> {
        if (this.classifier) {
            const ctrl = new AbortController();
            let timer: ReturnType<typeof setTimeout> | undefined;
            const timeoutMs = this.resolveTimeoutMs();
            const deadline = new Promise<ClassifierDecision>((resolve) => {
                timer = setTimeout(() => {
                    resolve({ status: "undecided", reason: "timeout" });
                    ctrl.abort();
                }, timeoutMs);
            });
            try {
                const res = await Promise.race([
                    this.classifier(prompt, filePaths, this.profiles, ctrl.signal),
                    deadline,
                ]);
                if (res.status === "matched" && res.specialistIds.length > 0) {
                    const picked = this.profiles.filter((p) =>
                        res.specialistIds.includes(p.id),
                    );
                    if (picked.length > 0) {
                        return { source: "tier1_classifier", profiles: picked.slice(0, 2) };
                    }
                }
            } catch {
                // Explicit "undecided" fallback on timeout or network failure
            } finally {
                clearTimeout(timer);
            }
        }

        return {
            source: "tier0_deterministic",
            profiles: this.selectTier0Capsules(prompt, filePaths),
        };
    }
}
