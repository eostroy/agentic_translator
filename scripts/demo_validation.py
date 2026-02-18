#!/usr/bin/env python3
import json
import os
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "src"))

from agentic_translator import AgenticTranslatorService


def run() -> None:
    db_path = str(ROOT / "data" / "demo.db")
    svc = AgenticTranslatorService(db_path)
    svc.init()

    sample_text = """Chapter 1 Intro
This is a sample sentence with a note [1].
Another line with note [2].

Chapter 2 Body
Body text keeps one more note [3].
More lines.
"""
    sample_file = ROOT / "data" / "sample_book.txt"
    sample_file.write_text(sample_text, encoding="utf-8")

    project_id = svc.create_project("demo", "en", "zh")
    document_id = svc.import_text_document(project_id, str(sample_file))
    preview = svc.create_clean_preview(document_id)
    svc.confirm_clean_version(preview["clean_version_id"])
    created = svc.split_units(project_id, document_id, mode="smart")

    prompt_id = svc.set_prompt(project_id, "Translate accurately and keep references aligned.")
    svc.add_few_shot(project_id, "A [1]", "甲 [1]", "keep tags")
    skills_id = svc.generate_skills(project_id)
    svc.confirm_strategy(project_id, prompt_version=1, skills_version=1)

    units = svc.list_units(project_id)

    # translate and intentionally break tags on unit 1 to test guard
    first = units[0]["id"]
    svc.translate_unit(project_id, first)
    svc.edit_unit(project_id, first, new_target="Broken output without tags")
    blocked = svc.confirm_unit(project_id, first)

    # fix and confirm
    svc.edit_unit(project_id, first, new_target="Fixed translation [1] and [2]")
    ok = svc.confirm_unit(project_id, first)

    # translate/confirm next unit
    second = units[1]["id"] if len(units) > 1 else None
    second_result = None
    if second:
        svc.translate_unit(project_id, second)
        second_result = svc.confirm_unit(project_id, second)

    final_units = svc.list_units(project_id)

    result = {
        "project_id": project_id,
        "document_id": document_id,
        "units_created": created,
        "prompt_id": prompt_id,
        "skills_id": skills_id,
        "blocked_confirm": blocked,
        "fixed_confirm": ok,
        "second_confirm": second_result,
        "final_units": final_units,
    }
    print(json.dumps(result, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    run()
