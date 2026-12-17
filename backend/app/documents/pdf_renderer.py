"""PDF output.

Two paths:

1. ``convert_docx`` — when a DOCX has already been generated from the client's
   own template and LibreOffice/Word is available on the host, convert that file
   so the client's exact layout survives into PDF.
2. ``render_report`` — a self-contained ReportLab renderer used when no
   converter is installed, or when the template is the legacy binary ``.doc``.
   It produces a branded VIPL investigation dossier with the company letterhead,
   executive summary cards, form sections, and geotagged evidence photographs.
"""

from __future__ import annotations

import shutil
import subprocess
from collections.abc import Iterable
from pathlib import Path
from typing import Any
from xml.sax.saxutils import escape

from PIL import Image as PilImage
from reportlab.lib import colors
from reportlab.lib.enums import TA_CENTER, TA_LEFT, TA_RIGHT
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle, getSampleStyleSheet
from reportlab.lib.units import mm
from reportlab.platypus import (
    Image as RlImage,
)
from reportlab.platypus import (
    KeepTogether,
    PageBreak,
    Paragraph,
    SimpleDocTemplate,
    Spacer,
    Table,
    TableStyle,
)

NAVY = colors.HexColor("#1e2b45")
NAVY_DEEP = colors.HexColor("#172033")
INDIGO = colors.HexColor("#3d52a8")
GOLD = colors.HexColor("#f2b84b")
INK = colors.HexColor("#0f172a")
MUTED = colors.HexColor("#64748b")
RULE = colors.HexColor("#cbd5e1")
LINE_SOFT = colors.HexColor("#e2e8f0")
HEADER_BG = colors.HexColor("#eef2fc")
ZEBRA_BG = colors.HexColor("#f8fafc")

DEFAULT_LOGO = Path(__file__).resolve().parent / "assets" / "vipl_logo.png"


def _esc(value: Any) -> str:
    """Escape XML special characters for safe ReportLab Paragraph markup."""
    if value is None:
        return ""
    return escape(str(value)).replace("\n", "<br/>")


def _styles() -> dict[str, ParagraphStyle]:
    base = getSampleStyleSheet()
    return {
        "brand_sub": ParagraphStyle(
            "BrandSub",
            parent=base["Normal"],
            fontSize=7.5,
            leading=10,
            textColor=MUTED,
            alignment=TA_LEFT,
        ),
        "title": ParagraphStyle(
            "DocTitle",
            parent=base["Title"],
            fontName="Helvetica-Bold",
            fontSize=14,
            leading=18,
            textColor=NAVY_DEEP,
            alignment=TA_RIGHT,
            spaceAfter=2,
        ),
        "subtitle": ParagraphStyle(
            "DocSubtitle",
            parent=base["Normal"],
            fontSize=8.5,
            leading=12,
            textColor=MUTED,
            alignment=TA_RIGHT,
            spaceAfter=0,
        ),
        "badge_label": ParagraphStyle(
            "BadgeLabel",
            parent=base["Normal"],
            fontName="Helvetica-Bold",
            fontSize=7,
            leading=9,
            textColor=MUTED,
            alignment=TA_LEFT,
        ),
        "badge_val": ParagraphStyle(
            "BadgeVal",
            parent=base["Normal"],
            fontName="Helvetica-Bold",
            fontSize=9.5,
            leading=12,
            textColor=NAVY_DEEP,
            alignment=TA_LEFT,
        ),
        "section": ParagraphStyle(
            "SectionHeading",
            parent=base["Heading2"],
            fontName="Helvetica-Bold",
            fontSize=9.5,
            leading=13,
            textColor=NAVY_DEEP,
            spaceBefore=0,
            spaceAfter=0,
        ),
        "label": ParagraphStyle(
            "Label",
            parent=base["Normal"],
            fontName="Helvetica-Bold",
            fontSize=8.3,
            leading=11,
            textColor=NAVY,
        ),
        "value": ParagraphStyle(
            "Value",
            parent=base["Normal"],
            fontSize=8.7,
            leading=12,
            textColor=INK,
        ),
        "grid_head": ParagraphStyle(
            "GridHead",
            parent=base["Normal"],
            fontName="Helvetica-Bold",
            fontSize=8.3,
            leading=11,
            textColor=colors.white,
        ),
        "body": ParagraphStyle(
            "Body",
            parent=base["Normal"],
            fontSize=9,
            leading=13,
            textColor=INK,
        ),
        "photo_cap": ParagraphStyle(
            "PhotoCap",
            parent=base["Normal"],
            fontName="Helvetica-Bold",
            fontSize=8,
            leading=10.5,
            textColor=NAVY_DEEP,
            alignment=TA_CENTER,
        ),
        "photo_meta": ParagraphStyle(
            "PhotoMeta",
            parent=base["Normal"],
            fontSize=7,
            leading=9.5,
            textColor=MUTED,
            alignment=TA_CENTER,
        ),
        "footer": ParagraphStyle(
            "Footer",
            parent=base["Normal"],
            fontSize=7.5,
            leading=10,
            textColor=MUTED,
            alignment=TA_CENTER,
        ),
    }


def _scaled_image(path: Path, max_w_mm: float, max_h_mm: float) -> RlImage | None:
    """Load an image preserving exact aspect ratio within a bounding box."""
    if not path.exists():
        return None
    try:
        with PilImage.open(path) as img:
            px_w, px_h = img.size
        if px_w <= 0 or px_h <= 0:
            return None
        scale = min((max_w_mm * mm) / px_w, (max_h_mm * mm) / px_h)
        return RlImage(str(path), width=px_w * scale, height=px_h * scale)
    except Exception:
        return None


def _build_letterhead(
    title: str,
    subtitle: str,
    logo_path: Path | None,
    styles: dict[str, ParagraphStyle],
) -> list[Any]:
    logo_img = _scaled_image(logo_path, 42, 19) if logo_path else None
    left_cell: Any
    if logo_img is not None:
        left_cell = [
            logo_img,
            Spacer(1, 2),
            Paragraph("VIRTUAL007 INVESTIGATION PVT. LTD.", styles["brand_sub"]),
        ]
    else:
        left_cell = Paragraph("<b>VIRTUAL007 INVESTIGATION PVT. LTD.</b>", styles["section"])

    right_cell = [
        Paragraph(_esc(title), styles["title"]),
        Paragraph(_esc(subtitle), styles["subtitle"]),
    ]

    header_tbl = Table(
        [[left_cell, right_cell]],
        colWidths=[68 * mm, 106 * mm],
        hAlign="LEFT",
    )
    header_tbl.setStyle(
        TableStyle(
            [
                ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
                ("LEFTPADDING", (0, 0), (-1, -1), 0),
                ("RIGHTPADDING", (0, 0), (-1, -1), 0),
                ("TOPPADDING", (0, 0), (-1, -1), 0),
                ("BOTTOMPADDING", (0, 0), (-1, -1), 6),
                ("LINEBELOW", (0, 0), (-1, -1), 2.0, INDIGO),
            ]
        )
    )

    # Secondary slim golden accent rule directly under the indigo bar.
    gold_bar = Table([[""]], colWidths=[174 * mm], rowHeights=[1.6])
    gold_bar.setStyle(
        TableStyle(
            [
                ("BACKGROUND", (0, 0), (-1, -1), GOLD),
                ("LEFTPADDING", (0, 0), (-1, -1), 0),
                ("RIGHTPADDING", (0, 0), (-1, -1), 0),
                ("TOPPADDING", (0, 0), (-1, -1), 0),
                ("BOTTOMPADDING", (0, 0), (-1, -1), 0),
            ]
        )
    )
    return [header_tbl, gold_bar, Spacer(1, 8)]


def _build_summary_strip(
    badges: list[tuple[str, str]],
    styles: dict[str, ParagraphStyle],
) -> Table | None:
    items = badges[:4]
    if not items:
        return None
    col_w = 174 * mm / len(items)
    cells = [
        [
            Paragraph(_esc(label.upper()), styles["badge_label"]),
            Paragraph(_esc(value or "-"), styles["badge_val"]),
        ]
        for label, value in items
    ]
    tbl = Table([cells], colWidths=[col_w] * len(items), hAlign="LEFT")
    tbl.setStyle(
        TableStyle(
            [
                ("BACKGROUND", (0, 0), (-1, -1), HEADER_BG),
                ("BOX", (0, 0), (-1, -1), 0.6, RULE),
                ("INNERGRID", (0, 0), (-1, -1), 0.5, RULE),
                ("LINEABOVE", (0, 0), (-1, 0), 2.0, INDIGO),
                ("TOPPADDING", (0, 0), (-1, -1), 5),
                ("BOTTOMPADDING", (0, 0), (-1, -1), 5),
                ("LEFTPADDING", (0, 0), (-1, -1), 7),
                ("RIGHTPADDING", (0, 0), (-1, -1), 7),
                ("VALIGN", (0, 0), (-1, -1), "TOP"),
            ]
        )
    )
    return tbl


def _section_banner(heading: str, styles: dict[str, ParagraphStyle]) -> Table:
    tbl = Table([[Paragraph(_esc(heading), styles["section"])]], colWidths=[174 * mm], hAlign="LEFT")
    tbl.setStyle(
        TableStyle(
            [
                ("BACKGROUND", (0, 0), (-1, -1), HEADER_BG),
                ("LINEBEFORE", (0, 0), (0, -1), 3.0, INDIGO),
                ("TOPPADDING", (0, 0), (-1, -1), 4),
                ("BOTTOMPADDING", (0, 0), (-1, -1), 4),
                ("LEFTPADDING", (0, 0), (-1, -1), 7),
                ("RIGHTPADDING", (0, 0), (-1, -1), 6),
            ]
        )
    )
    return tbl


def _kv_table(rows: Iterable[tuple[str, Any]], styles: dict[str, ParagraphStyle]) -> Table | None:
    data = [
        [
            Paragraph(_esc(label), styles["label"]),
            Paragraph("-" if value in (None, "") else _esc(value), styles["value"]),
        ]
        for label, value in rows
    ]
    if not data:
        return None
    table = Table(data, colWidths=[58 * mm, 116 * mm], hAlign="LEFT")
    style_cmds: list[tuple[Any, ...]] = [
        ("VALIGN", (0, 0), (-1, -1), "TOP"),
        ("TOPPADDING", (0, 0), (-1, -1), 4),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 4),
        ("LEFTPADDING", (0, 0), (-1, -1), 6),
        ("RIGHTPADDING", (0, 0), (-1, -1), 6),
        ("BOX", (0, 0), (-1, -1), 0.4, RULE),
        ("LINEBELOW", (0, 0), (-1, -2), 0.25, LINE_SOFT),
    ]
    for idx in range(len(data)):
        if idx % 2 == 1:
            style_cmds.append(("BACKGROUND", (0, idx), (-1, idx), ZEBRA_BG))
    table.setStyle(TableStyle(style_cmds))
    return table


def _grid_table(
    headers: list[str],
    rows: list[list[Any]],
    styles: dict[str, ParagraphStyle],
) -> Table | None:
    if not rows:
        return None
    data = [[Paragraph(_esc(h), styles["grid_head"]) for h in headers]]
    for row in rows:
        data.append(
            [Paragraph("-" if c in (None, "") else _esc(c), styles["value"]) for c in row]
        )
    width = 174 * mm / max(1, len(headers))
    table = Table(data, colWidths=[width] * len(headers), hAlign="LEFT", repeatRows=1)
    style_cmds: list[tuple[Any, ...]] = [
        ("BACKGROUND", (0, 0), (-1, 0), NAVY),
        ("GRID", (0, 0), (-1, -1), 0.35, RULE),
        ("VALIGN", (0, 0), (-1, -1), "TOP"),
        ("TOPPADDING", (0, 0), (-1, -1), 4),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 4),
        ("LEFTPADDING", (0, 0), (-1, -1), 6),
        ("RIGHTPADDING", (0, 0), (-1, -1), 6),
    ]
    for idx in range(1, len(data)):
        if idx % 2 == 0:
            style_cmds.append(("BACKGROUND", (0, idx), (-1, idx), ZEBRA_BG))
    table.setStyle(TableStyle(style_cmds))
    return table


def _photo_cards(
    photos: list[dict[str, Any]],
    styles: dict[str, ParagraphStyle],
) -> list[Any]:
    """Build 2-column framed photo cards for evidence annex."""
    cards: list[Table] = []
    for index, item in enumerate(photos, start=1):
        img_path = Path(str(item["path"])) if item.get("path") else None
        img = _scaled_image(img_path, 78, 52) if img_path else None
        raw_cat = str(item.get("category") or "PHOTO").replace("_", " ").title()
        title_line = item.get("description") or item.get("display_name") or raw_cat
        meta_parts = [raw_cat]
        if item.get("captured_at"):
            meta_parts.append(str(item["captured_at"]))
        if item.get("geo"):
            meta_parts.append(f"GPS {item['geo']}")
        meta_line = " · ".join(meta_parts)

        inner_rows = [
            [img if img is not None else Paragraph("Image unavailable", styles["photo_meta"])],
            [Paragraph(f"Photo {index}: {_esc(title_line)}", styles["photo_cap"])],
            [Paragraph(_esc(meta_line), styles["photo_meta"])],
        ]
        card = Table(inner_rows, colWidths=[84 * mm])
        card.setStyle(
            TableStyle(
                [
                    ("ALIGN", (0, 0), (-1, -1), "CENTER"),
                    ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
                    ("BACKGROUND", (0, 0), (-1, -1), ZEBRA_BG),
                    ("BOX", (0, 0), (-1, -1), 0.5, RULE),
                    ("TOPPADDING", (0, 0), (-1, 0), 6),
                    ("BOTTOMPADDING", (0, 0), (-1, 0), 4),
                    ("TOPPADDING", (0, 1), (-1, -1), 2),
                    ("BOTTOMPADDING", (0, -1), (-1, -1), 5),
                    ("LEFTPADDING", (0, 0), (-1, -1), 4),
                    ("RIGHTPADDING", (0, 0), (-1, -1), 4),
                ]
            )
        )
        cards.append(card)

    flowables: list[Any] = []
    for i in range(0, len(cards), 2):
        left = cards[i]
        right: Any = cards[i + 1] if i + 1 < len(cards) else ""
        row_tbl = Table([[left, "", right]], colWidths=[84 * mm, 6 * mm, 84 * mm], hAlign="LEFT")
        row_tbl.setStyle(
            TableStyle(
                [
                    ("VALIGN", (0, 0), (-1, -1), "TOP"),
                    ("LEFTPADDING", (0, 0), (-1, -1), 0),
                    ("RIGHTPADDING", (0, 0), (-1, -1), 0),
                    ("TOPPADDING", (0, 0), (-1, -1), 0),
                    ("BOTTOMPADDING", (0, 0), (-1, -1), 6),
                ]
            )
        )
        flowables.append(KeepTogether(row_tbl))
    return flowables


def render_report(
    output_path: Path,
    *,
    title: str,
    subtitle: str,
    header_rows: list[tuple[str, Any]],
    sections: list[dict[str, Any]],
    footer_note: str | None = None,
    logo_path: Path | None = None,
    summary_badges: list[tuple[str, str]] | None = None,
    photos: list[dict[str, Any]] | None = None,
) -> Path:
    """Render a clean branded printable report.

    ``sections`` entries take one of three shapes::

        {"title": "...", "rows": [(label, value), ...]}
        {"title": "...", "text": "long narrative"}
        {"title": "...", "headers": [...], "table": [[...], ...]}
    """
    output_path.parent.mkdir(parents=True, exist_ok=True)
    styles = _styles()
    resolved_logo = logo_path if logo_path is not None else (DEFAULT_LOGO if DEFAULT_LOGO.exists() else None)

    story: list[Any] = _build_letterhead(title, subtitle, resolved_logo, styles)

    if summary_badges:
        strip = _build_summary_strip(summary_badges, styles)
        if strip is not None:
            story.append(strip)
            story.append(Spacer(1, 8))

    header = _kv_table(header_rows, styles)
    if header is not None:
        story.append(_section_banner("Case & Policy Profile", styles))
        story.append(Spacer(1, 3))
        story.append(header)
        story.append(Spacer(1, 8))

    for section in sections:
        heading = str(section.get("title") or "").strip()
        block: list[Any] = []
        if heading:
            block.append(_section_banner(heading, styles))
            block.append(Spacer(1, 3))
        if section.get("rows"):
            table = _kv_table(section["rows"], styles)
            if table is not None:
                block.append(table)
        if section.get("headers") and section.get("table"):
            table = _grid_table(section["headers"], section["table"], styles)
            if table is not None:
                block.append(table)
        if section.get("text"):
            for paragraph in str(section["text"]).split("\n"):
                if paragraph.strip():
                    block.append(Paragraph(_esc(paragraph.strip()), styles["body"]))
                    block.append(Spacer(1, 3))
        if section.get("page_break_before"):
            story.append(PageBreak())
        if len(block) <= 4:
            story.append(KeepTogether(block))
        else:
            story.extend(block)
        story.append(Spacer(1, 8))

    if photos:
        story.append(_section_banner("Photographic Evidence & Geotagged Annex", styles))
        story.append(Spacer(1, 4))
        story.extend(_photo_cards(photos, styles))

    if footer_note:
        story.append(Spacer(1, 6))
        story.append(Paragraph(_esc(footer_note), styles["footer"]))

    document = SimpleDocTemplate(
        str(output_path),
        pagesize=A4,
        leftMargin=18 * mm,
        rightMargin=18 * mm,
        topMargin=16 * mm,
        bottomMargin=16 * mm,
        title=title,
    )
    document.build(story, onFirstPage=_page_furniture, onLaterPages=_page_furniture)
    return output_path


def _page_furniture(canvas, document) -> None:  # pragma: no cover - drawing only
    canvas.saveState()
    if canvas.getPageNumber() > 1:
        canvas.setStrokeColor(INDIGO)
        canvas.setLineWidth(1.0)
        canvas.line(18 * mm, A4[1] - 11 * mm, A4[0] - 18 * mm, A4[1] - 11 * mm)
    canvas.setStrokeColor(RULE)
    canvas.setLineWidth(0.5)
    canvas.line(18 * mm, 12 * mm, A4[0] - 18 * mm, 12 * mm)
    canvas.setFont("Helvetica", 7.5)
    canvas.setFillColor(MUTED)
    canvas.drawRightString(A4[0] - 18 * mm, 7.5 * mm, f"Page {canvas.getPageNumber()}")
    canvas.drawString(
        18 * mm,
        7.5 * mm,
        "VIPL · VIRTUAL007 Investigation Pvt. Ltd. · Confidential Report",
    )
    canvas.restoreState()


# --------------------------------------------------------------------------- #
# Optional DOCX -> PDF conversion
# --------------------------------------------------------------------------- #
def find_converter() -> str | None:
    """Locate LibreOffice, if the host has it."""
    for name in ("soffice", "libreoffice", "soffice.exe"):
        path = shutil.which(name)
        if path:
            return path
    for candidate in (
        r"C:\Program Files\LibreOffice\program\soffice.exe",
        r"C:\Program Files (x86)\LibreOffice\program\soffice.exe",
        "/usr/bin/soffice",
        "/usr/bin/libreoffice",
        "/Applications/LibreOffice.app/Contents/MacOS/soffice",
    ):
        if Path(candidate).exists():
            return candidate
    return None


def convert_docx(docx_path: Path, output_dir: Path) -> Path | None:
    """Convert a DOCX to PDF, preserving the client's layout. ``None`` if absent."""
    converter = find_converter()
    if converter is None:
        return None
    output_dir.mkdir(parents=True, exist_ok=True)
    try:
        subprocess.run(
            [
                converter,
                "--headless",
                "--norestore",
                "--convert-to",
                "pdf",
                "--outdir",
                str(output_dir),
                str(docx_path),
            ],
            check=True,
            capture_output=True,
            timeout=180,
        )
    except (subprocess.SubprocessError, OSError):
        return None
    candidate = output_dir / f"{docx_path.stem}.pdf"
    return candidate if candidate.exists() else None
