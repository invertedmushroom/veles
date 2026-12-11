/**
 * @module SYS-PROTO/program
 * Wire contract between the workbench and the isolated WASI program frame, and
 * the pure run projection the UI renders. Messages from the frame are untrusted.
 * Cyclomatic complexity V(G) <= 10 per function.
 */

export const PROGRAM_CHANNEL = "veles:program";

export interface ProgramLimits {
  readonly maxProgramBytes: number;
  readonly maxRunMs: number;
  readonly maxOutputBytes: number;
  /** Checked at start and on each host call; growth between calls is not observed. */
  readonly maxMemoryBytes: number;
}

export const PROGRAM_LIMITS: ProgramLimits = {
  maxProgramBytes: 32 * 1024 * 1024,
  maxRunMs: 30_000,
  maxOutputBytes: 1024 * 1024,
  maxMemoryBytes: 256 * 1024 * 1024,
};

export type ProgramStream = "stdout" | "stderr";
export type ProgramKillReason = "user" | "timeout" | "output_limit" | "memory_limit";

export interface ProgramStartRequest {
  readonly bytes: Uint8Array;
  readonly args: readonly string[];
  readonly env: Readonly<Record<string, string>>;
}

export interface ProgramWorkerRequest extends ProgramStartRequest {
  readonly limits: ProgramLimits;
}

export type ProgramEvent =
  | { readonly type: "started" }
  | { readonly type: "output"; readonly stream: ProgramStream; readonly text: string }
  | { readonly type: "exited"; readonly code: number; readonly unsupportedCalls: readonly string[] }
  | { readonly type: "crashed"; readonly message: string; readonly unsupportedCalls: readonly string[] }
  | { readonly type: "rejected"; readonly reason: string }
  | { readonly type: "killed"; readonly reason: ProgramKillReason };

export type ProgramFrameMessage = ProgramEvent | { readonly type: "ready" };

const MAX_DETAIL_CHARS = 600;
const MAX_UNSUPPORTED_CALLS = 32;

type Fields = Record<string, unknown>;

function boundedText(value: unknown): string | null {
  return typeof value === "string" ? value.slice(0, MAX_DETAIL_CHARS) : null;
}

function callNames(value: unknown): readonly string[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((name): name is string => typeof name === "string")
    .slice(0, MAX_UNSUPPORTED_CALLS)
    .map((name) => name.slice(0, 64));
}

const FRAME_MESSAGE_PARSERS: Readonly<Record<string, (fields: Fields) => ProgramFrameMessage | null>> = {
  ready: () => ({ type: "ready" }),
  started: () => ({ type: "started" }),
  output(fields) {
    if (fields.stream !== "stdout" && fields.stream !== "stderr") return null;
    return typeof fields.text === "string" ? { type: "output", stream: fields.stream, text: fields.text } : null;
  },
  exited(fields) {
    if (typeof fields.code !== "number" || !Number.isInteger(fields.code)) return null;
    return { type: "exited", code: fields.code, unsupportedCalls: callNames(fields.unsupportedCalls) };
  },
  crashed(fields) {
    const message = boundedText(fields.message);
    return message === null ? null : { type: "crashed", message, unsupportedCalls: callNames(fields.unsupportedCalls) };
  },
  rejected(fields) {
    const reason = boundedText(fields.reason);
    return reason === null ? null : { type: "rejected", reason };
  },
  // Only limits the program itself can hit; user and timeout stops originate in the host.
  killed(fields) {
    if (fields.reason !== "output_limit" && fields.reason !== "memory_limit") return null;
    return { type: "killed", reason: fields.reason };
  },
};

export function parseProgramFrameMessage(raw: unknown, generation: number): ProgramFrameMessage | null {
  if (typeof raw !== "object" || raw === null) return null;
  const fields = raw as Fields;
  if (fields.channel !== PROGRAM_CHANNEL || fields.generation !== generation) return null;
  if (typeof fields.type !== "string" || !Object.hasOwn(FRAME_MESSAGE_PARSERS, fields.type)) return null;
  return FRAME_MESSAGE_PARSERS[fields.type]!(fields);
}

export function isProgramPath(path: string | null | undefined): path is string {
  return typeof path === "string" && /\.wasm$/i.test(path);
}

/** Splits a command line on whitespace; double quotes group words and `\` escapes inside them. */
export function parseProgramArgs(commandLine: string): string[] {
  const args: string[] = [];
  for (const match of commandLine.matchAll(/"((?:[^"\\]|\\.)*)"|(\S+)/g)) {
    args.push(match[1] !== undefined ? match[1].replace(/\\(.)/g, "$1") : match[2]!);
  }
  return args;
}

export type ProgramRunStatus = "idle" | "loading" | "running" | "exited" | "crashed" | "killed" | "rejected";

export interface ProgramOutputSegment {
  readonly stream: ProgramStream;
  readonly text: string;
}

export interface ProgramRunView {
  readonly status: ProgramRunStatus;
  readonly segments: readonly ProgramOutputSegment[];
  readonly outputChars: number;
  readonly truncated: boolean;
  readonly detail: string;
}

export const IDLE_PROGRAM_RUN: ProgramRunView = {
  status: "idle",
  segments: [],
  outputChars: 0,
  truncated: false,
  detail: "",
};

export function beginProgramRun(): ProgramRunView {
  return { ...IDLE_PROGRAM_RUN, status: "loading", detail: "Loading program…" };
}

function unsupportedNote(calls: readonly string[]): string {
  return calls.length ? ` Unsupported system calls returned an error: ${calls.join(", ")}.` : "";
}

function megabytes(bytes: number): string {
  return `${Math.round(bytes / (1024 * 1024))} MiB`;
}

function killDetail(reason: ProgramKillReason, limits: ProgramLimits): string {
  const details: Record<ProgramKillReason, string> = {
    user: "Stopped.",
    timeout: `Stopped: it ran longer than the ${limits.maxRunMs / 1000} s time limit.`,
    output_limit: `Stopped: it printed more than the ${megabytes(limits.maxOutputBytes)} output limit.`,
    memory_limit: `Stopped: it used more than the ${megabytes(limits.maxMemoryBytes)} memory limit.`,
  };
  return details[reason];
}

function appendOutput(
  view: ProgramRunView,
  stream: ProgramStream,
  text: string,
  limits: ProgramLimits,
): ProgramRunView {
  const room = limits.maxOutputBytes - view.outputChars;
  const kept = text.slice(0, Math.max(0, room));
  if (!kept) return text ? { ...view, truncated: true } : view;
  const last = view.segments.at(-1);
  const segments = last?.stream === stream
    ? [...view.segments.slice(0, -1), { stream, text: last.text + kept }]
    : [...view.segments, { stream, text: kept }];
  return {
    ...view,
    segments,
    outputChars: view.outputChars + kept.length,
    truncated: view.truncated || kept.length < text.length,
  };
}

function finishProgramRun(
  view: ProgramRunView,
  event: Exclude<ProgramEvent, { type: "started" | "output" }>,
  limits: ProgramLimits,
): ProgramRunView {
  if (event.type === "exited") {
    return { ...view, status: "exited", detail: `Exited with code ${event.code}.${unsupportedNote(event.unsupportedCalls)}` };
  }
  if (event.type === "crashed") {
    return { ...view, status: "crashed", detail: `Crashed: ${event.message}${unsupportedNote(event.unsupportedCalls)}` };
  }
  if (event.type === "rejected") {
    return { ...view, status: "rejected", detail: `Cannot run this file. ${event.reason}` };
  }
  return { ...view, status: "killed", detail: killDetail(event.reason, limits) };
}

/** Events for a run that is idle or already finished are ignored, so late frame messages cannot reopen it. */
export function reduceProgramRun(
  view: ProgramRunView,
  event: ProgramEvent,
  limits: ProgramLimits = PROGRAM_LIMITS,
): ProgramRunView {
  if (view.status !== "loading" && view.status !== "running") return view;
  if (event.type === "started") {
    return view.status === "loading" ? { ...view, status: "running", detail: "Running…" } : view;
  }
  if (event.type === "output") {
    return view.status === "running" ? appendOutput(view, event.stream, event.text, limits) : view;
  }
  return finishProgramRun(view, event, limits);
}
