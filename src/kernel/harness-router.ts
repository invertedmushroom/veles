/**
 * @module SYS-KERNEL/harness-router
 * In-Browser Runtime Harness Router (Layer 2 of ContextBuilder).
 * - Tier 0: Deterministic keyword & workspace path/extension matching (0ms, offline).
 * - Tier 1: Optional bounded classifier adapter with explicit `"undecided"` fallback
 *   on timeout or network error so Veles never depends on a second service to function.
 * Cyclomatic complexity V(G) <= 10 per function.
 */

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
            "- Organize multi-file apps/games under `preview/index.html`, `preview/style.css`, and `scripts/app.js` (or `preview/script.js`).",
            "- Always reference workspace images by their exact workspace path (e.g. `<img src=\"assets/horse.png\">`) in both HTML and JS.",
            "- Use `requestAnimationFrame` with delta-time clamping for games, and attach DOM listeners safely.",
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
            "- Inspect the current OPFS file via `workspace.read_file` before proposing edits, especially if a `[DRIFT NOTE]` is present.",
            "- Verify DOM element IDs and script load order inside `preview/index.html`.",
            "- Remember the preview runs in an opaque origin (`origin === \"null\"` without `allow-same-origin`): never call `localStorage`, `sessionStorage`, or `indexedDB` directly in preview code.",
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

export class VelesHarnessRouter {
    private readonly profiles: readonly InBrowserSpecialistProfile[];
    private readonly classifier?: OptionalClassifierAdapter;
    private readonly timeoutMs: number;

    constructor(
        profiles: readonly InBrowserSpecialistProfile[] = DEFAULT_BROWSER_SPECIALISTS,
        classifier?: OptionalClassifierAdapter,
        timeoutMs = 800,
    ) {
        this.profiles = profiles;
        this.classifier = classifier;
        this.timeoutMs = timeoutMs;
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
            const deadline = new Promise<ClassifierDecision>((resolve) => {
                timer = setTimeout(() => {
                    resolve({ status: "undecided", reason: "timeout" });
                    ctrl.abort();
                }, this.timeoutMs);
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
