// Generated from Board.bend and board-adapter.js. See ../bend/README.md.
var moveCard = (function() {
	// \0virtual:compiled-board
	function run_loop(r) {
		while (r !== null && typeof r === "object" && r.$ === "$JMP") r = r.f(r.x);
		return r;
	}
	function run_lib(f, n) {
		return (...a) => a.length < n ? run_lib((...b) => f(...a, ...b), n - a.length) : run_loop(f(...a));
	}
	function $put(_matches_0, _id_0, _old_0, _destination_0, _rest_0) {
		if (_matches_0) return {
			$: "Con",
			"head": {
				$: "card",
				"id": _id_0,
				"done": _destination_0
			},
			"tail": _rest_0
		};
		else return {
			$: "Con",
			"head": {
				$: "card",
				"id": _id_0,
				"done": _old_0
			},
			"tail": _rest_0
		};
	}
	function $move(_cards_0, _target_0, _destination_0) {
		if (_cards_0.$ === "Nil") return { $: "Nil" };
		else {
			const _t_0 = _cards_0["head"];
			const _id_0 = _t_0["id"];
			const _old_0 = _t_0["done"];
			const _tail_0 = _cards_0["tail"];
			return $put(_id_0 === _target_0, _id_0, _old_0, _destination_0, $$move(_tail_0, _target_0, _destination_0));
		}
	}
	var $$move = $move;
	var _virtual_compiled_board_default = {
		"put": run_lib((a0, a1, a2, a3, a4) => run_loop($put(a0, a1, a2, a3, a4)), 5),
		"move": run_lib((a0, a1, a2) => run_loop($move(a0, a1, a2)), 3)
	};
	// \0virtual:board-entry
	function bindBoardMove(move) {
		return function moveCard(board, target, destination) {
			const names = [.../* @__PURE__ */ new Set([...board.todo, ...board.done])];
			const ids = new Map(names.map((name, index) => [name, index]));
			const cards = Object.entries(board).flatMap(([column, namesInColumn]) => namesInColumn.map((name) => ({
				$: "card",
				id: ids.get(name),
				done: column === "done"
			})));
			const targetId = ids.get(target) ?? names.length;
			const moved = move([...cards.filter((card) => card.id !== targetId), ...cards.filter((card) => card.id === targetId)].reduceRight((tail, head) => ({
				$: "Con",
				head,
				tail
			}), { $: "Nil" }), targetId, destination === "done");
			const next = {
				todo: [],
				done: []
			};
			for (let node = moved; node.$ !== "Nil"; node = node.tail) next[node.head.done ? "done" : "todo"].push(names[node.head.id]);
			return next;
		};
	}
	return bindBoardMove(_virtual_compiled_board_default.move);
})();

if (typeof module !== "undefined") module.exports = { moveCard };
