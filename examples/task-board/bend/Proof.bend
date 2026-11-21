import Base
import ./Board.bend as Board

def ids(cards: List<Board.Card>) -> List<U32>:
  match cards:
    case []:
      []
    case Board.card{id, old} <> tail:
      id <> ids(tail)

def put_ids(matches: Bool, -id: U32, -old: Bool, -destination: Bool, -rest: List<Board.Card>)
  -> {ids(Board.put(matches, id, old, destination, rest)) == id <> ids(rest) : List<U32>}:
  match matches:
    case True{}:
      {==}
    case False{}:
      {==}

law preserve_ids:
  for cards: List<Board.Card>
  for +target: U32
  for +destination: Bool
  {ids(Board.move(cards, target, destination)) == ids(cards) : List<U32>}

def preserve_ids(cards, target, destination):
  match cards:
    case []:
      {==}
    case Board.card{+id, old} <> tail:
      -rest = Board.move(tail, target, destination)
      Equal.trans(List<U32>, ids(Board.put(U32.is_eq(id, target), id, old, destination, rest)), id <> ids(rest), id <> ids(tail),
        put_ids(U32.is_eq(id, target), id, old, destination, rest),
        Equal.cong(List<U32>, List<U32>, xs => id <> xs, ids(rest), ids(tail), preserve_ids(tail, target, destination)))
