// Loaded after the pinned workshop checker in a disposable offline Chromium worker.
self.onmessage = async ({ data: { files, testBody } }) => {
  try {
    await BendCore.boot();
    const proof = await BendCore.run(files, "Proof.bend", false);
    const checked = proof.ok && proof.text.trim() === "ALL PROOFS CHECK";
    const emitted = await BendCore.emit(files, "Board.bend", "mjs");
    if (!emitted.ok) throw new Error(emitted.text);
    const url = URL.createObjectURL(new Blob([emitted.out], { type: "text/javascript" }));
    const { default: compiled } = await import(url);
    URL.revokeObjectURL(url);
    const subject = { moveCard: (board, target, destination) => {
      const names = [...new Set([...board.todo, ...board.done])];
      const cards = Object.entries(board).flatMap(([column, ids]) =>
        ids.map(id => ({ $: "card", id: names.indexOf(id), done: column === "done" })));
      const list = cards.reduceRight((tail, head) => ({ $: "Con", head, tail }), { $: "Nil" });
      const moved = compiled.move(list, names.indexOf(target), destination === "done");
      const result = { todo: [], done: [] };
      for (let node = moved; node.$ !== "Nil"; node = node.tail) {
        result[node.head.done ? "done" : "todo"].push(names[node.head.id]);
      }
      return result;
    } };
    let diagnostic = "";
    try {
      if (new Function("subject", testBody)(subject) !== true) throw new Error("Test did not pass");
    } catch (err) {
      diagnostic = String(err.message ?? err);
    }
    const extra = compiled.move({ $: "Con", head: { $: "card", id: 99, done: false }, tail: { $: "Nil" } }, 99, true);
    let copiesOf99 = 0;
    for (let node = extra; node.$ !== "Nil"; node = node.tail) {
      if (node.head.id === 99) copiesOf99++;
    }
    self.postMessage({ checked, proof: proof.text, testPassed: diagnostic === "", diagnostic, copiesOf99 });
  } catch (error) {
    self.postMessage({ error: String(error.message ?? error) });
  }
};
