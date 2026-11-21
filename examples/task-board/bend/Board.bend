import Base

type Card is Data:
  card{id: U32, done: Bool}

# A board is a list of cards. The column is stored on each card.
def put(matches: Bool, +id: U32, old: Bool, destination: Bool, rest: List<Card>) -> List<Card>:
  match matches:
    case True{}:
      card{id, destination} <> rest
    case False{}:
      card{id, old} <> rest

def move(cards: List<Card>, +target: U32, +destination: Bool) -> List<Card>:
  match cards:
    case []:
      []
    case card{+id, old} <> tail:
      put(U32.is_eq(id, target), id, old, destination, move(tail, target, destination))
