"""Renders a client's Word template with ``docxtpl``.

The client's original layout — tables, headings, spacing, logos, signature
blocks — is preserved because we render *their* file; only the ``{{ tag }}``
placeholders are substituted.
"""

from __future__ import annotations

import re
from pathlib import Path
from typing import Any

from docx import Document
from docx.shared import Inches, Pt, RGBColor
from docxtpl import DocxTemplate
from jinja2 import (  # noqa: F401  (documented default)
    ChainableUndefined,
    Environment,
    StrictUndefined,
)

from app.core.errors import ValidationError
from app.documents.table_tagger import strip_specimen_photos

PLACEHOLDER_RE = re.compile(r"\{\{\s*([a-zA-Z_][a-zA-Z0-9_]*)")


def is_ooxml(path: Path) -> bool:
    """True for a real .docx (a ZIP package), false for legacy binary .doc."""
    try:
        with path.open("rb") as handle:
            return handle.read(4) == b"PK\x03\x04"
    except OSError:
        return False


def list_placeholders(path: Path) -> list[str]:
    """Every ``{{ name }}`` the template asks for, de-duplicated and sorted."""
    if not is_ooxml(path):
        return []
    template = DocxTemplate(str(path))
    try:
        names = set(template.get_undeclared_template_variables())
    except Exception:  # noqa: BLE001 - fall back to a text scan
        names = set()
    if not names:
        document = Document(str(path))
        text_blocks = [p.text for p in document.paragraphs]
        for table in document.tables:
            for row in table.rows:
                for cell in row.cells:
                    text_blocks.append(cell.text)
        for block in text_blocks:
            names.update(PLACEHOLDER_RE.findall(block))
    return sorted(names)


def render(
    template_path: Path,
    context: dict[str, Any],
    output_path: Path,
    *,
    evidence_photos: list[dict[str, Any]] | None = None,
) -> Path:
    """Render ``template_path`` with ``context`` and write ``output_path``."""
    if not template_path.exists():
        raise ValidationError(
            "The document template file is missing from storage. "
            "Re-upload the template under Administration → Document Templates."
        )
    if not is_ooxml(template_path):
        raise ValidationError(
            "This template is a legacy binary .doc file. Re-save it as .docx and "
            "upload it again to enable Word generation."
        )

    document = DocxTemplate(str(template_path))
    environment = Environment(undefined=ChainableUndefined, autoescape=False)
    try:
        document.render(context, environment)
    except Exception as exc:  # noqa: BLE001 - surface template problems clearly
        raise ValidationError(
            "The document template could not be rendered.",
            details=str(exc),
        ) from exc

    output_path.parent.mkdir(parents=True, exist_ok=True)
    document.save(str(output_path))

    # Safety pass: strip any leftover specimen photos and append real uploaded
    # evidence images belonging to this case.
    rendered = Document(str(output_path))
    photos_removed = strip_specimen_photos(rendered)
    appended = _append_evidence_photos(rendered, evidence_photos or [])
    if photos_removed or appended:
        rendered.save(str(output_path))
    return output_path


def _append_evidence_photos(
    document: Document,
    evidence_photos: list[dict[str, Any]],
) -> int:
    valid = [
        photo
        for photo in evidence_photos
        if photo.get("path") and Path(photo["path"]).exists()
    ]
    if not valid:
        return 0

    heading = document.add_paragraph()
    heading.paragraph_format.space_before = Pt(14)
    heading.paragraph_format.space_after = Pt(6)
    run = heading.add_run("Case Photographs & Evidence")
    run.bold = True
    run.font.size = Pt(12)
    run.font.color.rgb = RGBColor(0x0F, 0x29, 0x42)

    added = 0
    for idx, photo in enumerate(valid, start=1):
        img_path = Path(photo["path"])
        try:
            pic_p = document.add_paragraph()
            pic_p.paragraph_format.space_before = Pt(6)
            pic_p.paragraph_format.space_after = Pt(2)
            pic_p.add_run().add_picture(str(img_path), width=Inches(3.4))
        except Exception:  # noqa: BLE001 - skip unsupported/corrupt image blobs
            continue

        cap_parts = [f"Photo {idx}: {photo.get('display_name') or img_path.name}"]
        if photo.get("category"):
            cap_parts.append(str(photo["category"]).replace("_", " ").title())
        if photo.get("description"):
            cap_parts.append(str(photo["description"]))
        if photo.get("geo"):
            cap_parts.append(f"GPS: {photo['geo']}")
        if photo.get("captured_at"):
            cap_parts.append(f"Captured: {photo['captured_at']}")
        cap_p = document.add_paragraph()
        cap_p.paragraph_format.space_after = Pt(8)
        cap_run = cap_p.add_run(" · ".join(cap_parts))
        cap_run.font.size = Pt(9)
        cap_run.font.color.rgb = RGBColor(0x47, 0x55, 0x69)
        added += 1

    return added
