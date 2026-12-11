import assert from "node:assert/strict";
import { describe, it } from "node:test";
import vm from "node:vm";
import {
  PROGRAM_CHANNEL,
  PROGRAM_LIMITS,
  beginProgramRun,
  parseProgramArgs,
  parseProgramFrameMessage,
  reduceProgramRun,
  type ProgramEvent,
  type ProgramLimits,
} from "../src/protocol/program.ts";
import type { MessageEventLike, SandboxIframeLike } from "../src/ui/preview-sandbox.ts";
import {
  PROGRAM_FRAME_POLICY,
  ProgramHost,
  programWorkerSource,
  type ProgramEnvironmentLike,
} from "../src/ui/program-host.ts";
import { wasiProgramWorker, type WasiWorkerScope } from "../src/ui/wasi-worker.ts";
import {
  echoListProgram,
  exitProgram,
  floodProgram,
  foreignImportProgram,
  libraryModule,
  printGrowPrintProgram,
  printProgram,
  trapProgram,
  unsupportedCallProgram,
} from "./wasm-fixtures.ts";

const TERMINAL = new Set(["exited", "crashed", "rejected", "killed"]);

interface RunOptions {
  readonly args?: readonly string[];
  readonly env?: Record<string, string>;
  readonly limits?: Partial<ProgramLimits>;
  readonly install?: (scope: WasiWorkerScope) => void;
}

/** Drives the worker entry directly: resolves with every event up to the terminal one. */
function runProgram(bytes: Uint8Array, options: RunOptions = {}): Promise<ProgramEvent[]> {
  return new Promise((resolve) => {
    const events: ProgramEvent[] = [];
    const scope: WasiWorkerScope = {
      onmessage: null,
      postMessage(message) {
        events.push(message as ProgramEvent);
        if (TERMINAL.has((message as ProgramEvent).type)) resolve(events);
      },
    };
    (options.install ?? wasiProgramWorker)(scope);
    scope.onmessage!({
      data: {
        bytes,
        args: options.args ?? ["program.wasm"],
        env: options.env ?? {},
        limits: { ...PROGRAM_LIMITS, ...options.limits },
      },
    });
  });
}

function outputOf(events: readonly ProgramEvent[], stream: "stdout" | "stderr" = "stdout"): string {
  return events.map((event) => (event.type === "output" && event.stream === stream ? event.text : "")).join("");
}

describe("WASI program worker", () => {
  it("runs a command, reports its streams in order, and exits 0", async () => {
    const events = await runProgram(printProgram("hello from wasi\n"));
    assert.deepEqual(events, [
      { type: "started" },
      { type: "output", stream: "stdout", text: "hello from wasi\n" },
      { type: "exited", code: 0, unsupportedCalls: [] },
    ]);
    assert.equal(outputOf(await runProgram(printProgram("warning\n", 2)), "stderr"), "warning\n");
  });

  it("passes arguments and environment to the program", async () => {
    const args = await runProgram(echoListProgram("args"), { args: ["tool.wasm", "first", "two words"] });
    assert.equal(outputOf(args), "tool.wasm\0first\0two words\0");
    const env = await runProgram(echoListProgram("environ"), { env: { NAME: "veles", EMPTY: "" } });
    assert.equal(outputOf(env), "NAME=veles\0EMPTY=\0");
  });

  it("reports the exit code a program requests and the trap a program hits", async () => {
    assert.deepEqual((await runProgram(exitProgram(7))).at(-1), { type: "exited", code: 7, unsupportedCalls: [] });
    const crashed = (await runProgram(trapProgram())).at(-1)!;
    assert.equal(crashed.type, "crashed");
    assert.match((crashed as { message: string }).message, /unreachable/i);
  });

  it("keeps writing correct output after the program grows its memory", async () => {
    const events = await runProgram(printGrowPrintProgram("after growth\n"));
    assert.equal(outputOf(events), "after growth\nafter growth\n");
    assert.equal(events.at(-1)!.type, "exited");
  });

  it("stops a program at the output limit and at the memory limit", async () => {
    const flooded = await runProgram(floodProgram("0123456789abcdef\n"), { limits: { maxOutputBytes: 4096 } });
    assert.deepEqual(flooded.at(-1), { type: "killed", reason: "output_limit" });
    assert.ok(outputOf(flooded).length <= 4096);
    assert.ok(outputOf(flooded).length >= 4096 - 17);

    const grown = await runProgram(printGrowPrintProgram("x\n"), { limits: { maxMemoryBytes: 65536 } });
    assert.equal(outputOf(grown), "x\n");
    assert.deepEqual(grown.at(-1), { type: "killed", reason: "memory_limit" });

    const tooLargeAtStart = await runProgram(printProgram("x\n"), { limits: { maxMemoryBytes: 1024 } });
    assert.deepEqual(tooLargeAtStart, [{ type: "killed", reason: "memory_limit" }]);
  });

  it("answers an unimplemented system call with an error and names it", async () => {
    const events = await runProgram(unsupportedCallProgram("still running\n"));
    assert.equal(outputOf(events), "still running\n");
    assert.deepEqual(events.at(-1), { type: "exited", code: 0, unsupportedCalls: ["poll_oneoff"] });
  });

  it("rejects files that are not WASI commands with the reason, before running anything", async () => {
    const reasonFor = async (bytes: Uint8Array) => {
      const events = await runProgram(bytes);
      assert.equal(events.length, 1);
      assert.equal(events[0]!.type, "rejected");
      return (events[0] as { reason: string }).reason;
    };
    assert.match(await reasonFor(new Uint8Array([1, 2, 3, 4])), /not a valid WebAssembly module/);
    assert.match(await reasonFor(libraryModule()), /no _start entry point/);
    assert.match(await reasonFor(foreignImportProgram()), /imports "env".*JavaScript file/);
  });

  it("serializes into a self-contained Worker script", async () => {
    const context = vm.createContext({ WebAssembly, TextEncoder, TextDecoder, performance, crypto });
    const events = await runProgram(printProgram("from an empty scope\n"), {
      install: (scope) => {
        context.self = scope;
        vm.runInContext(programWorkerSource(), context);
      },
    });
    assert.equal(outputOf(events), "from an empty scope\n");
    assert.equal(events.at(-1)!.type, "exited");
  });
});

interface FakeFrame extends SandboxIframeLike {
  readonly posted: unknown[];
  removed: boolean;
}

function createFakeEnvironment() {
  const frames: FakeFrame[] = [];
  const listeners = new Set<(event: MessageEventLike) => void>();
  const timers = new Map<number, () => void>();
  let nextTimer = 0;
  const env: ProgramEnvironmentLike = {
    createIframe() {
      const posted: unknown[] = [];
      const frame: FakeFrame = {
        sandbox: "",
        srcdoc: "",
        posted,
        removed: false,
        contentWindow: { postMessage: (message: unknown) => posted.push(message) },
        remove() {
          frame.removed = true;
        },
      };
      frames.push(frame);
      return frame;
    },
    addMessageListener(handler) {
      listeners.add(handler);
      return () => listeners.delete(handler);
    },
    setTimer(callback) {
      nextTimer += 1;
      timers.set(nextTimer, callback);
      return nextTimer;
    },
    clearTimer: (handle) => timers.delete(handle as number),
  };
  const deliver = (frame: FakeFrame, generation: number, message: object, overrides: Partial<MessageEventLike> = {}) => {
    const event = {
      source: frame.contentWindow,
      origin: "null",
      data: { channel: PROGRAM_CHANNEL, generation, ...message },
      ...overrides,
    };
    for (const listener of [...listeners]) listener(event);
  };
  return { env, frames, listeners, timers, deliver };
}

describe("ProgramHost", () => {
  const request = { bytes: printProgram("hi\n"), args: ["hi.wasm"], env: {} };

  it("starts the program in an isolated frame only after the frame is ready, then tears everything down at exit", () => {
    const fake = createFakeEnvironment();
    const events: ProgramEvent[] = [];
    const host = new ProgramHost(fake.env, (event) => events.push(event));
    const generation = host.start(request);
    const frame = fake.frames[0]!;

    assert.equal(frame.sandbox, "allow-scripts");
    assert.ok(frame.srcdoc.includes(PROGRAM_FRAME_POLICY));
    assert.equal(/connect-src|allow-same-origin/.test(PROGRAM_FRAME_POLICY), false);
    assert.deepEqual(frame.posted, []);

    fake.deliver(frame, generation, { type: "ready" });
    assert.deepEqual(frame.posted, [{
      channel: PROGRAM_CHANNEL,
      generation,
      type: "start",
      request: { ...request, limits: PROGRAM_LIMITS },
    }]);

    fake.deliver(frame, generation, { type: "started" });
    fake.deliver(frame, generation, { type: "output", stream: "stdout", text: "hi\n" });
    fake.deliver(frame, generation, { type: "exited", code: 0, unsupportedCalls: [] });
    fake.deliver(frame, generation, { type: "output", stream: "stdout", text: "late\n" });

    assert.deepEqual(events.map((event) => event.type), ["started", "output", "exited"]);
    assert.equal(frame.removed, true);
    assert.equal(fake.listeners.size, 0);
    assert.equal(fake.timers.size, 0);
    assert.equal(host.isRunning, false);
  });

  it("ignores messages from another window, another origin, or another generation", () => {
    const fake = createFakeEnvironment();
    const events: ProgramEvent[] = [];
    const host = new ProgramHost(fake.env, (event) => events.push(event));
    const generation = host.start(request);
    const frame = fake.frames[0]!;
    const exited = { type: "exited", code: 0, unsupportedCalls: [] };

    fake.deliver(frame, generation, exited, { source: {} });
    fake.deliver(frame, generation, exited, { origin: "https://example.com" });
    fake.deliver(frame, generation + 1, exited);
    fake.deliver(frame, generation, { type: "killed", reason: "user" });

    assert.deepEqual(events, []);
    assert.equal(host.isRunning, true);
    host.dispose();
  });

  it("stops a program on the time limit and on request, each exactly once", () => {
    const fake = createFakeEnvironment();
    const events: ProgramEvent[] = [];
    const host = new ProgramHost(fake.env, (event) => events.push(event));

    host.start(request);
    [...fake.timers.values()][0]!();
    assert.deepEqual(events, [{ type: "killed", reason: "timeout" }]);
    assert.equal(fake.frames[0]!.removed, true);

    host.start(request);
    assert.throws(() => host.start(request), /ERR_PROGRAM_ALREADY_RUNNING/);
    host.kill();
    host.kill();
    assert.deepEqual(events.slice(1), [{ type: "killed", reason: "user" }]);
    assert.equal(fake.frames[1]!.removed, true);
    assert.equal(fake.timers.size, 0);
  });

  it("refuses an oversized program without creating a frame, and releases its frame silently on dispose", () => {
    const fake = createFakeEnvironment();
    const events: ProgramEvent[] = [];
    const host = new ProgramHost(fake.env, (event) => events.push(event), { ...PROGRAM_LIMITS, maxProgramBytes: 8 });

    host.start(request);
    assert.equal(fake.frames.length, 0);
    assert.equal(events[0]!.type, "rejected");

    const small = new ProgramHost(fake.env, (event) => events.push(event));
    small.start(request);
    small.dispose();
    small.dispose();
    assert.equal(fake.frames[0]!.removed, true);
    assert.equal(fake.listeners.size, 0);
    assert.equal(events.length, 1);
    assert.throws(() => small.start(request), /ERR_PROGRAM_HOST_DISPOSED/);
  });
});

describe("program protocol", () => {
  it("accepts only well-formed frame messages and never a host-only stop reason", () => {
    const wrap = (message: object) => ({ channel: PROGRAM_CHANNEL, generation: 3, ...message });
    assert.deepEqual(parseProgramFrameMessage(wrap({ type: "ready" }), 3), { type: "ready" });
    assert.deepEqual(
      parseProgramFrameMessage(wrap({ type: "killed", reason: "output_limit" }), 3),
      { type: "killed", reason: "output_limit" },
    );
    for (const bad of [
      wrap({ type: "killed", reason: "user" }),
      wrap({ type: "killed", reason: "timeout" }),
      wrap({ type: "exited", code: "0" }),
      wrap({ type: "output", stream: "stdin", text: "x" }),
      wrap({ type: "toString" }),
      { channel: "veles:preview", generation: 3, type: "ready" },
      null,
    ]) {
      assert.equal(parseProgramFrameMessage(bad, 3), null);
    }
  });

  it("projects a run from loading to its outcome and ignores events after it ends", () => {
    let view = beginProgramRun();
    view = reduceProgramRun(view, { type: "output", stream: "stdout", text: "too early" });
    view = reduceProgramRun(view, { type: "started" });
    view = reduceProgramRun(view, { type: "output", stream: "stdout", text: "a" });
    view = reduceProgramRun(view, { type: "output", stream: "stdout", text: "b" });
    view = reduceProgramRun(view, { type: "output", stream: "stderr", text: "c" });
    assert.deepEqual(view.segments, [{ stream: "stdout", text: "ab" }, { stream: "stderr", text: "c" }]);

    view = reduceProgramRun(view, { type: "exited", code: 2, unsupportedCalls: ["poll_oneoff"] });
    assert.equal(view.status, "exited");
    assert.match(view.detail, /code 2.*poll_oneoff/);
    assert.equal(reduceProgramRun(view, { type: "killed", reason: "user" }), view);

    const rejected = reduceProgramRun(beginProgramRun(), { type: "rejected", reason: "It has no _start entry point." });
    assert.equal(rejected.status, "rejected");
    const timedOut = reduceProgramRun(beginProgramRun(), { type: "killed", reason: "timeout" });
    assert.match(timedOut.detail, /30 s time limit/);
  });

  it("caps retained output and marks it truncated", () => {
    const limits = { ...PROGRAM_LIMITS, maxOutputBytes: 5 };
    let view = reduceProgramRun(beginProgramRun(), { type: "started" }, limits);
    view = reduceProgramRun(view, { type: "output", stream: "stdout", text: "abc" }, limits);
    assert.equal(view.truncated, false);
    view = reduceProgramRun(view, { type: "output", stream: "stdout", text: "defgh" }, limits);
    view = reduceProgramRun(view, { type: "output", stream: "stderr", text: "more" }, limits);
    assert.deepEqual(view.segments, [{ stream: "stdout", text: "abcde" }]);
    assert.equal(view.truncated, true);
  });

  it("splits a command line into arguments with quoted groups", () => {
    assert.deepEqual(parseProgramArgs('  one "two words" --flag=3 "a \\"quoted\\" bit" '), [
      "one",
      "two words",
      "--flag=3",
      'a "quoted" bit',
    ]);
    assert.deepEqual(parseProgramArgs("   "), []);
  });
});
