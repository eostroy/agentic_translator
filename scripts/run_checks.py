#!/usr/bin/env python3
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "src"))

from agentic_translator.service import AgenticTranslatorService


def main() -> None:
    with tempfile.TemporaryDirectory() as td:
        db = str(Path(td) / "check.db")
        svc = AgenticTranslatorService(db)
        svc.init()

        check_ok = svc.tag_consistency_check("A [1] B [2]", "甲 [1] 乙 [2]")
        assert check_ok.status == "pass"

        check_bad = svc.tag_consistency_check("A [1] B [2]", "甲 [1]")
        assert check_bad.status == "fail"

        project = svc.create_project("check", "en", "zh")
        unit_id = svc.add_manual_pair(project, "src [1] [2]", "tgt [1] [2]", "U")
        svc.set_prompt(project, "keep consistency")
        svc.add_few_shot(project, "x [1]", "y [1]")
        svc.generate_skills(project)
        svc.confirm_strategy(project, 1, 1)

        svc.edit_unit(project, unit_id, new_target="broken target")
        blocked = svc.confirm_unit(project, unit_id)
        assert blocked["status"] == "blocked"

    print("ALL_CHECKS_PASSED")


if __name__ == "__main__":
    main()
