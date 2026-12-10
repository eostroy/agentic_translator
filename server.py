#!/usr/bin/env python3
"""
Agentic Translator Server
=========================

Architecture: Two decoupled modules
- Module A: Import & Clean (File upload, text cleaning, unit splitting)
- Module B: Translation (Unit translation, strategy, glossary, sync)

Routes are grouped by module below.
"""
import json
import mimetypes
import re
import uuid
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
        raise ValueError("Missing boundary in Content-Type")

    boundary_bytes = ("--" + boundary).encode("utf-8")
    parts = raw_body.split(boundary_bytes)

    for part in parts:
        part = part.strip()
        if not part or part == b"--":
            continue

        header_end = part.find(b"\r\n\r\n")
        if header_end == -1:
            continue

        headers = part[:header_end].decode("utf-8", errors="ignore")
        body = part[header_end + 4 :]
        if body.endswith(b"\r\n"):
            body = body[:-2]

        filename = None
        for line in headers.split("\r\n"):
            if line.lower().startswith("content-disposition"):
                match = re.search(r'filename="([^"]+)"', line)
                if match:
                    filename = match.group(1)

        if filename:
            return filename, body

    raise ValueError("No file found in upload")


class Handler(BaseHTTPRequestHandler):
    def log_message(self, fmt, *args):
        pass  # Suppress default logging

    def do_GET(self):
        parsed = urlparse(self.path)
        path = parsed.path

        # ========== Global AI config ==========
        if path == "/api/config/ai":
            cfg = SERVICE.get_global_ai_config()
            safe = {k: v for k, v in cfg.items() if k != "api_key"}
            return _json(self, 200, safe)

        # ========== Module A: Import & Clean ==========
        if path == "/api/health":
            return _json(self, 200, {"status": "ok", "modules": ["import_clean", "translation"]})

        if path == "/api/projects":
            data = SERVICE.list_projects()
            return _json(self, 200, {"projects": data})

        if path.startswith("/api/projects/"):
            parts = path.split("/")
            if len(parts) >= 4:
                project_id = int(parts[3])

                # Project management: Project details
                if len(parts) == 4:
                    proj = SERVICE.get_project(project_id)
                    return _json(self, 200, proj)

                # Project management: Documents
                if len(parts) == 5 and parts[4] == "documents":
                    docs = SERVICE.list_project_documents(project_id)
                    return _json(self, 200, {"documents": docs})

                # Project management: Audit log
                if len(parts) == 5 and parts[4] == "audit-log":
                    logs = SERVICE.list_audit_logs(project_id)
                    return _json(self, 200, {"logs": logs})

                # Import & Clean: Document/units list
                if len(parts) >= 5 and parts[4] == "units":
                    if len(parts) == 5:
                        units = SERVICE.list_units(project_id)
                        return _json(self, 200, {"units": units})
                    if len(parts) == 6:
                        unit_id = int(parts[5])
                        unit = SERVICE.get_unit(project_id, unit_id)
                        return _json(self, 200, unit)

                # Translation: Configuration (strip raw api_key before sending to client)
                if len(parts) == 5 and parts[4] == "translator-config":
                    cfg = SERVICE.get_translator_config(project_id)
                    safe = {k: v for k, v in cfg.items() if k != "api_key"}
                    return _json(self, 200, safe)

                if len(parts) == 5 and parts[4] == "prompts":
                    rows = SERVICE.list_prompts(project_id)
                    return _json(self, 200, {"prompts": rows})

                if len(parts) == 5 and parts[4] == "skills":
                    rows = SERVICE.list_skills(project_id)
                    return _json(self, 200, {"skills": rows})

                # Translation: Glossary
                if len(parts) == 5 and parts[4] == "glossary":
                    terms = SERVICE.list_glossary(project_id)
                    return _json(self, 200, {"terms": terms})

                # Translation: Sync events
                if len(parts) >= 5 and parts[4] == "sync-events":
                    if len(parts) == 5:
                        events = SERVICE.list_sync_events(project_id)
                        return _json(self, 200, {"events": events})
                    if len(parts) == 7 and parts[6] == "diffs":
                        event_id = int(parts[5])
                        diffs = SERVICE.get_sync_diffs(event_id)
                        return _json(self, 200, {"diffs": diffs})

        # Static files
        if FRONTEND_DIST.exists():
            static_file = FRONTEND_DIST / path.lstrip("/")
            if static_file.is_file():
                self.send_response(200)
                ctype, _ = mimetypes.guess_type(str(static_file))
                self.send_header("Content-Type", ctype or "application/octet-stream")
                self.end_headers()
                self.wfile.write(static_file.read_bytes())
                return

            index_file = FRONTEND_DIST / "index.html"
            if index_file.is_file():
                self.send_response(200)
                self.send_header("Content-Type", "text/html")
                self.end_headers()
                self.wfile.write(index_file.read_bytes())
                return

        return _json(self, 404, {"error": "Not found"})

    def do_POST(self):
        parsed = urlparse(self.path)
        path = parsed.path

        # ========== Global AI config ==========
        if path == "/api/config/ai":
            body = _read_json(self)
            cfg = SERVICE.set_global_ai_config(
                provider=body.get("provider"),
                model=body.get("model"),
                api_base=body.get("api_base"),
                api_key=body.get("api_key"),
                api_format=body.get("api_format"),
                temperature=body.get("temperature"),
                enabled=body.get("enabled"),
            )
            safe = {k: v for k, v in cfg.items() if k != "api_key"}
            return _json(self, 200, safe)

        # ========== Module A: Import & Clean ==========
        if path == "/api/init":
            SERVICE.init()
            return _json(self, 200, {"initialized": True})

        if path == "/api/projects":
            body = _read_json(self)
            pid = SERVICE.create_project(body.get("name"), body.get("source_lang"), body.get("target_lang"))
            return _json(self, 200, {"project_id": pid})

        if path.startswith("/api/projects/"):
            parts = path.split("/")
            if len(parts) >= 4:
                project_id = int(parts[3])

                # Project management: Delete project
                if len(parts) == 5 and parts[4] == "delete":
                    try:
                        out = SERVICE.delete_project(project_id)
                        return _json(self, 200, out)
                    except Exception as e:
                        return _json(self, 400, {"error": str(e)})

                # Project management: Rename project
                if len(parts) == 5 and parts[4] == "rename":
                    body = _read_json(self)
                    try:
                        out = SERVICE.rename_project(project_id, body.get("name", ""))
                        return _json(self, 200, out)
                    except Exception as e:
                        return _json(self, 400, {"error": str(e)})

                # Import & Clean: File upload
                if len(parts) == 5 and parts[4] == "upload":
                    try:
                        filename, data = _parse_file_upload(self)
                        saved_path = UPLOAD_DIR / filename
                        saved_path.write_bytes(data)
                        suffix = saved_path.suffix.lower()
                        if suffix in (".csv", ".xlsx", ".json"):
                            # Structured bilingual files → create units directly
                            unit_ids = SERVICE.import_structured_pairs(project_id, str(saved_path))
                            result = {"unit_ids": unit_ids, "count": len(unit_ids)}
                        else:
                            # Text documents (.txt / .pdf / .docx) → create document for splitting
                            result = SERVICE.import_text_document(project_id, str(saved_path))
                            if result.get("char_count", 0) == 0:
                                return _json(self, 422, {"error": "文件内容为空，可能是扫描版 PDF，请使用文本版 PDF 或改用 .txt 格式"})
                        return _json(self, 200, result)
                    except Exception as e:
                        return _json(self, 400, {"error": str(e)})

                # Import & Clean: Manual pair import
                if len(parts) == 5 and parts[4] == "manual-pair":
                    body = _read_json(self)
                    unit_id = SERVICE.add_manual_pair(
                        project_id,
                        body.get("source_text"),
                        body.get("target_text"),
                        body.get("seq"),
                    )
                    return _json(self, 200, {"unit_id": unit_id})

                # Import & Clean: Structured import
                if len(parts) == 5 and parts[4] == "import-structured":
                    body = _read_json(self)
                    unit_ids = SERVICE.import_structured_pairs(project_id, body.get("path"))
                    return _json(self, 200, {"unit_ids": unit_ids})

                # Import & Clean: Text import (paste)
                if len(parts) == 5 and parts[4] == "import-text":
                    body = _read_json(self)
                    text = body.get("text", "")
                    if not text.strip():
                        return _json(self, 400, {"error": "文本内容不能为空"})
                    # Write to a temp .txt file so import_text_document can read it
                    tmp_path = UPLOAD_DIR / f"paste_{project_id}_{uuid.uuid4().hex[:8]}.txt"
                    tmp_path.write_text(text, encoding="utf-8")
                    result = SERVICE.import_text_document(project_id, str(tmp_path))
                    return _json(self, 200, result)

                # Import & Clean: Clean preview
                if path.startswith("/api/documents/") and len(parts) == 4 and parts[3].isdigit():
                    doc_id = int(parts[3])
                    if parts[4] == "clean-preview":
                        out = SERVICE.create_clean_preview(doc_id)
                        return _json(self, 200, out)

                # Import & Clean: Confirm clean & split
                if path.startswith("/api/clean/"):
                    if len(parts) == 4 and parts[3].isdigit():
                        clean_version_id = int(parts[3])
                        if parts[4] == "confirm":
                            out = SERVICE.confirm_clean_version(clean_version_id)
                            return _json(self, 200, out)

                # Import & Clean: Split units
                if len(parts) == 5 and parts[4] == "split":
                    body = _read_json(self)
                    count = SERVICE.split_units(
                        project_id, body.get("document_id"), body.get("mode", "smart")
                    )
                    return _json(self, 200, {"units_created": count})

                # Import & Clean: Unit manipulation
                if len(parts) >= 6 and parts[4] == "units":
                    # POST /api/projects/{pid}/units/split  (split a unit at paragraph boundaries)
                    if len(parts) == 7 and parts[6] == "split":
                        unit_id = int(parts[5])
                        out = SERVICE.split_unit(project_id, unit_id)
                        return _json(self, 200, out)

                    # POST /api/projects/{pid}/units/merge  (merge multiple units)
                    if len(parts) == 6 and parts[5] == "merge":
                        body = _read_json(self)
                        out = SERVICE.merge_units_list(project_id, body.get("unit_ids", []))
                        return _json(self, 200, out)

                    # ========== Module B: Translation ==========
                    if len(parts) == 7:
                        unit_id = int(parts[5])
                        action = parts[6]

                        # Translation: Translate unit
                        if action == "translate":
                            out = SERVICE.translate_unit(project_id, unit_id)
                            return _json(self, 200, out)

                        # Translation: Extract terms
                        if action == "extract-terms":
                            terms = SERVICE.extract_terms_from_unit(project_id, unit_id)
                            return _json(self, 200, {"terms": terms})

                        # Translation: Confirm unit
                        if action == "confirm":
                            out = SERVICE.confirm_unit(project_id, unit_id)
                            return _json(self, 200, out)

                        # Translation: Edit unit
                        if action == "edit":
                            body = _read_json(self)
                            out = SERVICE.edit_unit(
                                project_id, unit_id,
                                body.get("source"), body.get("target")
                            )
                            return _json(self, 200, out)

                        # Unit management: Delete
                        if action == "delete":
                            out = SERVICE.delete_unit(project_id, unit_id)
                            return _json(self, 200, out)

                        # Unit management: LLM recompose with adjacent units
                        if action == "llm-recompose":
                            body = _read_json(self)
                            unit_ids = body.get("unit_ids", [unit_id])
                            out = SERVICE.llm_recompose_units(project_id, unit_ids)
                            return _json(self, 200, out)

                # Translation: Strategy configuration
                if len(parts) == 5 and parts[4] == "prompt":
                    body = _read_json(self)
                    vid = SERVICE.set_prompt(project_id, body.get("content"))
                    return _json(self, 200, {"version": vid})

                if len(parts) == 5 and parts[4] == "few-shot":
                    body = _read_json(self)
                    fid = SERVICE.add_few_shot(
                        project_id,
                        body.get("source"),
                        body.get("target"),
                        body.get("note", ""),
                    )
                    return _json(self, 200, {"few_shot_id": fid})

                if len(parts) == 5 and parts[4] == "scan-features":
                    features = SERVICE.scan_features(project_id)
                    return _json(self, 200, {"features": features})

                if len(parts) == 5 and parts[4] == "skills":
                    if len(parts) == 6 and parts[5] == "generate":
                        body = _read_json(self)
                        skills = SERVICE.generate_skills(project_id, body.get("auto", True))
                        return _json(self, 200, {"skills": skills})
                    if len(parts) == 6 and parts[5] == "update":
                        body = _read_json(self)
                        vid = SERVICE.update_skills(project_id, body.get("content"))
                        return _json(self, 200, {"version": vid})

                if len(parts) == 5 and parts[4] == "strategy":
                    if len(parts) == 6 and parts[5] == "confirm":
                        body = _read_json(self)
                        out = SERVICE.confirm_strategy(
                            project_id, body.get("prompt_version"), body.get("skills_version")
                        )
                        return _json(self, 200, out)

                # Translation: Glossary
                if len(parts) == 5 and parts[4] == "glossary":
                    body = _read_json(self)
                    tid = SERVICE.upsert_glossary_term(
                        project_id,
                        body.get("source_term"),
                        body.get("target_term"),
                        body.get("context", ""),
                    )
                    return _json(self, 200, {"term_id": tid})

                # Translation: Sync handling
                if len(parts) == 7 and parts[4] == "sync-events":
                    event_id = int(parts[5])
                    if parts[6] == "strategy":
                        body = _read_json(self)
                        out = SERVICE.set_sync_strategy(event_id, body.get("strategy"))
                        return _json(self, 200, out)
                    if parts[6] == "apply-all":
                        out = SERVICE.apply_all_sync_diffs(event_id)
                        return _json(self, 200, out)

                if len(parts) == 5 and parts[4] == "sync-diffs":
                    body = _read_json(self)
                    diff_id = body.get("diff_id")
                    out = SERVICE.apply_sync_diff(diff_id)
                    return _json(self, 200, out)

                # Translation: Config
                if len(parts) == 5 and parts[4] == "translator-config":
                    body = _read_json(self)
                    out = SERVICE.set_translator_config(
                        project_id,
                        provider=body.get("provider"),
                        model=body.get("model"),
                        api_base=body.get("api_base"),
                        api_key=body.get("api_key"),
                        temperature=body.get("temperature", 0.3),
                        enabled=body.get("enabled", False),
                    )
                    return _json(self, 200, out)

        return _json(self, 404, {"error": "Not found"})


def run(host: str = "127.0.0.1", port: int = 8008):
    server = ThreadingHTTPServer((host, port), Handler)
    print(f"Agentic Translator Server running at http://{host}:{port}")
    print(f"Modules: Import & Clean + Translation")
    print(f"Frontend: {'enabled' if FRONTEND_DIST.exists() else 'not built'}")
    server.serve_forever()


if __name__ == "__main__":
    import argparse
    parser = argparse.ArgumentParser()
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=8008)
    args = parser.parse_args()
    run(args.host, args.port)
