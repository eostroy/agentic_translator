#!/usr/bin/env python3
import argparse
import json
import os
import sys

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "src"))

from agentic_translator import AgenticTranslatorService


def main() -> None:
    parser = argparse.ArgumentParser(description="Agentic Translator CLI (MVP)")
    parser.add_argument("--db", default="agentic_translator/data/app.db", help="SQLite DB path")
    sub = parser.add_subparsers(dest="cmd", required=True)

    sub.add_parser("init")

    p = sub.add_parser("create-project")
    p.add_argument("name")
    p.add_argument("source_lang")
    p.add_argument("target_lang")

    p = sub.add_parser("import-text")
    p.add_argument("project_id", type=int)
    p.add_argument("path")

    p = sub.add_parser("import-structured")
    p.add_argument("project_id", type=int)
    p.add_argument("path")

    p = sub.add_parser("clean-preview")
    p.add_argument("document_id", type=int)

    p = sub.add_parser("confirm-clean")
    p.add_argument("clean_version_id", type=int)

    p = sub.add_parser("split")
    p.add_argument("project_id", type=int)
    p.add_argument("document_id", type=int)
    p.add_argument("--mode", default="smart", choices=["smart", "manual"])

    p = sub.add_parser("set-prompt")
    p.add_argument("project_id", type=int)
    p.add_argument("content")

    p = sub.add_parser("add-fewshot")
    p.add_argument("project_id", type=int)
    p.add_argument("source")
    p.add_argument("target")
    p.add_argument("--note", default="")

    p = sub.add_parser("gen-skills")
    p.add_argument("project_id", type=int)

    p = sub.add_parser("confirm-strategy")
    p.add_argument("project_id", type=int)
    p.add_argument("prompt_version", type=int)
    p.add_argument("skills_version", type=int)

    p = sub.add_parser("list-units")
    p.add_argument("project_id", type=int)

    p = sub.add_parser("translate-unit")
    p.add_argument("project_id", type=int)
    p.add_argument("unit_id", type=int)

    p = sub.add_parser("confirm-unit")
    p.add_argument("project_id", type=int)
    p.add_argument("unit_id", type=int)

    p = sub.add_parser("edit-unit")
    p.add_argument("project_id", type=int)
    p.add_argument("unit_id", type=int)
    p.add_argument("--source")
    p.add_argument("--target")

    args = parser.parse_args()
    svc = AgenticTranslatorService(args.db)

    if args.cmd == "init":
        svc.init()
        print("db initialized")
    elif args.cmd == "create-project":
        project_id = svc.create_project(args.name, args.source_lang, args.target_lang)
        print(json.dumps({"project_id": project_id}, ensure_ascii=False))
    elif args.cmd == "import-text":
        result = svc.import_text_document(args.project_id, args.path)
        print(json.dumps(result, ensure_ascii=False))
    elif args.cmd == "import-structured":
        unit_ids = svc.import_structured_pairs(args.project_id, args.path)
        print(json.dumps({"unit_ids": unit_ids}, ensure_ascii=False))
    elif args.cmd == "clean-preview":
        out = svc.create_clean_preview(args.document_id)
        print(json.dumps(out, ensure_ascii=False, indent=2))
    elif args.cmd == "confirm-clean":
        svc.confirm_clean_version(args.clean_version_id)
        print("confirmed")
    elif args.cmd == "split":
        c = svc.split_units(args.project_id, args.document_id, args.mode)
        print(json.dumps({"created_units": c}, ensure_ascii=False))
    elif args.cmd == "set-prompt":
        pid = svc.set_prompt(args.project_id, args.content)
        print(json.dumps({"prompt_id": pid}, ensure_ascii=False))
    elif args.cmd == "add-fewshot":
        fid = svc.add_few_shot(args.project_id, args.source, args.target, args.note)
        print(json.dumps({"fewshot_id": fid}, ensure_ascii=False))
    elif args.cmd == "gen-skills":
        sid = svc.generate_skills(args.project_id)
        print(json.dumps({"skills_id": sid}, ensure_ascii=False))
    elif args.cmd == "confirm-strategy":
        svc.confirm_strategy(args.project_id, args.prompt_version, args.skills_version)
        print("confirmed")
    elif args.cmd == "list-units":
        print(json.dumps(svc.list_units(args.project_id), ensure_ascii=False, indent=2))
    elif args.cmd == "translate-unit":
        print(json.dumps(svc.translate_unit(args.project_id, args.unit_id), ensure_ascii=False, indent=2))
    elif args.cmd == "confirm-unit":
        print(json.dumps(svc.confirm_unit(args.project_id, args.unit_id), ensure_ascii=False, indent=2))
    elif args.cmd == "edit-unit":
        sync_event_id = svc.edit_unit(args.project_id, args.unit_id, args.source, args.target)
        print(json.dumps({"sync_event_id": sync_event_id}, ensure_ascii=False))


if __name__ == "__main__":
    main()
