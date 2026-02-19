import csv
import difflib
import json
import os
import re
import urllib.error
import urllib.request
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Dict, Iterable, List, Optional, Sequence, Tuple

from .db import get_conn, init_db


FOOTNOTE_PATTERN = re.compile(r"\[\d+\]|\^\d+|\(\d+\)")
CHAPTER_HEADING = re.compile(
    r"^(chapter\s+\d+|第[一二三四五六七八九十百]+章|\d+[\.|、]\s+.+)", re.IGNORECASE
)
WORD_PATTERN = re.compile(r"\b[A-Za-z][A-Za-z\-]{2,}\b")


@dataclass
class TagCheckResult:
    source_count: int
    target_count: int
    status: str
    missing_or_extra_preview: str


class AgenticTranslatorService:
    def __init__(self, db_path: str):
        self.db_path = db_path

    def init(self) -> None:
        init_db(self.db_path)

    # -----------------------------
    # Common helpers
    # -----------------------------
    def _log(self, project_id: int, entity_type: str, entity_id: Optional[int], action: str, payload: Dict[str, Any]) -> None:
        with get_conn(self.db_path) as conn:
            conn.execute(
                "INSERT INTO audit_logs(project_id, entity_type, entity_id, action, payload_json) VALUES(?,?,?,?,?)",
                (project_id, entity_type, entity_id, action, json.dumps(payload, ensure_ascii=False)),
            )

    def _next_unit_seq(self, project_id: int) -> int:
        with get_conn(self.db_path) as conn:
            row = conn.execute("SELECT COALESCE(MAX(seq),0)+1 AS n FROM units WHERE project_id=?", (project_id,)).fetchone()
            return int(row["n"])

    def _summarize_text(self, text: str, max_len: int = 240) -> str:
        clean = re.sub(r"\s+", " ", text).strip()
        return clean[:max_len]

    def _extract_terms(self, text: str) -> List[str]:
        terms = WORD_PATTERN.findall(text)
        freq: Dict[str, int] = {}
        for t in terms:
            freq[t] = freq.get(t, 0) + 1
        return [k for k, _ in sorted(freq.items(), key=lambda x: x[1], reverse=True)]

    def _resequence_units(self, project_id: int) -> None:
        with get_conn(self.db_path) as conn:
            rows = conn.execute("SELECT id FROM units WHERE project_id=? ORDER BY seq, id", (project_id,)).fetchall()
            for i, r in enumerate(rows, start=1):
                conn.execute("UPDATE units SET seq=? WHERE id=?", (i, int(r["id"])))

    # -----------------------------
    # Project / overview
    # -----------------------------
    def create_project(self, name: str, source_lang: str, target_lang: str) -> int:
        with get_conn(self.db_path) as conn:
            cur = conn.execute(
                "INSERT INTO projects(name, source_lang, target_lang, status) VALUES(?,?,?,?)",
                (name, source_lang, target_lang, "imported"),
            )
            project_id = int(cur.lastrowid)
        self._log(project_id, "project", project_id, "create_project", {"name": name})
        return project_id

    def list_projects(self) -> List[Dict[str, Any]]:
        with get_conn(self.db_path) as conn:
            rows = conn.execute("SELECT * FROM projects ORDER BY id DESC").fetchall()
        return [dict(r) for r in rows]

    def get_project(self, project_id: int) -> Dict[str, Any]:
        with get_conn(self.db_path) as conn:
            p = conn.execute("SELECT * FROM projects WHERE id=?", (project_id,)).fetchone()
            if not p:
                raise ValueError("project not found")
            unit_count = conn.execute("SELECT COUNT(*) AS c FROM units WHERE project_id=?", (project_id,)).fetchone()["c"]
            confirmed_count = conn.execute("SELECT COUNT(*) AS c FROM units WHERE project_id=? AND status='confirmed'", (project_id,)).fetchone()["c"]
        out = dict(p)
        out["unit_count"] = int(unit_count)
        out["confirmed_unit_count"] = int(confirmed_count)
        return out

    def get_translator_config(self, project_id: int) -> Dict[str, Any]:
        with get_conn(self.db_path) as conn:
            row = conn.execute("SELECT * FROM translator_configs WHERE project_id=?", (project_id,)).fetchone()
            if not row:
                conn.execute("INSERT INTO translator_configs(project_id) VALUES(?)", (project_id,))
                row = conn.execute("SELECT * FROM translator_configs WHERE project_id=?", (project_id,)).fetchone()
        return dict(row)

    def set_translator_config(
        self,
        project_id: int,
        provider: Optional[str] = None,
        model: Optional[str] = None,
        api_base: Optional[str] = None,
        api_key_env: Optional[str] = None,
        api_key: Optional[str] = None,
        temperature: Optional[float] = None,
        enabled: Optional[bool] = None,
    ) -> Dict[str, Any]:
        cfg = self.get_translator_config(project_id)
        provider = cfg["provider"] if provider is None else provider
        model = cfg["model"] if model is None else model
        api_base = cfg["api_base"] if api_base is None else api_base
        api_key_env = cfg["api_key_env"] if api_key_env is None else api_key_env
        api_key_val = cfg.get("api_key", "") if api_key is None else api_key
        temperature = cfg["temperature"] if temperature is None else float(temperature)
        enabled_int = int(cfg["enabled"]) if enabled is None else (1 if enabled else 0)
        with get_conn(self.db_path) as conn:
            conn.execute(
                """
                UPDATE translator_configs
                SET provider=?, model=?, api_base=?, api_key_env=?, api_key=?,
                    temperature=?, enabled=?, updated_at=CURRENT_TIMESTAMP
                WHERE project_id=?
                """,
                (provider, model, api_base, api_key_env, api_key_val, temperature, enabled_int, project_id),
            )
        out = self.get_translator_config(project_id)
        # Mask key in audit log
        log_out = {k: ("***" if k == "api_key" and v else v) for k, v in out.items()}
        self._log(project_id, "translator_config", out["id"], "set_translator_config", log_out)
        return out

    # -----------------------------
    # Import
    # -----------------------------
    def add_manual_pair(self, project_id: int, source_text: str, target_text: str, title: str = "Manual Unit") -> int:
        seq = self._next_unit_seq(project_id)
        with get_conn(self.db_path) as conn:
            cur = conn.execute(
                """
                INSERT INTO units(project_id, seq, title, source_text, target_text, status, context_version)
                VALUES(?,?,?,?,?,?,?)
                """,
                (project_id, seq, title, source_text, target_text, "confirmed", 1),
            )
            unit_id = int(cur.lastrowid)
            conn.execute(
                "INSERT INTO memories(project_id, unit_id, confirmed_target_text, version) VALUES(?,?,?,?)",
                (project_id, unit_id, target_text, 1),
            )
        self._update_dependency_graph(project_id)
        self._log(project_id, "unit", unit_id, "add_manual_pair", {"seq": seq})
        return unit_id

    def import_structured_records(self, project_id: int, records: Sequence[Dict[str, Any]]) -> List[int]:
        unit_ids: List[int] = []
        for item in records:
            source = str(item.get("source", ""))
            target = str(item.get("target", ""))
            title = str(item.get("title", "") or "Imported Unit")
            if not source.strip() and not target.strip():
                continue
            unit_ids.append(self.add_manual_pair(project_id, source, target, title))
        self._log(project_id, "project", project_id, "import_structured_records", {"count": len(unit_ids)})
        return unit_ids

    def import_structured_pairs(self, project_id: int, file_path: str) -> List[int]:
        p = Path(file_path)
        suffix = p.suffix.lower()
        if suffix == ".json":
            data = json.loads(p.read_text(encoding="utf-8"))
            if not isinstance(data, list):
                raise ValueError("JSON structured import expects a list of objects")
            return self.import_structured_records(project_id, data)
        if suffix == ".csv":
            with p.open("r", encoding="utf-8-sig", newline="") as f:
                reader = csv.DictReader(f)
                return self.import_structured_records(project_id, list(reader))
        if suffix == ".xlsx":
            try:
                from openpyxl import load_workbook  # type: ignore
            except Exception as exc:
                raise RuntimeError("XLSX import requires openpyxl") from exc
            wb = load_workbook(str(p), read_only=True)
            ws = wb.active
            rows = list(ws.iter_rows(values_only=True))
            headers = [str(h).strip().lower() if h is not None else "" for h in rows[0]]
            recs = []
            for row in rows[1:]:
                rec = {headers[i]: ("" if i >= len(row) or row[i] is None else str(row[i])) for i in range(len(headers))}
                recs.append(rec)
            return self.import_structured_records(project_id, recs)
        raise ValueError("Structured import supports json/csv/xlsx")

    def import_text_document(self, project_id: int, file_path: str) -> Dict[str, Any]:
        p = Path(file_path)
        text = self._extract_text(p)
        with get_conn(self.db_path) as conn:
            cur = conn.execute(
                "INSERT INTO documents(project_id, type, path, parsed_ok) VALUES(?,?,?,?)",
                (project_id, p.suffix.lower().lstrip("."), str(p), 1),
            )
            document_id = int(cur.lastrowid)
            conn.execute(
                """
                INSERT INTO document_clean_versions(document_id, version, cleaned_text, rules_json, confirmed)
                VALUES(?,?,?,?,?)
                """,
                (document_id, 1, text, json.dumps({"raw_import": True}, ensure_ascii=False), 0),
            )
        self._log(project_id, "document", document_id, "import_text_document", {"path": str(p)})
        return {"document_id": document_id, "char_count": len(text.strip())}

    def create_clean_preview(self, document_id: int, remove_headers: bool = True, normalize_blank_lines: bool = True) -> Dict[str, Any]:
        with get_conn(self.db_path) as conn:
            doc = conn.execute("SELECT * FROM documents WHERE id=?", (document_id,)).fetchone()
            if not doc:
                raise ValueError("document not found")
            last = conn.execute(
                "SELECT * FROM document_clean_versions WHERE document_id=? ORDER BY version DESC LIMIT 1", (document_id,)
            ).fetchone()
            if not last:
                raise ValueError("no document version")
            raw = str(last["cleaned_text"])
            next_version = int(last["version"]) + 1
            cleaned = self._clean_text(raw, remove_headers, normalize_blank_lines)
            rules = {"remove_headers": remove_headers, "normalize_blank_lines": normalize_blank_lines}
            cur = conn.execute(
                """
                INSERT INTO document_clean_versions(document_id, version, cleaned_text, rules_json, confirmed)
                VALUES(?,?,?,?,?)
                """,
                (document_id, next_version, cleaned, json.dumps(rules, ensure_ascii=False), 0),
            )
            clean_id = int(cur.lastrowid)
        self._log(int(doc["project_id"]), "document_clean_versions", clean_id, "create_clean_preview", {"version": next_version})
        return {"clean_version_id": clean_id, "version": next_version, "preview": cleaned[:2000]}

    def confirm_clean_version(self, clean_version_id: int) -> None:
        with get_conn(self.db_path) as conn:
            row = conn.execute(
                "SELECT dcv.*, d.project_id FROM document_clean_versions dcv JOIN documents d ON d.id=dcv.document_id WHERE dcv.id=?",
                (clean_version_id,),
            ).fetchone()
            if not row:
                raise ValueError("clean version not found")
            conn.execute("UPDATE document_clean_versions SET confirmed=0 WHERE document_id=?", (row["document_id"],))
            conn.execute("UPDATE document_clean_versions SET confirmed=1 WHERE id=?", (clean_version_id,))
            conn.execute("UPDATE projects SET status='unitized' WHERE id=?", (row["project_id"],))
        self._log(int(row["project_id"]), "document_clean_versions", clean_version_id, "confirm_clean_version", {})

    # -----------------------------
    # Unit lifecycle
    # -----------------------------
    def split_units(self, project_id: int, document_id: int, mode: str = "llm_paragraph") -> int:
        """Pipeline: rule-based cleaning → LLM paragraph building → one unit per paragraph."""
        with get_conn(self.db_path) as conn:
            # Prefer confirmed version; fall back to latest unconfirmed
            v = conn.execute(
                "SELECT * FROM document_clean_versions WHERE document_id=? AND confirmed=1 ORDER BY version DESC LIMIT 1", (document_id,)
            ).fetchone()
            if not v:
                v = conn.execute(
                    "SELECT * FROM document_clean_versions WHERE document_id=? ORDER BY version DESC LIMIT 1", (document_id,)
                ).fetchone()
            if not v:
                raise ValueError("no document version found; import content first")
            text = str(v["cleaned_text"])

        # Step 1: rule-based cleaning
        text = self._clean_text_rules(text)
        # Step 2: LLM paragraph building (falls back to rule-based if LLM unavailable)
        paragraphs = self._llm_build_paragraphs(project_id, text)

        with get_conn(self.db_path) as conn:
            conn.execute("DELETE FROM units WHERE project_id=? AND status IN ('not_started','translated')", (project_id,))
            seq = self._next_unit_seq(project_id)
            for i, para in enumerate(paragraphs):
                first_line = para.split('\n')[0][:60].strip()
                title = first_line or f"段落 {i + 1}"
                conn.execute(
                    "INSERT INTO units(project_id, seq, title, source_text, status, context_version) VALUES(?,?,?,?,?,?)",
                    (project_id, seq, title, para, "not_started", 0),
                )
                seq += 1
            conn.execute("UPDATE projects SET status='strategy_pending' WHERE id=?", (project_id,))
        self._update_dependency_graph(project_id)
        self._log(project_id, "project", project_id, "split_units", {"count": len(paragraphs), "mode": "llm_paragraph"})
        return len(paragraphs)

    def split_unit(self, project_id: int, unit_id: int, separator_regex: str = r"\n\s*\n") -> Dict[str, Any]:
        with get_conn(self.db_path) as conn:
            u = conn.execute("SELECT * FROM units WHERE id=? AND project_id=?", (unit_id, project_id)).fetchone()
            if not u:
                raise ValueError("unit not found")
            parts = [p.strip() for p in re.split(separator_regex, str(u["source_text"])) if p.strip()]
            if len(parts) < 2:
                raise ValueError("split produced less than 2 parts")
            base_seq = int(u["seq"])
            title = str(u["title"] or f"Unit {base_seq}")
            # Remove original unit but keep a memory snapshot in log.
            conn.execute("DELETE FROM units WHERE id=?", (unit_id,))
            # Shift trailing seq forward
            tail = conn.execute("SELECT id, seq FROM units WHERE project_id=? AND seq>? ORDER BY seq", (project_id, base_seq)).fetchall()
            for r in reversed(tail):
                conn.execute("UPDATE units SET seq=? WHERE id=?", (int(r["seq"]) + len(parts) - 1, int(r["id"])))
            created = []
            for i, p in enumerate(parts):
                cur = conn.execute(
                    "INSERT INTO units(project_id, seq, title, source_text, status, context_version) VALUES(?,?,?,?,?,?)",
                    (project_id, base_seq + i, f"{title} (part {i+1})", p, "needs_review", 0),
                )
                created.append(int(cur.lastrowid))
        self._update_dependency_graph(project_id)
        self._log(project_id, "unit", unit_id, "split_unit", {"created_unit_ids": created})
        return {"created_unit_ids": created}

    def merge_units(self, project_id: int, first_unit_id: int, second_unit_id: int) -> Dict[str, Any]:
        with get_conn(self.db_path) as conn:
            u1 = conn.execute("SELECT * FROM units WHERE id=? AND project_id=?", (first_unit_id, project_id)).fetchone()
            u2 = conn.execute("SELECT * FROM units WHERE id=? AND project_id=?", (second_unit_id, project_id)).fetchone()
            if not u1 or not u2:
                raise ValueError("one or both units not found")
            if abs(int(u1["seq"]) - int(u2["seq"])) != 1:
                raise ValueError("units must be adjacent by seq")
            first, second = (u1, u2) if int(u1["seq"]) < int(u2["seq"]) else (u2, u1)
            merged_source = (str(first["source_text"]).strip() + "\n\n" + str(second["source_text"]).strip()).strip()
            merged_target = ((first["target_text"] or "").strip() + "\n\n" + (second["target_text"] or "").strip()).strip() or None
            merged_status = "needs_review"
            conn.execute(
                "UPDATE units SET source_text=?, target_text=?, status=?, title=?, updated_at=CURRENT_TIMESTAMP WHERE id=?",
                (merged_source, merged_target, merged_status, f"{first['title']} + {second['title']}", int(first["id"])),
            )
            conn.execute("DELETE FROM units WHERE id=?", (int(second["id"]),))
        self._resequence_units(project_id)
        self._update_dependency_graph(project_id)
        self._log(project_id, "unit", int(first["id"]), "merge_units", {"removed_unit_id": int(second["id"])})
        return {"merged_unit_id": int(first["id"]), "removed_unit_id": int(second["id"])}

    def list_units(self, project_id: int) -> List[Dict[str, Any]]:
        with get_conn(self.db_path) as conn:
            rows = conn.execute(
                "SELECT id, seq, title, status, context_version, tag_check_status, previous_unit_summary FROM units WHERE project_id=? ORDER BY seq",
                (project_id,),
            ).fetchall()
        return [dict(r) for r in rows]

    def get_unit(self, project_id: int, unit_id: int) -> Dict[str, Any]:
        with get_conn(self.db_path) as conn:
            row = conn.execute("SELECT * FROM units WHERE project_id=? AND id=?", (project_id, unit_id)).fetchone()
            if not row:
                raise ValueError("unit not found")
        return dict(row)

    # -----------------------------
    # Prompt / few-shot / skills
    # -----------------------------
    def set_prompt(self, project_id: int, content: str) -> int:
        with get_conn(self.db_path) as conn:
            v = conn.execute("SELECT COALESCE(MAX(version),0) AS v FROM prompts WHERE project_id=?", (project_id,)).fetchone()["v"]
            version = int(v) + 1
            cur = conn.execute(
                "INSERT INTO prompts(project_id, version, content, confirmed) VALUES(?,?,?,0)",
                (project_id, version, content),
            )
            pid = int(cur.lastrowid)
        self._log(project_id, "prompt", pid, "set_prompt", {"version": version})
        return pid

    def list_prompts(self, project_id: int) -> List[Dict[str, Any]]:
        with get_conn(self.db_path) as conn:
            rows = conn.execute("SELECT * FROM prompts WHERE project_id=? ORDER BY version DESC", (project_id,)).fetchall()
        return [dict(r) for r in rows]

    def add_few_shot(self, project_id: int, source_text: str, target_text: str, note: str = "") -> int:
        with get_conn(self.db_path) as conn:
            cur = conn.execute(
                "INSERT INTO few_shots(project_id, source_text, target_text, note) VALUES(?,?,?,?)",
                (project_id, source_text, target_text, note),
            )
            fid = int(cur.lastrowid)
        self._log(project_id, "few_shot", fid, "add_few_shot", {})
        return fid

    def scan_features(self, project_id: int) -> Dict[str, Any]:
        with get_conn(self.db_path) as conn:
            units = conn.execute("SELECT source_text FROM units WHERE project_id=? ORDER BY seq", (project_id,)).fetchall()
        full = "\n\n".join(str(u["source_text"]) for u in units)
        paragraphs = [p for p in re.split(r"\n\s*\n", full) if p.strip()]
        sentences = [s for s in re.split(r"(?<=[\.!?。！？])\s+", full) if s.strip()]
        avg_sentence_len = round(sum(len(s) for s in sentences) / max(1, len(sentences)), 2)
        terms = self._extract_terms(full)
        summary = {
            "char_count": len(full),
            "unit_count": len(units),
            "paragraph_count": len(paragraphs),
            "avg_sentence_len": avg_sentence_len,
            "top_terms": terms[:20],
        }
        self._log(project_id, "project", project_id, "scan_features", summary)
        return summary

    def generate_skills(self, project_id: int) -> int:
        features = self.scan_features(project_id)
        with get_conn(self.db_path) as conn:
            prompt = conn.execute("SELECT * FROM prompts WHERE project_id=? ORDER BY version DESC LIMIT 1", (project_id,)).fetchone()
            if not prompt:
                raise ValueError("set prompt before generating skills")
            few_count = conn.execute("SELECT COUNT(*) AS c FROM few_shots WHERE project_id=?", (project_id,)).fetchone()["c"]
            version = int(conn.execute("SELECT COALESCE(MAX(version),0) AS v FROM skills WHERE project_id=?", (project_id,)).fetchone()["v"]) + 1
            payload = {
                "global_skills": [
                    "Keep glossary consistency.",
                    "Keep structure and references stable.",
                    "Run Tag Consistency Check before confirm.",
                ],
                "local_skills": [
                    f"Average sentence length={features['avg_sentence_len']}; segment for readability.",
                    f"Few-shot count={few_count}; align with provided style.",
                ],
                "feature_snapshot": features,
                "prompt_version": int(prompt["version"]),
            }
            cur = conn.execute(
                "INSERT INTO skills(project_id, version, content_json, confirmed) VALUES(?,?,?,0)",
                (project_id, version, json.dumps(payload, ensure_ascii=False, indent=2)),
            )
            sid = int(cur.lastrowid)
            conn.execute("INSERT INTO skills_scopes(skills_id, scope_type, scope_ref) VALUES(?,?,?)", (sid, "global", "project"))
        self._log(project_id, "skills", sid, "generate_skills", {"version": version})
        return sid

    def list_skills(self, project_id: int) -> List[Dict[str, Any]]:
        with get_conn(self.db_path) as conn:
            rows = conn.execute("SELECT * FROM skills WHERE project_id=? ORDER BY version DESC", (project_id,)).fetchall()
        return [dict(r) for r in rows]

    def update_skills_content(self, project_id: int, skills_version: int, content_json: Dict[str, Any]) -> None:
        with get_conn(self.db_path) as conn:
            row = conn.execute("SELECT id FROM skills WHERE project_id=? AND version=?", (project_id, skills_version)).fetchone()
            if not row:
                raise ValueError("skills version not found")
            conn.execute("UPDATE skills SET content_json=? WHERE id=?", (json.dumps(content_json, ensure_ascii=False, indent=2), int(row["id"])))
        self._log(project_id, "skills", int(row["id"]), "update_skills_content", {"version": skills_version})

    def confirm_strategy(self, project_id: int, prompt_version: int, skills_version: int) -> None:
        with get_conn(self.db_path) as conn:
            conn.execute("UPDATE prompts SET confirmed=CASE WHEN version=? THEN 1 ELSE 0 END WHERE project_id=?", (prompt_version, project_id))
            conn.execute("UPDATE skills SET confirmed=CASE WHEN version=? THEN 1 ELSE 0 END WHERE project_id=?", (skills_version, project_id))
            conn.execute("UPDATE projects SET strategy_confirmed=1, status='translating' WHERE id=?", (project_id,))
        self._log(project_id, "project", project_id, "confirm_strategy", {"prompt_version": prompt_version, "skills_version": skills_version})

    # -----------------------------
    # Glossary
    # -----------------------------
    def list_glossary(self, project_id: int) -> List[Dict[str, Any]]:
        with get_conn(self.db_path) as conn:
            rows = conn.execute("SELECT * FROM glossary_terms WHERE project_id=? ORDER BY priority DESC, id DESC", (project_id,)).fetchall()
        out = []
        for r in rows:
            d = dict(r)
            try:
                d["aliases_json"] = json.loads(d["aliases_json"])
            except Exception:
                d["aliases_json"] = []
            out.append(d)
        return out

    def upsert_glossary_term(
        self,
        project_id: int,
        source_term: str,
        target_term: str,
        aliases: Optional[List[str]] = None,
        priority: int = 1,
        scope: str = "global",
    ) -> int:
        aliases = aliases or []
        with get_conn(self.db_path) as conn:
            row = conn.execute(
                "SELECT id, confirmed_version FROM glossary_terms WHERE project_id=? AND source_term=? AND scope=?",
                (project_id, source_term, scope),
            ).fetchone()
            if row:
                next_ver = int(row["confirmed_version"]) + 1
                conn.execute(
                    "UPDATE glossary_terms SET target_term=?, aliases_json=?, priority=?, confirmed_version=? WHERE id=?",
                    (target_term, json.dumps(aliases, ensure_ascii=False), priority, next_ver, int(row["id"])),
                )
                term_id = int(row["id"])
            else:
                cur = conn.execute(
                    """
                    INSERT INTO glossary_terms(project_id, source_term, target_term, aliases_json, priority, scope, confirmed_version)
                    VALUES(?,?,?,?,?,?,?)
                    """,
                    (project_id, source_term, target_term, json.dumps(aliases, ensure_ascii=False), priority, scope, 1),
                )
                term_id = int(cur.lastrowid)
        self._log(project_id, "glossary_term", term_id, "upsert_glossary_term", {"source_term": source_term})
        return term_id

    def extract_new_terms(self, project_id: int, unit_id: int, top_n: int = 20) -> List[str]:
        with get_conn(self.db_path) as conn:
            u = conn.execute("SELECT source_text FROM units WHERE id=? AND project_id=?", (unit_id, project_id)).fetchone()
            if not u:
                raise ValueError("unit not found")
            existing = conn.execute("SELECT source_term FROM glossary_terms WHERE project_id=?", (project_id,)).fetchall()
        current = set(str(r["source_term"]) for r in existing)
        terms = self._extract_terms(str(u["source_text"]))
        out = [t for t in terms if t not in current][:top_n]
        self._log(project_id, "unit", unit_id, "extract_new_terms", {"count": len(out)})
        return out

    # -----------------------------
    # Translation / checks
    # -----------------------------
    def tag_consistency_check(self, source_text: str, target_text: str) -> TagCheckResult:
        src_tags = FOOTNOTE_PATTERN.findall(source_text or "")
        tgt_tags = FOOTNOTE_PATTERN.findall(target_text or "")
        status = "pass" if len(src_tags) == len(tgt_tags) else "fail"
        preview = f"src_tags={src_tags[:8]} tgt_tags={tgt_tags[:8]}"
        return TagCheckResult(len(src_tags), len(tgt_tags), status, preview)

    def translate_unit(self, project_id: int, unit_id: int) -> Dict[str, Any]:
        with get_conn(self.db_path) as conn:
            proj = conn.execute("SELECT strategy_confirmed FROM projects WHERE id=?", (project_id,)).fetchone()
            if not proj or int(proj["strategy_confirmed"]) != 1:
                raise ValueError("strategy is not confirmed")
            unit = conn.execute("SELECT * FROM units WHERE id=? AND project_id=?", (unit_id, project_id)).fetchone()
            if not unit:
                raise ValueError("unit not found")
            source = str(unit["source_text"])
            translated = self._translate_with_provider(project_id, unit_id, source)
            translated = self._apply_glossary(project_id, translated)
            conn.execute(
                "UPDATE units SET target_text=?, status='translated', updated_at=CURRENT_TIMESTAMP WHERE id=?",
                (translated, unit_id),
            )

        check = self.tag_consistency_check(source, translated)
        with get_conn(self.db_path) as conn:
            conn.execute(
                "UPDATE units SET tag_check_status=?, tag_check_detail=? WHERE id=?",
                (check.status, json.dumps(check.__dict__, ensure_ascii=False), unit_id),
            )
        self._log(project_id, "unit", unit_id, "translate_unit", check.__dict__)
        return {"unit_id": unit_id, "tag_check": check.__dict__, "target_preview": translated[:300]}

    def confirm_unit(self, project_id: int, unit_id: int, mismatch_policy: str = "warn_block") -> Dict[str, Any]:
        with get_conn(self.db_path) as conn:
            unit = conn.execute("SELECT * FROM units WHERE id=? AND project_id=?", (unit_id, project_id)).fetchone()
            if not unit:
                raise ValueError("unit not found")
            source = str(unit["source_text"])
            target = str(unit["target_text"] or "")

        check = self.tag_consistency_check(source, target)
        if check.status != "pass":
            blocked = mismatch_policy in ("warn_block", "auto_reject")
            status = "blocked" if blocked else "warning"
            msg = {"status": status, "policy": mismatch_policy, "tag_check": check.__dict__}
            self._log(project_id, "unit", unit_id, "confirm_unit_tag_mismatch", msg)
            if blocked:
                return msg

        with get_conn(self.db_path) as conn:
            version = int(conn.execute("SELECT COALESCE(MAX(version),0) AS v FROM memories WHERE unit_id=?", (unit_id,)).fetchone()["v"]) + 1
            conn.execute("UPDATE units SET status='confirmed', context_version=?, updated_at=CURRENT_TIMESTAMP WHERE id=?", (version, unit_id))
            conn.execute(
                "INSERT INTO memories(project_id, unit_id, confirmed_target_text, version) VALUES(?,?,?,?)",
                (project_id, unit_id, target, version),
            )
            summary = self._summarize_text(target)
            conn.execute(
                "INSERT INTO unit_summaries(project_id, unit_id, summary_text, summary_version) VALUES(?,?,?,?)",
                (project_id, unit_id, summary, version),
            )
            next_u = conn.execute(
                "SELECT id FROM units WHERE project_id=? AND seq=(SELECT seq+1 FROM units WHERE id=?)", (project_id, unit_id)
            ).fetchone()
            if next_u:
                conn.execute("UPDATE units SET previous_unit_summary=? WHERE id=?", (summary, int(next_u["id"])))

        self._update_dependency_graph(project_id)
        self._log(project_id, "unit", unit_id, "confirm_unit", {"version": version})
        return {"status": "confirmed", "unit_id": unit_id, "memory_version": version, "tag_check": check.__dict__}

    # -----------------------------
    # Edit / sync / diffs
    # -----------------------------
    def edit_unit(self, project_id: int, unit_id: int, new_source: Optional[str] = None, new_target: Optional[str] = None) -> int:
        with get_conn(self.db_path) as conn:
            unit = conn.execute("SELECT * FROM units WHERE id=? AND project_id=?", (unit_id, project_id)).fetchone()
            if not unit:
                raise ValueError("unit not found")
            old_source = str(unit["source_text"])
            old_target = str(unit["target_text"] or "")
            source = str(old_source if new_source is None else new_source)
            target = str(old_target if new_target is None else new_target)
            conn.execute(
                "UPDATE units SET source_text=?, target_text=?, status='confirmed', updated_at=CURRENT_TIMESTAMP WHERE id=?",
                (source, target, unit_id),
            )

        self._update_dependency_graph(project_id)
        sync_event_id = self.create_sync_event(project_id, unit_id, old_target=old_target, new_target=target, strategy="suggestive_sync")
        self._log(project_id, "unit", unit_id, "edit_unit", {"sync_event_id": sync_event_id})
        return sync_event_id

    def create_sync_event(self, project_id: int, changed_unit_id: int, old_target: str, new_target: str, strategy: str = "suggestive_sync") -> int:
        with get_conn(self.db_path) as conn:
            changed = conn.execute("SELECT seq FROM units WHERE id=? AND project_id=?", (changed_unit_id, project_id)).fetchone()
            if not changed:
                raise ValueError("changed unit not found")
            changed_seq = int(changed["seq"])
            dep_rows = conn.execute(
                "SELECT to_unit_id, weight FROM unit_dependencies WHERE project_id=? AND from_unit_id=? ORDER BY weight DESC",
                (project_id, changed_unit_id),
            ).fetchall()
            dep_ids = [int(r["to_unit_id"]) for r in dep_rows]
            if not dep_ids:
                fallback = conn.execute("SELECT id FROM units WHERE project_id=? AND seq>? ORDER BY seq", (project_id, changed_seq)).fetchall()
                dep_ids = [int(r["id"]) for r in fallback]

            for uid in dep_ids:
                conn.execute("UPDATE units SET status='needs_sync' WHERE id=?", (uid,))

            impact = "high" if len(dep_ids) > 10 else ("medium" if len(dep_ids) > 3 else "low")
            cur = conn.execute(
                "INSERT INTO sync_events(project_id, changed_unit_id, affected_units, strategy, impact_level, done) VALUES(?,?,?,?,?,0)",
                (project_id, changed_unit_id, json.dumps(dep_ids), strategy, impact),
            )
            sync_event_id = int(cur.lastrowid)

        self.generate_sync_diffs(project_id, sync_event_id, old_target, new_target)
        return sync_event_id

    def generate_sync_diffs(self, project_id: int, sync_event_id: int, old_target: str, new_target: str) -> int:
        replacements = self._guess_term_replacements(old_target, new_target)
        with get_conn(self.db_path) as conn:
            se = conn.execute("SELECT * FROM sync_events WHERE id=? AND project_id=?", (sync_event_id, project_id)).fetchone()
            if not se:
                raise ValueError("sync event not found")
            affected_ids = json.loads(str(se["affected_units"]))
            rows = conn.execute(
                f"SELECT id, target_text FROM units WHERE id IN ({','.join(['?']*len(affected_ids))})" if affected_ids else "SELECT id, target_text FROM units WHERE 1=0",
                tuple(affected_ids),
            ).fetchall() if affected_ids else []

            conn.execute("DELETE FROM sync_diffs WHERE sync_event_id=?", (sync_event_id,))
            created = 0
            for r in rows:
                before = str(r["target_text"] or "")
                suggested = before
                reason = {"replacements": replacements, "strategy": se["strategy"]}
                if se["strategy"] == "term_only":
                    for old_t, new_t in replacements:
                        suggested = suggested.replace(old_t, new_t)
                elif se["strategy"] == "partial_retranslate":
                    suggested = self._apply_glossary(project_id, suggested)
                    for old_t, new_t in replacements:
                        suggested = suggested.replace(old_t, new_t)
                else:
                    for old_t, new_t in replacements:
                        suggested = suggested.replace(old_t, new_t)
                conn.execute(
                    "INSERT INTO sync_diffs(sync_event_id, unit_id, before_text, suggested_text, reason_json, accepted) VALUES(?,?,?,?,?,NULL)",
                    (sync_event_id, int(r["id"]), before, suggested, json.dumps(reason, ensure_ascii=False)),
                )
                created += 1
        self._log(project_id, "sync_event", sync_event_id, "generate_sync_diffs", {"count": created})
        return created

    def list_sync_events(self, project_id: int) -> List[Dict[str, Any]]:
        with get_conn(self.db_path) as conn:
            rows = conn.execute("SELECT * FROM sync_events WHERE project_id=? ORDER BY id DESC", (project_id,)).fetchall()
        out = []
        for r in rows:
            d = dict(r)
            d["affected_units"] = json.loads(str(d["affected_units"]))
            out.append(d)
        return out

    def list_sync_diffs(self, project_id: int, sync_event_id: int) -> List[Dict[str, Any]]:
        with get_conn(self.db_path) as conn:
            se = conn.execute("SELECT id FROM sync_events WHERE id=? AND project_id=?", (sync_event_id, project_id)).fetchone()
            if not se:
                raise ValueError("sync event not found")
            rows = conn.execute("SELECT * FROM sync_diffs WHERE sync_event_id=? ORDER BY id", (sync_event_id,)).fetchall()
        out = []
        for r in rows:
            d = dict(r)
            d["reason_json"] = json.loads(str(d["reason_json"]))
            out.append(d)
        return out

    def apply_sync_diff(self, project_id: int, sync_diff_id: int, accept: bool) -> Dict[str, Any]:
        with get_conn(self.db_path) as conn:
            row = conn.execute(
                """
                SELECT sd.*, se.project_id FROM sync_diffs sd
                JOIN sync_events se ON se.id=sd.sync_event_id
                WHERE sd.id=?
                """,
                (sync_diff_id,),
            ).fetchone()
            if not row or int(row["project_id"]) != project_id:
                raise ValueError("sync diff not found")
            conn.execute("UPDATE sync_diffs SET accepted=? WHERE id=?", (1 if accept else 0, sync_diff_id))
            if accept:
                conn.execute(
                    "UPDATE units SET target_text=?, status='translated', updated_at=CURRENT_TIMESTAMP WHERE id=?",
                    (row["suggested_text"], int(row["unit_id"])),
                )
            total = conn.execute("SELECT COUNT(*) AS c FROM sync_diffs WHERE sync_event_id=?", (int(row["sync_event_id"]),)).fetchone()["c"]
            done = conn.execute("SELECT COUNT(*) AS c FROM sync_diffs WHERE sync_event_id=? AND accepted IS NOT NULL", (int(row["sync_event_id"]),)).fetchone()["c"]
            if int(total) == int(done):
                conn.execute("UPDATE sync_events SET done=1 WHERE id=?", (int(row["sync_event_id"]),))
        self._log(project_id, "sync_diff", sync_diff_id, "apply_sync_diff", {"accept": accept})
        return {"sync_diff_id": sync_diff_id, "accepted": accept}

    def apply_sync_event_all(self, project_id: int, sync_event_id: int, accept: bool) -> Dict[str, Any]:
        diffs = self.list_sync_diffs(project_id, sync_event_id)
        for d in diffs:
            if d["accepted"] is None:
                self.apply_sync_diff(project_id, int(d["id"]), accept)
        return {"sync_event_id": sync_event_id, "applied": len(diffs), "accept": accept}

    def set_sync_strategy(self, project_id: int, sync_event_id: int, strategy: str) -> Dict[str, Any]:
        if strategy not in ("suggestive_sync", "term_only", "partial_retranslate"):
            raise ValueError("invalid strategy")
        with get_conn(self.db_path) as conn:
            row = conn.execute("SELECT * FROM sync_events WHERE id=? AND project_id=?", (sync_event_id, project_id)).fetchone()
            if not row:
                raise ValueError("sync event not found")
            conn.execute("UPDATE sync_events SET strategy=?, done=0 WHERE id=?", (strategy, sync_event_id))
            changed = conn.execute("SELECT target_text FROM units WHERE id=?", (int(row["changed_unit_id"]),)).fetchone()
            old = ""
            new = str(changed["target_text"] or "") if changed else ""
        count = self.generate_sync_diffs(project_id, sync_event_id, old, new)
        self._log(project_id, "sync_event", sync_event_id, "set_sync_strategy", {"strategy": strategy, "diff_count": count})
        return {"sync_event_id": sync_event_id, "strategy": strategy, "diff_count": count}

    # -----------------------------
    # Dependency graph
    # -----------------------------
    def _update_dependency_graph(self, project_id: int) -> None:
        with get_conn(self.db_path) as conn:
            conn.execute("DELETE FROM unit_dependencies WHERE project_id=?", (project_id,))
            units = conn.execute("SELECT id, seq, source_text, target_text FROM units WHERE project_id=? ORDER BY seq", (project_id,)).fetchall()
            term_sets = {int(u["id"]): set(self._extract_terms(str(u["source_text"]) + "\n" + str(u["target_text"] or ""))) for u in units}
            for i, u in enumerate(units):
                from_id = int(u["id"])
                for j in range(i + 1, len(units)):
                    v = units[j]
                    to_id = int(v["id"])
                    shared = term_sets[from_id].intersection(term_sets[to_id])
                    if not shared:
                        continue
                    dist = j - i
                    weight = min(1.0, 0.2 + len(shared) * 0.02 + (1.0 / max(1, dist + 1)))
                    conn.execute(
                        "INSERT INTO unit_dependencies(project_id, from_unit_id, to_unit_id, dep_type, weight) VALUES(?,?,?,?,?)",
                        (project_id, from_id, to_id, "term_overlap", weight),
                    )

    # -----------------------------
    # Internals
    # -----------------------------
    def _translate_with_provider(self, project_id: int, unit_id: int, source_text: str) -> str:
        cfg = self.get_translator_config(project_id)
        if int(cfg.get("enabled", 0)) != 1:
            return self._mock_translate(source_text)
        provider = str(cfg.get("provider", "mock")).lower()
        # moonshot uses OpenAI-compatible API
        if provider in ("openai", "moonshot"):
            translated = self._translate_openai(project_id, unit_id, source_text, cfg)
            if translated:
                return translated
        return self._mock_translate(source_text)

    def _translation_context(self, project_id: int, unit_id: int) -> Dict[str, Any]:
        with get_conn(self.db_path) as conn:
            prompt = conn.execute(
                "SELECT content FROM prompts WHERE project_id=? AND confirmed=1 ORDER BY version DESC LIMIT 1",
                (project_id,),
            ).fetchone()
            few = conn.execute(
                "SELECT source_text, target_text FROM few_shots WHERE project_id=? ORDER BY id DESC LIMIT 3",
                (project_id,),
            ).fetchall()
            unit = conn.execute("SELECT seq, previous_unit_summary FROM units WHERE id=? AND project_id=?", (unit_id, project_id)).fetchone()
        glossary = self.list_glossary(project_id)[:30]
        return {
            "prompt": str(prompt["content"]) if prompt else "",
            "few_shot": [{"source": str(r["source_text"]), "target": str(r["target_text"])} for r in few],
            "seq": int(unit["seq"]) if unit else 0,
            "previous_summary": str(unit["previous_unit_summary"] or "") if unit else "",
            "glossary": [{"source": g["source_term"], "target": g["target_term"]} for g in glossary],
        }

    def _translate_openai(self, project_id: int, unit_id: int, source_text: str, cfg: Dict[str, Any]) -> Optional[str]:
        # 优先使用环境变量，其次使用数据库存储的 key
        api_key = os.getenv(str(cfg.get("api_key_env", "MOONSHOT_API_KEY")), "").strip()
        if not api_key:
            api_key = str(cfg.get("api_key", "")).strip()
        if not api_key:
            return None

        ctx = self._translation_context(project_id, unit_id)

        # 构建高质量翻译系统提示词
        system_parts = [
            "你是一位资深文学翻译专家，专注于中英双语翻译，精通原文风格还原与目标语言表达。",
            "翻译时请遵循以下原则：",
            "1. 忠实原文：准确传达原文含义，不增删内容；",
            "2. 保留标记：所有脚注标记（如 [1]、^1、(1)）必须原样保留，数量与原文一致；",
            "3. 风格一致：保持与前文已确认译文的语言风格、用词习惯一致；",
            "4. 术语统一：严格遵循术语表中的标准译法；",
            "5. 仅输出译文，不附加解释或注释。",
        ]
        if ctx["prompt"]:
            system_parts.append(f"\n用户特殊要求：\n{ctx['prompt']}")
        system_text = "\n".join(system_parts)

        examples: List[Dict[str, str]] = []
        for e in ctx["few_shot"]:
            examples.append({"role": "user", "content": f"原文：\n{e['source']}"})
            examples.append({"role": "assistant", "content": f"译文：\n{e['target']}"})

        glossary_lines = "\n".join(f"- {g['source']} → {g['target']}" for g in ctx["glossary"][:30])
        context_parts = [f"当前单元序号：{ctx['seq']}"]
        if ctx["previous_summary"]:
            context_parts.append(f"前一单元摘要（供参考）：{ctx['previous_summary']}")
        if glossary_lines:
            context_parts.append(f"术语表（请严格遵守）：\n{glossary_lines}")
        context_parts.append(f"\n请将以下原文翻译为中文：\n\n{source_text}")
        user_text = "\n".join(context_parts)

        payload = {
            "model": str(cfg.get("model", "moonshot-v1-32k")),
            "messages": [
                {"role": "system", "content": system_text},
                *examples,
                {"role": "user", "content": user_text},
            ],
            "temperature": float(cfg.get("temperature", 0.3)),
        }
        data = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        api_base = str(cfg.get("api_base", "https://api.moonshot.cn/v1")).rstrip("/")
        url = f"{api_base}/chat/completions"
        req = urllib.request.Request(
            url,
            data=data,
            headers={
                "Content-Type": "application/json; charset=utf-8",
                "Authorization": f"Bearer {api_key}",
            },
            method="POST",
        )
        try:
            with urllib.request.urlopen(req, timeout=60) as resp:
                body = json.loads(resp.read().decode("utf-8"))
            content = body["choices"][0]["message"]["content"]
            return str(content).strip()
        except urllib.error.HTTPError as e:
            err_body = e.read().decode("utf-8", errors="replace")
            raise RuntimeError(f"API 请求失败 (HTTP {e.code}): {err_body[:300]}") from e
        except (urllib.error.URLError, KeyError, ValueError) as e:
            raise RuntimeError(f"API 调用异常: {e}") from e

    def _mock_translate(self, text: str) -> str:
        lines = text.splitlines()
        out = []
        for line in lines:
            stripped = line.strip()
            if CHAPTER_HEADING.match(stripped):
                out.append(f"[ZH]{line}")
            else:
                out.append(line)
        return "\n".join(out)

    def _apply_glossary(self, project_id: int, text: str) -> str:
        terms = self.list_glossary(project_id)
        out = text
        # high priority first
        for t in sorted(terms, key=lambda x: int(x.get("priority", 1)), reverse=True):
            source_term = str(t["source_term"])
            target_term = str(t["target_term"])
            aliases = t.get("aliases_json") or []
            all_keys = [source_term] + [str(a) for a in aliases]
            for key in all_keys:
                out = re.sub(rf"\b{re.escape(key)}\b", target_term, out)
        return out

    def _extract_text(self, path: Path) -> str:
        suffix = path.suffix.lower()
        if suffix == ".txt":
            return path.read_text(encoding="utf-8")
        if suffix == ".docx":
            try:
                from docx import Document  # type: ignore
            except Exception as exc:
                raise RuntimeError("DOCX import requires python-docx") from exc
            doc = Document(str(path))
            return "\n".join(p.text for p in doc.paragraphs)
        if suffix == ".pdf":
            try:
                from pypdf import PdfReader  # type: ignore
            except Exception as exc:
                raise RuntimeError("PDF import requires pypdf and text-selectable PDFs") from exc
            reader = PdfReader(str(path))
            return "\n\n".join((page.extract_text() or "") for page in reader.pages)
        raise ValueError("Unsupported text document type. Use txt/docx/pdf.")

    def _clean_text(self, text: str, remove_headers: bool, normalize_blank_lines: bool) -> str:
        x = text.replace("\r\n", "\n").replace("\r", "\n")
        x = x.replace("\f", "\n")
        if remove_headers:
            x = re.sub(r"^\s*Page\s+\d+\s*$", "", x, flags=re.MULTILINE)
            x = re.sub(r"^\s*\[p\.\d+\]\s*$", "", x, flags=re.MULTILINE)
        if normalize_blank_lines:
            x = re.sub(r"\n{3,}", "\n\n", x)
        return x.strip() + "\n"

    def _clean_text_rules(self, text: str) -> str:
        """Rule-based cleaning: normalize line endings, strip page numbers, fix hyphenated breaks."""
        text = text.replace("\r\n", "\n").replace("\r", "\n").replace("\f", "\n")
        # Remove standalone page-number lines: bare digits, or "- N -" / "— N —"
        text = re.sub(r"^\s*[-—]?\s*\d+\s*[-—]?\s*$", "", text, flags=re.MULTILINE)
        # Remove "Page N" / "第N页" lines
        text = re.sub(r"^\s*(Page\s+\d+|第\s*\d+\s*页)\s*$", "", text, flags=re.MULTILINE | re.IGNORECASE)
        # Fix PDF hyphenated line-break: "word-\nnext" → "wordnext"
        text = re.sub(r"(\w)-\n(\w)", r"\1\2", text)
        # Collapse 3+ blank lines to 2
        text = re.sub(r"\n{3,}", "\n\n", text)
        return text.strip()

    def _chunk_text_for_llm(self, text: str, max_chars: int = 3000) -> List[str]:
        """Split text into LLM-sized chunks at natural (double-newline) boundaries."""
        if len(text) <= max_chars:
            return [text]
        # Prefer splitting at paragraph breaks; fall back to line breaks
        sep = "\n\n" if "\n\n" in text else "\n"
        parts = text.split(sep)
        chunks: List[str] = []
        current: List[str] = []
        current_len = 0
        for part in parts:
            part_len = len(part) + len(sep)
            if current and current_len + part_len > max_chars:
                chunks.append(sep.join(current))
                current = [part]
                current_len = part_len
            else:
                current.append(part)
                current_len += part_len
        if current:
            chunks.append(sep.join(current))
        return chunks

    def _llm_build_paragraphs(self, project_id: int, text: str) -> List[str]:
        """Use LLM to reformat text into clean paragraphs; falls back to rule-based if unavailable."""
        cfg = self.get_translator_config(project_id)
        api_key = os.getenv(str(cfg.get("api_key_env", "MOONSHOT_API_KEY")), "").strip()
        if not api_key:
            api_key = str(cfg.get("api_key", "")).strip()
        use_llm = bool(api_key) and int(cfg.get("enabled", 0)) == 1

        chunks = self._chunk_text_for_llm(text, max_chars=3000)
        all_paragraphs: List[str] = []
        for chunk in chunks:
            if use_llm:
                paras = self._llm_segment_chunk(cfg, api_key, chunk)
            else:
                paras = self._rule_fallback_paragraphs(chunk)
            all_paragraphs.extend(paras)

        # Merge consecutive very-short paragraphs (headings, fragments)
        return self._merge_short_paragraphs(all_paragraphs, min_chars=80)

    def _llm_segment_chunk(self, cfg: Dict[str, Any], api_key: str, chunk: str) -> List[str]:
        """Ask LLM to reassemble a text chunk into proper paragraphs (double-newline separated)."""
        system_text = (
            "你是专业的文本整理专家。请将以下原始文本整理为规范的段落格式，要求：\n"
            "1. 将属于同一语义段落的碎行合并（修复 PDF 提取导致的换行截断）\n"
            "2. 不同语义段落之间保留空行（用两个换行符分隔）\n"
            "3. 不添加、删除、修改任何实质性文字内容，保持原文语言不变\n"
            "4. 删除孤立的页码行、页眉、页脚\n"
            "5. 只输出整理后的纯文本，不加任何说明或注释"
        )
        payload = {
            "model": str(cfg.get("model", "moonshot-v1-32k")),
            "messages": [
                {"role": "system", "content": system_text},
                {"role": "user", "content": chunk},
            ],
            "temperature": 0.1,
            "max_tokens": 4096,
        }
        data = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        api_base = str(cfg.get("api_base", "https://api.moonshot.cn/v1")).rstrip("/")
        req = urllib.request.Request(
            f"{api_base}/chat/completions",
            data=data,
            headers={
                "Content-Type": "application/json; charset=utf-8",
                "Authorization": f"Bearer {api_key}",
            },
            method="POST",
        )
        try:
            with urllib.request.urlopen(req, timeout=120) as resp:
                body = json.loads(resp.read().decode("utf-8"))
            result = str(body["choices"][0]["message"]["content"]).strip()
            paras = [p.strip() for p in re.split(r"\n{2,}", result) if p.strip()]
            return paras if paras else self._rule_fallback_paragraphs(chunk)
        except Exception:
            # LLM failed → fall back to rule-based for this chunk
            return self._rule_fallback_paragraphs(chunk)

    def _rule_fallback_paragraphs(self, text: str) -> List[str]:
        """Rule-based paragraph detection used when LLM is unavailable."""
        paras = [p.strip() for p in re.split(r"\n{2,}", text) if p.strip()]
        if not paras:
            paras = [p.strip() for p in text.split("\n") if p.strip()]
        return paras

    def _merge_short_paragraphs(self, paras: List[str], min_chars: int = 80) -> List[str]:
        """Merge consecutive very-short paragraphs to avoid fragment units."""
        if not paras:
            return []
        result = [paras[0]]
        for p in paras[1:]:
            if len(result[-1]) < min_chars:
                result[-1] = result[-1] + "\n\n" + p
            else:
                result.append(p)
        return result

    def _guess_term_replacements(self, old_text: str, new_text: str) -> List[Tuple[str, str]]:
        old_tokens = WORD_PATTERN.findall(old_text)[:50]
        new_tokens = WORD_PATTERN.findall(new_text)[:50]
        sm = difflib.SequenceMatcher(a=old_tokens, b=new_tokens)
        out: List[Tuple[str, str]] = []
        for tag, i1, i2, j1, j2 in sm.get_opcodes():
            if tag == "replace" and (i2 - i1) == (j2 - j1):
                for k in range(i2 - i1):
                    o = old_tokens[i1 + k]
                    n = new_tokens[j1 + k]
                    if o != n:
                        out.append((o, n))
        return out[:8]
