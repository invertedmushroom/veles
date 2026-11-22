// The board UI displays each column in insertion order. Encode the clicked
// card last so Bend's order-preserving move appends it to its new column.
function bindBoardMove(move) {
  return function moveCard(board, target, destination) {
    const names = [...new Set([...board.todo, ...board.done])];
    const ids = new Map(names.map((name, index) => [name, index]));
    const cards = Object.entries(board).flatMap(([column, namesInColumn]) =>
      namesInColumn.map(name => ({ $: "card", id: ids.get(name), done: column === "done" })));
    const targetId = ids.get(target) ?? names.length;
    const ordered = [...cards.filter(card => card.id !== targetId), ...cards.filter(card => card.id === targetId)];
    const list = ordered.reduceRight((tail, head) => ({ $: "Con", head, tail }), { $: "Nil" });
    const moved = move(list, targetId, destination === "done");
    const next = { todo: [], done: [] };
    for (let node = moved; node.$ !== "Nil"; node = node.tail) {
      next[node.head.done ? "done" : "todo"].push(names[node.head.id]);
    }
    return next;
  };
}
