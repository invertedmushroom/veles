const initial = { todo: ["draft", "review"], done: ["publish"] };
const ids = Object.values(initial).flat();

function verifyMove(board, id, destination) {
  const next = subject.moveCard(board, id, destination);
  const cards = Object.values(next).flat();
  for (const expected of ids) {
    const count = cards.filter(card => card === expected).length;
    if (count !== 1) throw new Error(`Card "${expected}" occurs ${count} times after moving "${id}" to ${destination}; expected exactly once.`);
  }
  if (cards.length !== ids.length) throw new Error("Move introduced an unexpected card ID.");
  if (!next[destination].includes(id)) throw new Error(`Card "${id}" did not reach ${destination}.`);
  return next;
}

let board = initial;
for (const id of ids) {
  for (const destination of ["done", "todo"]) board = verifyMove(board, id, destination);
}
return true;
