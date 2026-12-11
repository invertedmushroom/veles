/**
 * @module SYS-UI/wasi-worker
 * WASI preview1 command runner for the program frame's Worker.
 *
 * `wasiProgramWorker` is serialized with `toString()` into a `data:` Worker, so
 * its body must stay self-contained: it may reference only its parameter and
 * platform globals. Module-level values and imports are unavailable at runtime
 * (types are erased and therefore fine). `tests/program-runner.test.ts` runs the
 * serialized source in an empty context to enforce this.
 * Cyclomatic complexity V(G) <= 10 per function.
 */
import type { ProgramEvent, ProgramStream, ProgramWorkerRequest } from "../protocol/program.ts";

export interface WasiWorkerScope {
  onmessage: ((event: { readonly data: unknown }) => void) | null;
  postMessage(message: unknown): void;
}

type TerminalEvent = Exclude<ProgramEvent, { type: "started" | "output" }>;
type WasiValue = number | bigint;
type WasiCall = (...args: WasiValue[]) => number;

export function wasiProgramWorker(scope: WasiWorkerScope): void {
  const WASI_MODULE = "wasi_snapshot_preview1";
  const ERRNO = { success: 0, badf: 8, inval: 28, nosys: 52, spipe: 70 };
  const CHARACTER_DEVICE = 2;
  const FLUSH_CHARS = 8192;
  const BURST_MESSAGES = 200;
  const MESSAGE_REFILL_MS = 5;
  const RANDOM_CHUNK = 65536;

  const u32 = (value: WasiValue): number => Number(value) >>> 0;
  const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));
  const rejected = (reason: string): TerminalEvent => ({ type: "rejected", reason });

  function describeUnrunnable(module: WebAssembly.Module): string | null {
    const imports = WebAssembly.Module.imports(module);
    const foreign = imports.find((entry) => entry.module !== WASI_MODULE);
    if (foreign) {
      return `It imports "${foreign.module}", which this runner does not provide. Only WASI command-line programs run here; Emscripten and wasm-bindgen output needs its JavaScript file.`;
    }
    if (imports.some((entry) => entry.kind !== "function")) {
      return "It imports a memory, table or global from the host (for example a threaded build), which is not supported.";
    }
    const exports = WebAssembly.Module.exports(module);
    if (!exports.some((entry) => entry.name === "_start" && entry.kind === "function")) {
      return "It has no _start entry point, so it is a library rather than a WASI command-line program.";
    }
    if (!exports.some((entry) => entry.name === "memory" && entry.kind === "memory")) {
      return "It does not export its memory, which WASI programs must do.";
    }
    return null;
  }

  function createHost(request: ProgramWorkerRequest) {
    const { limits } = request;
    const encoder = new TextEncoder();
    const argv = request.args.map((arg) => encoder.encode(`${arg}\0`));
    const environ = Object.entries(request.env).map(([name, value]) => encoder.encode(`${name}=${value}\0`));
    const decoders: Record<ProgramStream, TextDecoder> = { stdout: new TextDecoder(), stderr: new TextDecoder() };
    const unsupported: string[] = [];
    let memory: WebAssembly.Memory;
    let halted: TerminalEvent | null = null;
    let pendingStream: ProgramStream = "stdout";
    let pendingText = "";
    let outputBytes = 0;
    let burst = BURST_MESSAGES;
    let lastRefill = performance.now();

    // Unwinds the program from inside a host call; `execute` reports `halted`.
    const halt = (event: TerminalEvent): never => {
      halted = event;
      throw new Error("program halted");
    };

    // Views are taken per call: growth detaches earlier buffers of a non-shared memory.
    const view = (): DataView => new DataView(memory.buffer);
    const bytesAt = (pointer: number, length: number) => new Uint8Array(memory.buffer, pointer, length);

    const flush = (): void => {
      if (!pendingText) return;
      scope.postMessage({ type: "output", stream: pendingStream, text: pendingText });
      pendingText = "";
    };

    // The Worker's event loop is blocked while the program runs, so output can
    // only be sent from inside a write. Sends are immediate up to a burst
    // allowance and size-batched beyond it.
    const mayPostNow = (): boolean => {
      const now = performance.now();
      burst = Math.min(BURST_MESSAGES, burst + (now - lastRefill) / MESSAGE_REFILL_MS);
      lastRefill = now;
      if (burst < 1) return false;
      burst -= 1;
      return true;
    };

    const append = (stream: ProgramStream, text: string): void => {
      if (!text) return;
      if (stream !== pendingStream) {
        flush();
        pendingStream = stream;
      }
      pendingText += text;
    };

    const write = (stream: ProgramStream, chunk: Uint8Array): void => {
      outputBytes += chunk.length;
      if (outputBytes > limits.maxOutputBytes) halt({ type: "killed", reason: "output_limit" });
      append(stream, decoders[stream].decode(chunk, { stream: true }));
      if (pendingText.length >= FLUSH_CHARS || mayPostNow()) flush();
    };

    const fdWrite = (fd: WasiValue, iovs: WasiValue, count: WasiValue, writtenPtr: WasiValue): number => {
      const stream = u32(fd) === 1 ? "stdout" : u32(fd) === 2 ? "stderr" : null;
      if (!stream) return ERRNO.badf;
      const data = view();
      let written = 0;
      for (let index = 0; index < u32(count); index += 1) {
        const entry = u32(iovs) + index * 8;
        const length = data.getUint32(entry + 4, true);
        write(stream, bytesAt(data.getUint32(entry, true), length));
        written += length;
      }
      data.setUint32(u32(writtenPtr), written, true);
      return ERRNO.success;
    };

    const writeSizes = (items: readonly Uint8Array[], countPtr: WasiValue, sizePtr: WasiValue): number => {
      const data = view();
      data.setUint32(u32(countPtr), items.length, true);
      data.setUint32(u32(sizePtr), items.reduce((total, item) => total + item.length, 0), true);
      return ERRNO.success;
    };

    const writeItems = (items: readonly Uint8Array[], pointersPtr: WasiValue, bufferPtr: WasiValue): number => {
      const data = view();
      let offset = u32(bufferPtr);
      items.forEach((item, index) => {
        data.setUint32(u32(pointersPtr) + index * 4, offset, true);
        bytesAt(offset, item.length).set(item);
        offset += item.length;
      });
      return ERRNO.success;
    };

    const writeClock = (clockId: WasiValue, timePtr: WasiValue): number => {
      const id = u32(clockId);
      if (id > 1) return ERRNO.inval;
      const milliseconds = id === 0 ? Date.now() : performance.now();
      const whole = Math.floor(milliseconds);
      const nanoseconds = BigInt(whole) * 1_000_000n + BigInt(Math.round((milliseconds - whole) * 1e6));
      view().setBigUint64(u32(timePtr), nanoseconds, true);
      return ERRNO.success;
    };

    const isStdio = (fd: WasiValue): boolean => u32(fd) <= 2;

    const describeStdio = (fd: WasiValue, pointer: WasiValue, size: number, typeOffset: number): number => {
      if (!isStdio(fd)) return ERRNO.badf;
      const record = bytesAt(u32(pointer), size);
      record.fill(0);
      record[typeOffset] = CHARACTER_DEVICE;
      return ERRNO.success;
    };

    const fillRandom = (pointer: WasiValue, length: WasiValue): number => {
      for (let offset = 0; offset < u32(length); offset += RANDOM_CHUNK) {
        crypto.getRandomValues(bytesAt(u32(pointer) + offset, Math.min(RANDOM_CHUNK, u32(length) - offset)));
      }
      return ERRNO.success;
    };

    // Standard streams only: no preopened directories, so every path lookup fails cleanly.
    const calls: Record<string, WasiCall> = {
      args_sizes_get: (countPtr, sizePtr) => writeSizes(argv, countPtr, sizePtr),
      args_get: (pointersPtr, bufferPtr) => writeItems(argv, pointersPtr, bufferPtr),
      environ_sizes_get: (countPtr, sizePtr) => writeSizes(environ, countPtr, sizePtr),
      environ_get: (pointersPtr, bufferPtr) => writeItems(environ, pointersPtr, bufferPtr),
      clock_time_get: (clockId, _precision, timePtr) => writeClock(clockId, timePtr),
      clock_res_get: (clockId, resolutionPtr) => {
        if (u32(clockId) > 1) return ERRNO.inval;
        view().setBigUint64(u32(resolutionPtr), 1_000_000n, true);
        return ERRNO.success;
      },
      fd_write: (fd, iovs, count, writtenPtr) => fdWrite(fd, iovs, count, writtenPtr),
      fd_read: (fd, _iovs, _count, readPtr) => {
        if (u32(fd) !== 0) return ERRNO.badf;
        view().setUint32(u32(readPtr), 0, true);
        return ERRNO.success;
      },
      fd_close: (fd) => (isStdio(fd) ? ERRNO.success : ERRNO.badf),
      fd_seek: (fd) => (isStdio(fd) ? ERRNO.spipe : ERRNO.badf),
      fd_fdstat_get: (fd, pointer) => describeStdio(fd, pointer, 24, 0),
      fd_filestat_get: (fd, pointer) => describeStdio(fd, pointer, 64, 16),
      fd_prestat_get: () => ERRNO.badf,
      fd_prestat_dir_name: () => ERRNO.badf,
      path_open: () => ERRNO.badf,
      random_get: (pointer, length) => fillRandom(pointer, length),
      sched_yield: () => ERRNO.success,
      proc_exit: (code) => halt({ type: "exited", code: u32(code), unsupportedCalls: unsupported }),
    };

    const unsupportedCall = (name: string): WasiCall => () => {
      if (!unsupported.includes(name)) unsupported.push(name);
      return ERRNO.nosys;
    };

    const guarded = (call: WasiCall): WasiCall => (...args) => {
      if (memory.buffer.byteLength > limits.maxMemoryBytes) halt({ type: "killed", reason: "memory_limit" });
      return call(...args);
    };

    return {
      imports(module: WebAssembly.Module): Record<string, WasiCall> {
        const names = WebAssembly.Module.imports(module).map((entry) => entry.name);
        return Object.fromEntries(
          names.map((name) => [name, guarded(Object.hasOwn(calls, name) ? calls[name] : unsupportedCall(name))]),
        );
      },
      attach(programMemory: WebAssembly.Memory): boolean {
        memory = programMemory;
        return memory.buffer.byteLength <= limits.maxMemoryBytes;
      },
      execute(start: () => void): TerminalEvent {
        let outcome: TerminalEvent;
        try {
          start();
          outcome = { type: "exited", code: 0, unsupportedCalls: unsupported };
        } catch (error) {
          outcome = halted ?? { type: "crashed", message: messageOf(error), unsupportedCalls: unsupported };
        }
        append("stdout", decoders.stdout.decode());
        append("stderr", decoders.stderr.decode());
        flush();
        return outcome;
      },
    };
  }

  async function run(request: ProgramWorkerRequest): Promise<TerminalEvent> {
    let module: WebAssembly.Module;
    try {
      module = await WebAssembly.compile(request.bytes as BufferSource);
    } catch (error) {
      return rejected(`It is not a valid WebAssembly module: ${messageOf(error)}`);
    }
    const problem = describeUnrunnable(module);
    if (problem) return rejected(problem);
    const host = createHost(request);
    let instance: WebAssembly.Instance;
    try {
      instance = await WebAssembly.instantiate(module, { [WASI_MODULE]: host.imports(module) });
    } catch (error) {
      return rejected(`It could not be linked: ${messageOf(error)}`);
    }
    if (!host.attach(instance.exports.memory as WebAssembly.Memory)) {
      return { type: "killed", reason: "memory_limit" };
    }
    scope.postMessage({ type: "started" });
    return host.execute(instance.exports._start as () => void);
  }

  scope.onmessage = (event) => {
    scope.onmessage = null;
    void run(event.data as ProgramWorkerRequest).then(
      (outcome) => scope.postMessage(outcome),
      (error) => scope.postMessage({ type: "crashed", message: messageOf(error), unsupportedCalls: [] }),
    );
  };
}
