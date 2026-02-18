#!/usr/bin/env python3
import json
import mimetypes
import re
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlparse

import sys

ROOT = Path(__file__).resolve().parent
FRONTEND_DIST = ROOT / "frontend" / "dist"
sys.path.insert(0, str(ROOT / "src"))

from agentic_translator.service import AgenticTranslatorService

DB_PATH = str(ROOT / "data" / "app.db")
UPLOAD_DIR = ROOT / "data" / "uploads"
UPLOAD_DIR.mkdir(parents=True, exist_ok=True)
SERVICE = AgenticTranslatorService(DB_PATH)
SERVICE.init()


def _json(handler: BaseHTTPRequestHandler, code: int, payload):
    body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
    handler.send_response(code)
    handler.send_header("Content-Type", "application/json; charset=utf-8")
    handler.send_header("Content-Length", str(len(body)))
    handler.end_headers()
    handler.wfile.write(body)


def _read_json(handler: BaseHTTPRequestHandler):
    length = int(handler.headers.get("Content-Length", "0"))
    raw = handler.rfile.read(length) if length > 0 else b"{}"
    return json.loads(raw.decode("utf-8"))


def _parse_file_upload(handler: BaseHTTPRequestHandler):
    """Parse multipart/form-data. Returns (filename: str, data: bytes)."""
    content_type = handler.headers.get("Content-Type", "")
    content_length = int(handler.headers.get("Content-Length", 0))
    raw_body = handler.rfile.read(content_length)

    boundary = None
    for part in content_type.split(";"):
        part = part.strip()
        if part.lower().startswith("boundary="):
            boundary = part[9:].strip().strip('"')
            break
    if not boundary:
        raise ValueError("No boundary found in Content-Type")

    sep = ("--" + boundary).encode()
    for seg in raw_body.split(sep):
        if not seg or seg.startswith(b"--"):
            continue
        if seg.startswith(b"\r\n"):
            seg = seg[2:]
        split_idx = seg.find(b"\r\n\r\n")
        if split_idx == -1:
            continue
        header_block = seg[:split_idx].decode("utf-8", errors="replace")
        file_data = seg[split_idx + 4:]
        if file_data.endswith(b"\r\n"):
            file_data = file_data[:-2]
        filename = None
        for line in header_block.splitlines():
            if "content-disposition" in line.lower() and "filename=" in line.lower():
                for token in line.split(";"):
                    token = token.strip()
                    if token.lower().startswith("filename="):
                        filename = token[9:].strip().strip("\"'")
                        break
        if filename:
            return filename, file_data
    raise ValueError("No file part found in multipart upload")


def _serve_file(handler: BaseHTTPRequestHandler, file_path: Path) -> bool:
    if not file_path.exists() or not file_path.is_file():
        return False
    body = file_path.read_bytes()
    mime, _ = mimetypes.guess_type(str(file_path))
    handler.send_response(200)
    handler.send_header("Content-Type", (mime or "application/octet-stream") + "; charset=utf-8" if (mime or "").startswith("text/") else (mime or "application/octet-stream"))
    handler.send_header("Content-Length", str(len(body)))
    handler.end_headers()
    handler.wfile.write(body)
    return True


class Handler(BaseHTTPRequestHandler):
    def do_GET(self):
        parsed = urlparse(self.path)
        path = parsed.path

        if path in ("/", "/index.html"):
            if _serve_file(self, FRONTEND_DIST / "index.html"):
                return
            return _json(
                self,
                200,
                {
                    "message": "Frontend dist not found. Run `cd agentic_translator/frontend && npm run dev` and open http://127.0.0.1:5174",
                },
            )
        if not path.startswith("/api/"):
            # Serve built frontend assets if available.
            if _serve_file(self, FRONTEND_DIST / path.lstrip("/")):
                return

        try:
            if path == "/api/health":
                return _json(self, 200, {"ok": True})

            if path == "/api/projects":
                return _json(self, 200, {"projects": SERVICE.list_projects()})

            m = re.fullmatch(r"/api/projects/(\d+)", path)
            if m:
                pid = int(m.group(1))
                return _json(self, 200, SERVICE.get_project(pid))

            m = re.fullmatch(r"/api/projects/(\d+)/units", path)
            if m:
                pid = int(m.group(1))
                return _json(self, 200, {"units": SERVICE.list_units(pid)})

            m = re.fullmatch(r"/api/projects/(\d+)/units/(\d+)", path)
            if m:
                pid = int(m.group(1))
                uid = int(m.group(2))
                return _json(self, 200, SERVICE.get_unit(pid, uid))

            m = re.fullmatch(r"/api/projects/(\d+)/prompts", path)
            if m:
                pid = int(m.group(1))
                return _json(self, 200, {"prompts": SERVICE.list_prompts(pid)})

            m = re.fullmatch(r"/api/projects/(\d+)/skills", path)
            if m:
                pid = int(m.group(1))
                return _json(self, 200, {"skills": SERVICE.list_skills(pid)})

            m = re.fullmatch(r"/api/projects/(\d+)/translator-config", path)
            if m:
                pid = int(m.group(1))
                return _json(self, 200, SERVICE.get_translator_config(pid))

            m = re.fullmatch(r"/api/projects/(\d+)/glossary", path)
            if m:
                pid = int(m.group(1))
                return _json(self, 200, {"terms": SERVICE.list_glossary(pid)})

            m = re.fullmatch(r"/api/projects/(\d+)/sync-events", path)
            if m:
                pid = int(m.group(1))
                return _json(self, 200, {"sync_events": SERVICE.list_sync_events(pid)})

            m = re.fullmatch(r"/api/projects/(\d+)/sync-events/(\d+)/diffs", path)
            if m:
                pid = int(m.group(1))
                sid = int(m.group(2))
                return _json(self, 200, {"sync_diffs": SERVICE.list_sync_diffs(pid, sid)})

            _json(self, 404, {"error": "not found"})
        except Exception as exc:
            _json(self, 500, {"error": str(exc)})

    def do_POST(self):
        parsed = urlparse(self.path)
        path = parsed.path
        try:
            # File upload route must be handled before _read_json (different body format)
            m = re.fullmatch(r"/api/projects/(\d+)/upload", path)
            if m:
                pid = int(m.group(1))
                content_type = self.headers.get("Content-Type", "")
                if "multipart/form-data" not in content_type:
                    return _json(self, 400, {"error": "Expected multipart/form-data"})
                filename, file_data = _parse_file_upload(self)
                suffix = Path(filename).suffix.lower()
                allowed = {".txt", ".pdf", ".docx", ".csv", ".xlsx", ".json"}
                if suffix not in allowed:
                    return _json(self, 400, {"error": f"Unsupported file type '{suffix}'. Allowed: {', '.join(sorted(allowed))}"})
                safe_name = re.sub(r"[^\w.\-]", "_", filename)
                save_path = UPLOAD_DIR / f"project_{pid}_{safe_name}"
                save_path.write_bytes(file_data)
                if suffix in (".csv", ".xlsx", ".json"):
                    unit_ids = SERVICE.import_structured_pairs(pid, str(save_path))
                    return _json(self, 200, {"type": "structured", "unit_ids": unit_ids, "count": len(unit_ids)})
                else:
                    result = SERVICE.import_text_document(pid, str(save_path))
                    if result["char_count"] == 0:
                        return _json(self, 422, {"error": "PDF 似乎是扫描件（未检测到可提取文字）。请使用含可选取文字的 PDF，或改用 .txt / .docx 格式。"})
                    return _json(self, 200, {"type": "text", "document_id": result["document_id"], "char_count": result["char_count"]})

            data = _read_json(self)

            if path == "/api/init":
                SERVICE.init()
                return _json(self, 200, {"ok": True})

            if path == "/api/projects":
                pid = SERVICE.create_project(
                    data.get("name", "demo"), data.get("source_lang", "en"), data.get("target_lang", "zh")
                )
                return _json(self, 200, {"project_id": pid})

            m = re.fullmatch(r"/api/projects/(\d+)/manual-pair", path)
            if m:
                pid = int(m.group(1))
                uid = SERVICE.add_manual_pair(pid, str(data.get("source", "")), str(data.get("target", "")), str(data.get("title", "Manual Unit")))
                return _json(self, 200, {"unit_id": uid})

            m = re.fullmatch(r"/api/projects/(\d+)/import-structured", path)
            if m:
                pid = int(m.group(1))
                unit_ids = SERVICE.import_structured_records(pid, data.get("records", []))
                return _json(self, 200, {"unit_ids": unit_ids})

            m = re.fullmatch(r"/api/projects/(\d+)/import-text", path)
            if m:
                pid = int(m.group(1))
                text = str(data.get("text", ""))
                if not text.strip():
                    return _json(self, 400, {"error": "text is required"})
                p = UPLOAD_DIR / f"project_{pid}.txt"
                p.write_text(text, encoding="utf-8")
                result = SERVICE.import_text_document(pid, str(p))
                return _json(self, 200, result)

            m = re.fullmatch(r"/api/documents/(\d+)/clean-preview", path)
            if m:
                out = SERVICE.create_clean_preview(
                    int(m.group(1)),
                    bool(data.get("remove_headers", True)),
                    bool(data.get("normalize_blank_lines", True)),
                )
                return _json(self, 200, out)

            m = re.fullmatch(r"/api/clean/(\d+)/confirm", path)
            if m:
                SERVICE.confirm_clean_version(int(m.group(1)))
                return _json(self, 200, {"ok": True})

            m = re.fullmatch(r"/api/projects/(\d+)/split", path)
            if m:
                pid = int(m.group(1))
                created = SERVICE.split_units(pid, int(data["document_id"]), mode=str(data.get("mode", "smart")))
                return _json(self, 200, {"created_units": created})

            m = re.fullmatch(r"/api/projects/(\d+)/units/(\d+)/split", path)
            if m:
                pid = int(m.group(1))
                uid = int(m.group(2))
                out = SERVICE.split_unit(pid, uid, separator_regex=str(data.get("separator_regex", r"\n\s*\n")))
                return _json(self, 200, out)

            m = re.fullmatch(r"/api/projects/(\d+)/units/merge", path)
            if m:
                pid = int(m.group(1))
                out = SERVICE.merge_units(pid, int(data["first_unit_id"]), int(data["second_unit_id"]))
                return _json(self, 200, out)

            m = re.fullmatch(r"/api/projects/(\d+)/prompt", path)
            if m:
                pid = int(m.group(1))
                prompt_id = SERVICE.set_prompt(pid, str(data.get("content", "")))
                return _json(self, 200, {"prompt_id": prompt_id})

            m = re.fullmatch(r"/api/projects/(\d+)/few-shot", path)
            if m:
                pid = int(m.group(1))
                fid = SERVICE.add_few_shot(pid, str(data.get("source", "")), str(data.get("target", "")), str(data.get("note", "")))
                return _json(self, 200, {"few_shot_id": fid})

            m = re.fullmatch(r"/api/projects/(\d+)/scan-features", path)
            if m:
                pid = int(m.group(1))
                return _json(self, 200, SERVICE.scan_features(pid))

            m = re.fullmatch(r"/api/projects/(\d+)/skills/generate", path)
            if m:
                pid = int(m.group(1))
                sid = SERVICE.generate_skills(pid)
                return _json(self, 200, {"skills_id": sid})

            m = re.fullmatch(r"/api/projects/(\d+)/skills/update", path)
            if m:
                pid = int(m.group(1))
                SERVICE.update_skills_content(pid, int(data["skills_version"]), data["content_json"])
                return _json(self, 200, {"ok": True})

            m = re.fullmatch(r"/api/projects/(\d+)/translator-config", path)
            if m:
                pid = int(m.group(1))
                out = SERVICE.set_translator_config(
                    pid,
                    provider=data.get("provider"),
                    model=data.get("model"),
                    api_base=data.get("api_base"),
                    api_key_env=data.get("api_key_env"),
                    temperature=data.get("temperature"),
                    enabled=data.get("enabled"),
                )
                return _json(self, 200, out)

            m = re.fullmatch(r"/api/projects/(\d+)/strategy/confirm", path)
            if m:
                pid = int(m.group(1))
                SERVICE.confirm_strategy(pid, int(data["prompt_version"]), int(data["skills_version"]))
                return _json(self, 200, {"ok": True})

            m = re.fullmatch(r"/api/projects/(\d+)/glossary/upsert", path)
            if m:
                pid = int(m.group(1))
                term_id = SERVICE.upsert_glossary_term(
                    pid,
                    str(data["source_term"]),
                    str(data["target_term"]),
                    data.get("aliases", []),
                    int(data.get("priority", 1)),
                    str(data.get("scope", "global")),
                )
                return _json(self, 200, {"term_id": term_id})

            m = re.fullmatch(r"/api/projects/(\d+)/units/(\d+)/extract-terms", path)
            if m:
                pid = int(m.group(1))
                uid = int(m.group(2))
                terms = SERVICE.extract_new_terms(pid, uid, int(data.get("top_n", 20)))
                return _json(self, 200, {"terms": terms})

            m = re.fullmatch(r"/api/projects/(\d+)/units/(\d+)/translate", path)
            if m:
                pid = int(m.group(1))
                uid = int(m.group(2))
                return _json(self, 200, SERVICE.translate_unit(pid, uid))

            m = re.fullmatch(r"/api/projects/(\d+)/units/(\d+)/confirm", path)
            if m:
                pid = int(m.group(1))
                uid = int(m.group(2))
                out = SERVICE.confirm_unit(pid, uid, mismatch_policy=str(data.get("mismatch_policy", "warn_block")))
                return _json(self, 200, out)

            m = re.fullmatch(r"/api/projects/(\d+)/units/(\d+)/edit", path)
            if m:
                pid = int(m.group(1))
                uid = int(m.group(2))
                sync_event_id = SERVICE.edit_unit(pid, uid, data.get("source"), data.get("target"))
                return _json(self, 200, {"sync_event_id": sync_event_id})

            m = re.fullmatch(r"/api/projects/(\d+)/sync-events/(\d+)/strategy", path)
            if m:
                pid = int(m.group(1))
                sid = int(m.group(2))
                out = SERVICE.set_sync_strategy(pid, sid, str(data.get("strategy", "suggestive_sync")))
                return _json(self, 200, out)

            m = re.fullmatch(r"/api/projects/(\d+)/sync-diffs/(\d+)/apply", path)
            if m:
                pid = int(m.group(1))
                did = int(m.group(2))
                out = SERVICE.apply_sync_diff(pid, did, bool(data.get("accept", True)))
                return _json(self, 200, out)

            m = re.fullmatch(r"/api/projects/(\d+)/sync-events/(\d+)/apply-all", path)
            if m:
                pid = int(m.group(1))
                sid = int(m.group(2))
                out = SERVICE.apply_sync_event_all(pid, sid, bool(data.get("accept", True)))
                return _json(self, 200, out)

            return _json(self, 404, {"error": "not found"})
        except Exception as exc:
            return _json(self, 500, {"error": str(exc)})


def main():
    port = 8008
    server = ThreadingHTTPServer(("127.0.0.1", port), Handler)
    print(f"Agentic Translator backend running at http://127.0.0.1:{port}")
    server.serve_forever()


if __name__ == "__main__":
    main()
