/**
 * Hand-assembled WebAssembly modules for program-runner tests, shared by the
 * Node suite and the Chromium suite. Each is a WASI preview1 command unless its
 * name says otherwise. All imported functions take and return i32 values.
 */

const WASI = "wasi_snapshot_preview1";

function uleb(value: number): number[] {
  const out: number[] = [];
  do {
    let byte = value & 0x7f;
    value >>>= 7;
    if (value) byte |= 0x80;
    out.push(byte);
  } while (value);
  return out;
}

function sleb(value: number): number[] {
  const out: number[] = [];
  for (;;) {
    const byte = value & 0x7f;
    value >>= 7;
    const done = (value === 0 && (byte & 0x40) === 0) || (value === -1 && (byte & 0x40) !== 0);
    out.push(done ? byte : byte | 0x80);
    if (done) return out;
  }
}

const utf8 = (text: string): number[] => [...new TextEncoder().encode(text)];
const name = (text: string): number[] => [...uleb(utf8(text).length), ...utf8(text)];
const vector = (items: readonly number[][]): number[] => [...uleb(items.length), ...items.flat()];
const section = (id: number, body: readonly number[]): number[] => [id, ...uleb(body.length), ...body];
const i32Word = (value: number): number[] => [value & 0xff, (value >>> 8) & 0xff, (value >>> 16) & 0xff, (value >>> 24) & 0xff];

const I32 = 0x7f;
const constant = (value: number): number[] => [0x41, ...sleb(value)];
const call = (index: number): number[] => [0x10, ...uleb(index)];
const DROP = [0x1a];
const UNREACHABLE = [0x00];
const STORE = [0x36, 0x02, 0x00];
const LOAD = [0x28, 0x02, 0x00];
const GROW_ONE_PAGE = [...constant(1), 0x40, 0x00, ...DROP];
const forever = (body: readonly number[]): number[] => [0x03, 0x40, ...body, 0x0c, 0x00, 0x0b];

interface ImportSpec {
  readonly module?: string;
  readonly name: string;
  readonly params: number;
  readonly results: number;
}

interface ModuleSpec {
  readonly imports?: readonly ImportSpec[];
  readonly body: readonly number[];
  readonly data?: readonly { readonly offset: number; readonly bytes: readonly number[] }[];
  readonly entry?: string;
}

function assemble({ imports = [], body, data = [], entry = "_start" }: ModuleSpec): Uint8Array {
  const types = [
    ...imports.map((spec) => [0x60, ...vector(Array(spec.params).fill([I32])), ...vector(Array(spec.results).fill([I32]))]),
    [0x60, 0x00, 0x00],
  ];
  const importEntries = imports.map((spec, index) => [...name(spec.module ?? WASI), ...name(spec.name), 0x00, ...uleb(index)]);
  const code = [0x00, ...body, 0x0b];
  const segments = data.map((segment) => [0x00, ...constant(segment.offset), 0x0b, ...uleb(segment.bytes.length), ...segment.bytes]);
  return Uint8Array.from([
    0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00,
    ...section(1, vector(types)),
    ...(imports.length ? section(2, vector(importEntries)) : []),
    ...section(3, vector([uleb(imports.length)])),
    ...section(5, vector([[0x00, 0x01]])),
    ...section(7, vector([[...name("memory"), 0x02, 0x00], [...name(entry), 0x00, ...uleb(imports.length)]])),
    ...section(10, vector([[...uleb(code.length), ...code]])),
    ...(segments.length ? section(11, vector(segments)) : []),
  ]);
}

const FD_WRITE: ImportSpec = { name: "fd_write", params: 4, results: 1 };
const TEXT_AT = 32;

/** Writes `text` to `fd` through an iovec at address 0; `fdWriteIndex` is the import index of fd_write. */
function printCode(fd: number, fdWriteIndex: number): number[] {
  return [...constant(fd), ...constant(0), ...constant(1), ...constant(8), ...call(fdWriteIndex), ...DROP];
}

function textData(text: string) {
  const bytes = utf8(text);
  return [{ offset: 0, bytes: [...i32Word(TEXT_AT), ...i32Word(bytes.length)] }, { offset: TEXT_AT, bytes }];
}

export function printProgram(text: string, fd = 1): Uint8Array {
  return assemble({ imports: [FD_WRITE], body: printCode(fd, 0), data: textData(text) });
}

export function exitProgram(code: number): Uint8Array {
  return assemble({ imports: [{ name: "proc_exit", params: 1, results: 0 }], body: [...constant(code), ...call(0)] });
}

/** Prints, grows its memory by one page, then prints again. */
export function printGrowPrintProgram(text: string): Uint8Array {
  return assemble({
    imports: [FD_WRITE],
    body: [...printCode(1, 0), ...GROW_ONE_PAGE, ...printCode(1, 0)],
    data: textData(text),
  });
}

export function floodProgram(line: string): Uint8Array {
  return assemble({ imports: [FD_WRITE], body: forever(printCode(1, 0)), data: textData(line) });
}

export function spinProgram(): Uint8Array {
  return assemble({ body: forever([]) });
}

export function trapProgram(): Uint8Array {
  return assemble({ body: UNREACHABLE });
}

/** Calls a WASI function the runner does not implement, then prints `text`. */
export function unsupportedCallProgram(text: string): Uint8Array {
  return assemble({
    imports: [FD_WRITE, { name: "poll_oneoff", params: 4, results: 1 }],
    body: [...constant(0), ...constant(0), ...constant(0), ...constant(0), ...call(1), ...DROP, ...printCode(1, 0)],
    data: textData(text),
  });
}

/** Prints its NUL-terminated arguments ("args") or environment entries ("environ") back to stdout. */
export function echoListProgram(list: "args" | "environ"): Uint8Array {
  const sizesAt = 16;
  const pointersAt = 64;
  const bufferAt = 256;
  return assemble({
    imports: [
      FD_WRITE,
      { name: `${list}_sizes_get`, params: 2, results: 1 },
      { name: `${list}_get`, params: 2, results: 1 },
    ],
    body: [
      ...constant(sizesAt), ...constant(sizesAt + 4), ...call(1), ...DROP,
      ...constant(pointersAt), ...constant(bufferAt), ...call(2), ...DROP,
      ...constant(0), ...constant(bufferAt), ...STORE,
      ...constant(4), ...constant(sizesAt + 4), ...LOAD, ...STORE,
      ...printCode(1, 0),
    ],
  });
}

/** A valid module with no `_start`: a library, not a command. */
export function libraryModule(): Uint8Array {
  return assemble({ body: [], entry: "add" });
}

/** A command that needs a non-WASI host module, as Emscripten and wasm-bindgen output does. */
export function foreignImportProgram(): Uint8Array {
  return assemble({ imports: [{ module: "env", name: "emscripten_notify_memory_growth", params: 1, results: 0 }], body: [] });
}
