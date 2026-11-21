"""Shared Tier-3 cold-memory slicing and retrieval engine for MCP and hooks.

Pure standard-library helpers with Data Coupling (explicit repo_root/file inputs)
and low cyclomatic complexity (V(G) <= 10 per function).
"""
from __future__ import annotations

import fnmatch
import json
from pathlib import Path
import re
from typing import Any

EXCERPT_LINES = 40
MAX_CELL_CHARS = 360

STOP_WORDS = frozenset({
    "the", "and", "for", "with", "that", "this", "from", "into", "when",
    "have", "has", "are", "was", "were", "will", "not", "but", "can",
    "should", "would", "could", "what", "how", "why", "where", "which",
    "about", "after", "before", "only", "also", "just", "than", "then",
    "file", "files", "code", "fix", "bug", "bugs", "check", "update", "make", "need",
    "src", "lib", "dist", "test", "tests", "docs", "app", "index",
    "main", "utils", "types", "config", "readme",
})

PATH_EXT_RE = re.compile(
    r"\.(?:ts|tsx|js|jsx|mjs|cjs|py|rs|go|json|md|html?|css|toml|ya?ml|sh|sql)$",
    re.IGNORECASE,
)
LINE_ANCHOR_RE = re.compile(r"(?:#L\d+(?:-L?\d+)?|:\d+(?::\d+)?)$", re.IGNORECASE)
ESCAPED_PIPE_SPLIT_RE = re.compile(r"(?<!\\)\|")
ERROR_TOKEN_RE = re.compile(
    r"\b(?:ERR_[A-Z0-9_]+|DL-\d{3,4}|(?:KERN|SEC|PROTO)-INV-\d+|"
    r"(?:Type|Syntax|Reference|Range|Security|Assertion|Value|Key|Runtime)Error)\b"
)
META_GLOBS_RE = re.compile(r"globs=(\[[^\]]*\])")
META_SUBSYSTEM_RE = re.compile(r"\bsubsystem=([A-Za-z0-9_.-]+)")
LORE_ID_KEYS = ("lore_id", "id", "decision_id")
LORE_TITLE_KEYS = ("quality_tradeoff", "chosen_decision", "title", "decision", "summary")


def _count_present(tokens: list[str], haystack: str) -> int:
    hits = 0
    for tok in tokens:
        if tok in haystack:
            hits += 1
    return hits


def _count_occurrences(tokens: list[str], haystack: str) -> int:
    total = 0
    for tok in tokens:
        total += haystack.count(tok)
    return total


def _first_non_empty(mapping: dict[str, Any], keys: tuple[str, ...], default: str = "") -> str:
    for key in keys:
        value = mapping.get(key)
        if value:
            return str(value)
    return default


def _load_json_list(path: Path) -> list[dict[str, Any]]:
    if not path.is_file():
        return []
    try:
        entries = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return []
    if not isinstance(entries, list):
        return []
    return [item for item in entries if isinstance(item, dict)]


def relative_posix(path: Path, repo_root: Path) -> str:
    try:
        return path.relative_to(repo_root).as_posix()
    except ValueError:
        return path.as_posix()


def normalize_path(raw: str) -> str:
    cleaned = raw.strip().strip("\"'`.,;:()[]{}<>").replace("\\", "/")
    cleaned = LINE_ANCHOR_RE.sub("", cleaned)
    while cleaned.startswith("./"):
        cleaned = cleaned[2:]
    return cleaned


def relativize_path(raw: str, repo_root: Path | None = None) -> str:
    norm = normalize_path(raw)
    if not norm or repo_root is None:
        return norm
    norm_cf = norm.casefold()
    for root in (repo_root, repo_root.resolve()):
        prefix = root.as_posix().rstrip("/") + "/"
        if norm_cf.startswith(prefix.casefold()):
            return norm[len(prefix) :]
    return norm


def parse_file_paths(
    file_paths: list[str] | tuple[str, ...] | str | None,
    repo_root: Path | None = None,
) -> list[str]:
    if not file_paths:
        return []
    raw_items = re.split(r"[\s,;]+", file_paths) if isinstance(file_paths, str) else list(file_paths)
    seen: list[str] = []
    for item in raw_items:
        if not isinstance(item, str):
            continue
        norm = relativize_path(item, repo_root)
        if norm and norm not in seen:
            seen.append(norm)
    return seen


def _looks_like_path_token(norm: str, repo_root: Path | None) -> bool:
    if not norm or "://" in norm:
        return False
    if PATH_EXT_RE.search(norm):
        return True
    if "/" not in norm or len(norm) <= 3:
        return False
    if norm.startswith("."):
        return True
    if repo_root is not None:
        if ":" in norm or norm.startswith("/"):
            return False
        return (repo_root / norm).exists()
    return norm.count("/") >= 2


def extract_path_tokens(text: str, repo_root: Path | None = None) -> list[str]:
    found: list[str] = []
    for raw in text.split():
        norm = relativize_path(raw, repo_root)
        if _looks_like_path_token(norm, repo_root) and norm not in found:
            found.append(norm)
    return found


def extract_error_tokens(text: str) -> list[str]:
    found: list[str] = []
    for match in ERROR_TOKEN_RE.findall(text or ""):
        if match not in found:
            found.append(match)
    return found


def tokenize_query(text: str, file_paths: list[str] | None = None) -> list[str]:
    parts = [text or ""]
    for path in file_paths or []:
        norm = normalize_path(path)
        base = norm.rsplit("/", 1)[-1]
        parts.extend((norm, base, base.rsplit(".", 1)[0]))
    tokens: list[str] = []
    for raw in re.findall(r"[A-Za-z0-9_.-]{3,}", " ".join(parts).lower()):
        cleaned = raw.strip("._-")
        if len(cleaned) >= 3 and cleaned not in STOP_WORDS and cleaned not in tokens:
            tokens.append(cleaned)
    return tokens


def match_glob(path: str, pattern: str) -> bool:
    norm_path = normalize_path(path).casefold()
    norm_pat = normalize_path(pattern).casefold()
    candidates = (norm_pat, norm_pat.removeprefix("**/"))
    return any(fnmatch.fnmatchcase(norm_path, cand) for cand in candidates)


def parse_meta_header(text: str) -> tuple[str, list[str]]:
    first_lines = text.splitlines()[:6]
    meta = next((line.strip() for line in first_lines if line.startswith("@META")), "")
    match = META_GLOBS_RE.search(meta)
    if not match:
        return meta, []
    try:
        parsed = json.loads(match.group(1))
    except ValueError:
        return meta, []
    if not isinstance(parsed, list):
        return meta, []
    return meta, [str(item) for item in parsed if isinstance(item, str) and item.strip()]


def parse_meta_subsystem(meta: str) -> str:
    match = META_SUBSYSTEM_RE.search(meta or "")
    return match.group(1) if match else ""


def _truncate(text: str, limit: int = MAX_CELL_CHARS) -> str:
    compact = re.sub(r"\s+", " ", text).strip()
    return compact if len(compact) <= limit else compact[: limit - 1] + "…"


def _split_markdown_sections(text: str) -> tuple[list[str], list[list[str]]]:
    preamble: list[str] = []
    sections: list[list[str]] = []
    current: list[str] | None = None
    for line in text.splitlines():
        if re.match(r"^#{2,3}\s+", line):
            if current is not None:
                sections.append(current)
            current = [line]
        elif current is None:
            preamble.append(line)
        else:
            current.append(line)
    if current is not None:
        sections.append(current)
    return preamble, sections


def _window_lines(lines: list[str], tokens: list[str], max_lines: int) -> list[str]:
    if len(lines) <= max_lines:
        return lines
    best_idx = 0
    best_score = -1
    for idx, line in enumerate(lines):
        score = _count_present(tokens, line.lower())
        if score > best_score:
            best_score = score
            best_idx = idx
    start = max(0, min(best_idx - max_lines // 3, len(lines) - max_lines))
    return lines[start : start + max_lines]


def _score_section(section_lines: list[str], tokens: list[str]) -> int:
    if not section_lines or not tokens:
        return 0
    body = "\n".join(section_lines).lower()
    unique_hits = _count_present(tokens, body)
    if unique_hits == 0:
        return 0
    heading_bonus = _count_present(tokens, section_lines[0].lower()) * 3
    inv_bonus = 2 if ("!invariant" in body or "@flow" in body) else 0
    return unique_hits * 4 + heading_bonus + inv_bonus + min(_count_occurrences(tokens, body), 12)


def _split_markdown_row(line: str) -> list[str]:
    inner = line[1:-1] if line.startswith("|") and line.endswith("|") else line.strip("|")
    return [cell.replace(r"\|", "|").strip() for cell in ESCAPED_PIPE_SPLIT_RE.split(inner)]


def parse_symptom_rows(symptom_file: Path) -> list[dict[str, str]]:
    if not symptom_file.is_file():
        return []
    rows: list[dict[str, str]] = []
    for raw_line in symptom_file.read_text(encoding="utf-8", errors="replace").splitlines():
        line = raw_line.strip()
        if not line.startswith("|") or not line.endswith("|"):
            continue
        cells = _split_markdown_row(line)
        if len(cells) < 4 or cells[0].lower().startswith("subsystem"):
            continue
        if not cells[0].replace(":", "").replace("-", "").strip():
            continue
        rows.append({
            "subsystem_path": cells[0],
            "symptom": cells[1],
            "cause": cells[2],
            "fix": cells[3],
        })
    return rows


def _score_basename_hits(basenames: list[str], col0: str, combined: str) -> int:
    score = 0
    for base in basenames:
        if not base:
            continue
        if base in col0:
            score += 12
        elif base in combined:
            score += 6
    return score


def _score_symptom_row(
    row: dict[str, str],
    tokens: list[str],
    basenames: list[str],
    errors: list[str],
) -> tuple[int, int]:
    col0 = row["subsystem_path"].lower()
    combined = " ".join(row.values()).lower()
    anchor = _score_basename_hits(basenames, col0, combined)
    anchor += _count_present([err.lower() for err in errors], combined) * 10
    tok_score = _count_present(tokens, col0) * 3 + _count_present(tokens, combined) * 2
    return anchor + tok_score, anchor


def _rank_symptom_rows(
    symptom_file: Path,
    query: str = "",
    file_paths: list[str] | None = None,
    repo_root: Path | None = None,
) -> list[tuple[int, int, dict[str, Any]]]:
    rows = parse_symptom_rows(symptom_file)
    paths = parse_file_paths(file_paths, repo_root=repo_root)
    basenames = [p.rsplit("/", 1)[-1].lower() for p in paths]
    errors = extract_error_tokens(query)
    tokens = tokenize_query(query, paths)
    if not rows or not (tokens or basenames or errors):
        return []
    scored: list[tuple[int, int, dict[str, Any]]] = []
    for row in rows:
        total, anchor = _score_symptom_row(row, tokens, basenames, errors)
        if total > 0:
            scored.append((
                total,
                anchor,
                {
                    "subsystem_path": _truncate(row["subsystem_path"], 140),
                    "symptom": _truncate(row["symptom"]),
                    "cause": _truncate(row["cause"]),
                    "fix": _truncate(row["fix"]),
                    "relevance_score": total,
                },
            ))
    scored.sort(key=lambda item: (item[0], item[1]), reverse=True)
    return scored


def query_symptoms(
    symptom_file: Path,
    query: str = "",
    file_paths: list[str] | None = None,
    limit: int = 4,
    repo_root: Path | None = None,
) -> list[dict[str, Any]]:
    ranked = _rank_symptom_rows(symptom_file, query=query, file_paths=file_paths, repo_root=repo_root)
    return [item[2] for item in ranked[:limit]]


def _extract_symptom_excerpt(path: Path, query: str, max_lines: int) -> str:
    rows = query_symptoms(path, query=query, limit=3)
    if not rows:
        return "\n".join(path.read_text(encoding="utf-8", errors="replace").splitlines()[:max_lines])
    lines = ["| Subsystem / path | Reproducible symptom | Verified cause | Recovery and verification |", "| :--- | :--- | :--- | :--- |"]
    for row in rows:
        lines.append(f"| {row['subsystem_path']} | {row['symptom']} | {row['cause']} | {row['fix']} |")
    return "\n".join(lines[:max_lines])


def _slice_ranked_sections(
    sections: list[list[str]],
    header: list[str],
    tokens: list[str],
    max_lines: int,
) -> list[str]:
    ranked = [(_score_section(sec, tokens), idx, sec) for idx, sec in enumerate(sections)]
    ranked.sort(key=lambda item: (item[0], -item[1]), reverse=True)
    top_sections = [sec for score, _, sec in ranked if score > 0][:2]
    if not top_sections:
        return []
    budget = max(8, max_lines - len(header))
    selected = list(header)
    for sec in top_sections:
        remaining = max_lines - len(selected)
        if remaining <= 0:
            break
        selected.extend(_window_lines(sec, tokens, min(budget, remaining)))
    return selected[:max_lines]


def extract_relevant_excerpt(
    path: Path,
    text: str,
    tokens: list[str],
    query: str = "",
    max_lines: int = EXCERPT_LINES,
) -> str:
    if path.name == "symptom-cause-fix.md":
        return _extract_symptom_excerpt(path, query or " ".join(tokens), max_lines)
    lines = text.splitlines()
    if len(lines) <= max_lines:
        return text
    preamble, sections = _split_markdown_sections(text)
    header = [line for line in preamble[:4] if line.strip()]
    sliced = _slice_ranked_sections(sections, header, tokens, max_lines) if sections else []
    return "\n".join(sliced or _window_lines(lines, tokens, max_lines))


def search_context_files(
    repo_root: Path,
    files: list[Path],
    query: str,
    limit: int = 5,
    max_lines: int = EXCERPT_LINES,
) -> list[dict[str, str]]:
    tokens = tokenize_query(query)
    if not tokens:
        return []
    matches: list[dict[str, str]] = []
    for path in sorted(set(files)):
        if not path.is_file():
            continue
        text = path.read_text(encoding="utf-8", errors="replace")
        score = _count_occurrences(tokens, text.lower())
        if score > 0:
            matches.append({
                "path": relative_posix(path, repo_root),
                "relevance_score": str(score),
                "excerpt": extract_relevant_excerpt(path, text, tokens, query=query, max_lines=max_lines),
            })
    return sorted(matches, key=lambda item: int(item["relevance_score"]), reverse=True)[:limit]


def _score_lore_entry(entry: dict[str, Any], phrase: str, tokens: list[str]) -> int:
    blob = json.dumps(entry).lower()
    exact = 10 if phrase and phrase in blob else 0
    return exact + _count_present(tokens, blob) * 3


def query_lore(
    lore_file: Path,
    query: str = "",
    file_paths: list[str] | None = None,
    limit: int = 5,
    repo_root: Path | None = None,
) -> list[dict[str, Any]]:
    entries = _load_json_list(lore_file)
    paths = parse_file_paths(file_paths, repo_root=repo_root)
    phrase = (query or "").strip().lower()
    tokens = tokenize_query(query, paths)
    if not entries or not (phrase or tokens):
        return []
    scored: list[tuple[int, int, dict[str, Any]]] = []
    for idx, entry in enumerate(entries):
        score = _score_lore_entry(entry, phrase, tokens)
        if score > 0:
            scored.append((score, -idx, entry))
    scored.sort(key=lambda item: (item[0], item[1]), reverse=True)
    return [item[2] for item in scored[:limit]]


def _has_glob_hit(paths: list[str], globs: list[str]) -> bool:
    for target in paths:
        for pattern in globs:
            if match_glob(target, pattern):
                return True
    return False


def _match_subsystem_file(
    path: Path,
    repo_root: Path,
    paths: list[str],
    tokens: list[str],
    query: str,
    max_lines: int,
) -> tuple[int, dict[str, Any]] | None:
    text = path.read_text(encoding="utf-8", errors="replace")
    meta, globs = parse_meta_header(text)
    glob_hit = _has_glob_hit(paths, globs)
    tok_score = _count_occurrences(tokens, text.lower())
    if not glob_hit and tok_score == 0:
        return None
    rank = (50 if glob_hit else 0) + min(tok_score, 40)
    return (
        rank,
        {
            "subsystem": path.stem,
            "path": relative_posix(path, repo_root),
            "meta": meta,
            "matched_by": "glob" if glob_hit else "keyword",
            "excerpt": extract_relevant_excerpt(path, text, tokens, query=query, max_lines=max_lines),
        },
    )


def match_subsystems(
    subsystems_dir: Path,
    repo_root: Path,
    file_paths: list[str] | None = None,
    query: str = "",
    limit: int = 3,
    max_lines: int = EXCERPT_LINES,
) -> list[dict[str, Any]]:
    if not subsystems_dir.is_dir():
        return []
    paths = parse_file_paths(file_paths, repo_root=repo_root)
    tokens = tokenize_query(query, paths)
    scored: list[tuple[int, dict[str, Any]]] = []
    for path in sorted(subsystems_dir.glob("*.md")):
        hit = _match_subsystem_file(path, repo_root, paths, tokens, query, max_lines)
        if hit is not None:
            scored.append(hit)
    scored.sort(key=lambda item: item[0], reverse=True)
    return [item[1] for item in scored[:limit]]


def _recommend_specialist(repo_root: Path, combined_signal: str, routing_module: Any) -> dict[str, str]:
    default = {
        "specialist": ".harness/specialists/cmcts-solver.md",
        "cold_memory": ".context/architecture.l1-l3.md",
        "paradigm": "CHUNKED_SYMBOLISM",
    }
    if routing_module is None or not combined_signal:
        return default
    try:
        return routing_module.recommend(repo_root, combined_signal) or default
    except (OSError, ValueError, KeyError, TypeError):
        return default


def get_context_for_change(
    repo_root: Path,
    file_paths: list[str] | tuple[str, ...] | str = (),
    query: str = "",
    routing_module: Any = None,
    context_dir: Path | None = None,
    subsystems_dir: Path | None = None,
    lore_file: Path | None = None,
    symptom_file: Path | None = None,
) -> dict[str, Any]:
    ctx_dir = context_dir or (repo_root / ".context")
    sub_dir = subsystems_dir or (ctx_dir / "subsystems")
    lore_path = lore_file or (ctx_dir / "design-lore-taxonomy.json")
    sym_path = symptom_file or (ctx_dir / "symptom-cause-fix.md")

    paths = parse_file_paths(file_paths, repo_root=repo_root)
    for inferred in extract_path_tokens(query, repo_root=repo_root):
        if inferred not in paths:
            paths.append(inferred)

    combined_signal = " ".join([*paths, query or ""]).strip()
    return {
        "resolved_paths": paths,
        "recommended_specialist": _recommend_specialist(repo_root, combined_signal, routing_module),
        "subsystems": match_subsystems(sub_dir, repo_root, file_paths=paths, query=query, limit=3),
        "symptoms": query_symptoms(sym_path, query=query, file_paths=paths, limit=3, repo_root=repo_root),
        "design_lore": query_lore(lore_path, query=query, file_paths=paths, limit=3, repo_root=repo_root),
    }


def _prompt_topic_tokens(prompt: str, repo_root: Path | None) -> list[str]:
    kept = [
        raw for raw in (prompt or "").split()
        if not _looks_like_path_token(relativize_path(raw, repo_root), repo_root)
    ]
    return tokenize_query(" ".join(kept))


def _glob_subsystem_ids(subsystems_dir: Path, repo_root: Path, paths: list[str]) -> list[str]:
    if not paths or not subsystems_dir.is_dir():
        return []
    ids: list[str] = []
    for item in match_subsystems(subsystems_dir, repo_root, file_paths=paths, query="", limit=3):
        if item["matched_by"] != "glob":
            continue
        sub_id = parse_meta_subsystem(item["meta"])
        if sub_id and sub_id not in ids:
            ids.append(sub_id)
    return ids


def _lore_pointer_score(
    entry: dict[str, Any],
    dl_ids: list[str],
    basenames: list[str],
    subsystem_ids: list[str],
    topic_tokens: list[str],
) -> int:
    blob = json.dumps(entry).lower()
    score = 0
    if dl_ids and _count_present(dl_ids, blob) > 0:
        score += 50
    if basenames and _count_present(basenames, blob) > 0:
        score += 20
    sub_field = str(entry.get("subsystem", "")).lower()
    if subsystem_ids and topic_tokens and _count_present(subsystem_ids, sub_field) > 0:
        topic_hits = _count_present(topic_tokens, blob)
        if topic_hits > 0:
            score += 15 + topic_hits * 4 + min(_count_occurrences(topic_tokens, blob), 8)
    return score


def _long_basenames(paths: list[str]) -> list[str]:
    result: list[str] = []
    for path in paths:
        base = path.rsplit("/", 1)[-1].lower()
        if len(base) >= 5:
            result.append(base)
    return result


def _best_lore_entry(
    entries: list[dict[str, Any]],
    dl_needles: list[str],
    basenames: list[str],
    sub_needles: list[str],
    topic_tokens: list[str],
) -> dict[str, Any] | None:
    scored: list[tuple[int, int, dict[str, Any]]] = []
    for idx, entry in enumerate(entries):
        score = _lore_pointer_score(entry, dl_needles, basenames, sub_needles, topic_tokens)
        if score > 0:
            scored.append((score, -idx, entry))
    if not scored:
        return None
    scored.sort(key=lambda item: (item[0], item[1]), reverse=True)
    return scored[0][2]


def _matching_lore_pointers(
    lore_file: Path,
    dl_ids: list[str],
    paths: list[str],
    subsystem_ids: list[str],
    topic_tokens: list[str],
) -> list[str]:
    entries = _load_json_list(lore_file)
    if not entries:
        return []
    winner = _best_lore_entry(
        entries,
        [dl.lower() for dl in dl_ids],
        _long_basenames(paths),
        [sub.lower() for sub in subsystem_ids],
        topic_tokens,
    )
    if winner is None:
        return []
    title = _first_non_empty(winner, LORE_TITLE_KEYS)
    if not title:
        return []
    item_id = _first_non_empty(winner, LORE_ID_KEYS, "DL")
    return [f"- DesignLore `{item_id}` (`.context/design-lore-taxonomy.json`): {_truncate(title, 140)}"]


def build_prompt_context_pointers(
    repo_root: Path,
    prompt: str,
    limit: int = 2,
) -> list[str]:
    """Build compact Tier-3 pointers only when prompt names a concrete file path or error/decision token."""
    paths = extract_path_tokens(prompt, repo_root=repo_root)
    errors = extract_error_tokens(prompt)
    if not paths and not errors:
        return []
    ctx_dir = repo_root / ".context"
    pointers: list[str] = []
    ranked_symptoms = _rank_symptom_rows(
        ctx_dir / "symptom-cause-fix.md",
        query=prompt,
        file_paths=paths,
        repo_root=repo_root,
    )
    for _, anchor, row in ranked_symptoms:
        if anchor < 6:
            continue
        pointers.append(
            f"- Past pitfall in `.context/symptom-cause-fix.md` ({row['subsystem_path']}): {_truncate(row['symptom'], 160)}"
        )
        if len(pointers) >= limit:
            break
    dl_ids = [err for err in errors if err.startswith("DL-")]
    subsystem_ids = _glob_subsystem_ids(ctx_dir / "subsystems", repo_root, paths)
    topic_tokens = _prompt_topic_tokens(prompt, repo_root)
    pointers.extend(
        _matching_lore_pointers(ctx_dir / "design-lore-taxonomy.json", dl_ids, paths, subsystem_ids, topic_tokens)
    )
    if pointers:
        pointers.append("- Tier-3 pull: call `get_context_for_change` on the Tier-3 MCP server for full sliced invariants.")
    return pointers[: limit + 2]
