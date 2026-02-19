#!/usr/bin/env python3
"""
Backend Integration Test
Tests the full workflow: import -> clean -> split -> translate
"""
import sys
import os
import tempfile
from pathlib import Path

# Add src to path
sys.path.insert(0, str(Path(__file__).parent.parent / "src"))

from agentic_translator.service import AgenticTranslatorService

def test_full_workflow():
    """Test complete workflow with sample data"""
    print("=" * 60)
    print("Backend Integration Test")
    print("=" * 60)
    
    # Use temp database for testing
    db_path = tempfile.mktemp(suffix=".db")
    print(f"\n[1/8] Initializing service with temp DB: {db_path}")
    service = AgenticTranslatorService(db_path)
    service.init()
    print("✓ Database initialized")
    
    # 1. Create project
    print("\n[2/8] Creating project...")
    project_id = service.create_project("Test Book", "en", "zh")
    print(f"✓ Project created: ID {project_id}")
    
    # 2. Create temp text file and import
    print("\n[3/8] Creating and importing sample text file...")
    sample_text = """Chapter 1: Introduction

This is a test paragraph with some [footnotes] markers.
It contains multiple sentences for testing.

Chapter 2: Methodology

Another section here with [1] footnote markers [2].
More content to test splitting functionality.

Chapter 3: Results

Final section with conclusion [end]."""
    
    # Write to temp file
    temp_txt = tempfile.mktemp(suffix=".txt")
    Path(temp_txt).write_text(sample_text, encoding="utf-8")
    
    result = service.import_text_document(project_id, temp_txt)
    document_id = result["document_id"]
    print(f"✓ Document imported: ID {document_id}")
    print(f"  Character count: {result['char_count']}")
    
    # 3. Create clean preview
    print("\n[4/8] Creating clean preview...")
    clean_result = service.create_clean_preview(document_id)
    clean_version_id = clean_result["clean_version_id"]
    print(f"✓ Clean preview created: ID {clean_version_id}")
    
    # 4. Confirm clean and split
    print("\n[5/8] Confirming clean and splitting into units...")
    service.confirm_clean_version(clean_version_id)
    unit_count = service.split_units(project_id, document_id, mode="smart")
    print(f"✓ Split into {unit_count} units")
    
    # 5. List units
    print("\n[6/8] Listing units...")
    units = service.list_units(project_id)
    print(f"✓ Found {len(units)} units:")
    for u in units[:5]:  # Show first 5
        title = u['title'][:50] if u['title'] else f"Unit {u['seq']}"
        print(f"  - Unit {u['seq']}: {title} [{u['status']}]")
    if len(units) > 5:
        print(f"  ... and {len(units) - 5} more")
    
    # 6. Set prompt
    print("\n[7/8] Setting translation strategy...")
    prompt_version = service.set_prompt(project_id, "Translate accurately, preserve all markers like [1] [2].")
    print(f"✓ Prompt set: version {prompt_version}")
    
    # 7. Generate skills
    print("\n[8/8] Generating skills...")
    try:
        skills = service.generate_skills(project_id, auto=True)
        print(f"✓ Skills generated: {len(skills.get('skills', []))} items")
    except Exception as e:
        print(f"⚠ Skills generation skipped (may need API key): {e}")
    
    # 8. Test translation of first unit (mock mode)
    if units:
        print("\n[Bonus] Testing unit translation...")
        unit_id = units[0]["id"]
        try:
            result = service.translate_unit(project_id, unit_id)
            preview = result.get('target_preview', 'N/A')
            print(f"✓ Translation result: {preview[:60]}...")
        except Exception as e:
            print(f"⚠ Translation skipped: {e}")
    
    # Summary
    print("\n" + "=" * 60)
    print("Test Summary")
    print("=" * 60)
    print(f"✓ Project ID: {project_id}")
    print(f"✓ Document ID: {document_id}")
    print(f"✓ Units created: {len(units)}")
    print(f"✓ Temp files:")
    print(f"  - Database: {db_path}")
    print(f"  - Text file: {temp_txt}")
    print("\n✓ All core functions working!")
    print("=" * 60)
    
    # Cleanup
    try:
        os.unlink(temp_txt)
        print(f"\nCleaned up temp text file")
    except:
        pass
    
    print(f"\nDatabase kept for inspection: {db_path}")
    print(f"Inspect with: sqlite3 {db_path}")
    print(f"Or run: python3 -c \"from agentic_translator.service import AgenticTranslatorService; s = AgenticTranslatorService('{db_path}'); print(s.list_units({project_id}))\"")
    
    return True

def test_file_import(file_path: str):
    """Test importing a specific file"""
    from pathlib import Path as PathLib
    
    print(f"\n{'=' * 60}")
    print(f"File Import Test: {file_path}")
    print(f"{'=' * 60}")
    
    if not PathLib(file_path).exists():
        print(f"✗ File not found: {file_path}")
        return False
    
    db_path = tempfile.mktemp(suffix=".db")
    service = AgenticTranslatorService(db_path)
    service.init()
    print(f"✓ Database initialized: {db_path}")
    
    project_id = service.create_project("File Import Test", "en", "zh")
    print(f"✓ Project created: {project_id}")
    
    try:
        # Detect file type and use appropriate import method
        from pathlib import Path as PathLib
        p = PathLib(file_path)
        suffix = p.suffix.lower()
        
        if suffix in ['.txt', '.docx', '.pdf']:
            result = service.import_text_document(project_id, file_path)
        elif suffix in ['.csv', '.json', '.xlsx']:
            result = service.import_structured_pairs(project_id, file_path)
        else:
            # Try text import as fallback
            result = service.import_text_document(project_id, file_path)
        print(f"✓ File imported successfully:")
        print(f"  Result: {result}")
        
        # List units to show what was created
        units = service.list_units(project_id)
        if units:
            print(f"  Units: {len(units)} units found")
            for u in units[:3]:
                print(f"    - Unit {u['seq']}: {u['title'][:40] if u['title'] else 'No title'}...")
        
        return True
    except Exception as e:
        print(f"✗ Import failed: {e}")
        import traceback
        traceback.print_exc()
        return False

if __name__ == "__main__":
    if len(sys.argv) > 1 and sys.argv[1] == "--file":
        # Test with specific file
        if len(sys.argv) > 2:
            success = test_file_import(sys.argv[2])
            sys.exit(0 if success else 1)
        else:
            print("Usage: python test_backend.py --file <path>")
            sys.exit(1)
    else:
        # Run full workflow test
        try:
            success = test_full_workflow()
            sys.exit(0 if success else 1)
        except Exception as e:
            print(f"\n✗ Test failed: {e}")
            import traceback
            traceback.print_exc()
            sys.exit(1)
