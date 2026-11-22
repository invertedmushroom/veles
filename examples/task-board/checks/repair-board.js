// Editable JavaScript fixture for the workbench's board repair evaluation.
function moveCard(board, id, destination) {
  const next = {};
  for (const [column, cards] of Object.entries(board)) {
    next[column] = cards.filter(card => card !== id);
  }
  next[destination].push(id);
  return next;
}

if (typeof module !== "undefined") module.exports = { moveCard };
