import { build } from "vite";

// Bundle the compiler's ES module as a classic script so file:// and the
// workbench's inline-script preview can open the same offline example.
export async function bundleBoardPreview(emitted: string, adapter: string): Promise<string> {
  const modules = new Map([
    ["virtual:board-entry", `import board from "virtual:compiled-board";\n${adapter}\nexport default bindBoardMove(board.move);`],
    ["virtual:compiled-board", emitted],
  ]);
  const output = await build({
    configFile: false,
    logLevel: "silent",
    plugins: [{
      name: "bend-board-example",
      resolveId(id) { if (modules.has(id)) return "\0" + id; },
      load(id) { return modules.get(id.slice(1)); },
    }],
    build: {
      write: false,
      minify: false,
      lib: { entry: "virtual:board-entry", name: "moveCard", formats: ["iife"] },
      rolldownOptions: { input: "virtual:board-entry" },
    },
  });
  const bundle = Array.isArray(output) ? output[0] : output;
  if (!bundle || !("output" in bundle)) throw new Error("Missing board preview output");
  const entry = bundle.output.find(chunk => chunk.type === "chunk" && chunk.isEntry);
  if (entry?.type !== "chunk") throw new Error("Missing board preview script");
  return "// Generated from Board.bend and board-adapter.js. See ../bend/README.md.\n" +
    entry.code + '\nif (typeof module !== "undefined") module.exports = { moveCard };\n';
}
