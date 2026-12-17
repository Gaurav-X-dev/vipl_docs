"""Turn a filled specimen form into a template that carries *only our data*.

The insurer documents are completed real reports. The original tagger replaced
the values it could name — the life assured, the dates, the policy numbers —
and left everything else alone. That was the wrong default: the answers sitting
in the table body ("Not shared", "NA", "YES", "Negative", "Nearby People") are
the *specimen's* answers, and they survived into every report we generated. An
investigator who filled two fields still downloaded a document full of somebody
else's findings.

This module fixes that by reading the layout instead of the text. Every client
form is a table of label/answer rows:

    | 3 | DOB / Age | Not shared | Not shared | NA | NA |
      ^serial ^label  ^-------- answer cells ---------^

So: find the label, match it to a field on the case's form template, and write
``{{ field_key }}`` into the answer cells. And — this is the part that matters —
**blank every answer cell we could not match**. An unmapped cell is left empty,
never with the specimen's answer in it. A gap in a report is a visible gap; a
stranger's data wearing our letterhead is a liability.

Headings, instructions, column titles and the surrounding layout are untouched,
so the client still receives their own document.
"""

from __future__ import annotations

import re
from dataclasses import dataclass
from dataclasses import field as dataclass_field
from typing import Any

from docx.shared import Inches
from docx.table import Table, _Cell
from docx.text.paragraph import Paragraph

#: Specimen field photos (customer/house/KYC/selfie) are typically >= 2 inches;
#: small header/declaration stamps stay below ~1.8 inches and live in headers.
MIN_SPECIMEN_PHOTO_EMU = int(Inches(1.85))

#: A cell holding one of these is an answer the specimen gave, never a
#: question. When one turns up where a label should be — a stray continuation
#: row — it is cleared rather than treated as the row's question.
SPECIMEN_ANSWERS = frozenset(
    {
        "na",
        "n a",
        "yes",
        "no",
        "positive",
        "negative",
        "suspicious",
        "not shared",
        "not disclosed",
        "not applicable",
        "nil",
        "none",
        "attached",
        "not traceable",
    }
)


def is_specimen_answer(text: str) -> bool:
    return normalise(text) in SPECIMEN_ANSWERS

#: A serial-number cell: "1", "12.", "(3)".
SERIAL = re.compile(r"^[\(\[]?\d{1,3}[\)\].]?$")

#: Column headers that label the answer columns rather than a question.
COLUMN_TITLES = frozenset(
    {
        "s no",
        "sr",
        "sr no",
        "sl no",
        "detail",
        "details",
        "details as per",
        "description",
        "category",
        "particular",
        "particulars",
        "document details",
        "collected from",
        "mention reason of non collection",
        "as per proposal",
        "if different from proposal",
        "in proposal form",
        "during profile check",
        "discrepancy noted yes no",
        "evidence received yes no",
        "specify evidence",
        "evidence collected by investigator",
        "name of documents information eg voter id card itr etc",
        "snapshot taken and attached with report",
        "findings",
        "as per investigation",
        "mismatch noted yes no or suspected",
        "information source",
        "evidence procured yes no",
        "as per nominee family members",
        "as per vicinity",
        "any mismatch with claim form found during investigation",
        "evidence verbal or document",
        "any adversity observed",
        "parameter",
        "reassigned",
        "re actionable reason",
        "re actionable response",
        "output",
        "remarks",
        "remark",
        "matching with proposal form",
        "declared status in proposal form",
        "observation",
        "observations",
        "status",
        "response",
        "answer",
        "value",
        "existing address details",
        "new address if any",
    }
)

#: Headers of repeating specimen tables whose subsequent data rows must be
#: cleared cleanly without treating every person/hospital name as an unmapped question.
REPEATING_LIST_COL_HINTS = frozenset(
    {
        "name of family member",
        "name of the person",
        "name of the person met",
        "family member name",
        "family member",
        "name of company along health insurance cover details",
        "company name",
        "name of the medical chemist shop visited",
        "reason for filing medical dc law enforcement office others",
    }
)


@dataclass(slots=True)
class TableTagReport:
    """Coverage of one document, so a weak mapping is visible rather than silent."""

    file: str
    mapped: list[tuple[str, str]] = dataclass_field(default_factory=list)
    blanked: list[str] = dataclass_field(default_factory=list)
    skipped_headers: int = 0
    photos_removed: int = 0

    @property
    def coverage(self) -> float:
        total = len(self.mapped) + len(self.blanked)
        return (len(self.mapped) / total * 100) if total else 100.0

    def as_lines(self, verbose: bool = False) -> list[str]:
        extra = f", {self.photos_removed} specimen photo(s) removed" if self.photos_removed else ""
        lines = [
            f"{self.file}: {len(self.mapped)} row(s) mapped, "
            f"{len(self.blanked)} cleared ({self.coverage:.0f}% coverage){extra}"
        ]
        if verbose:
            for label, key in self.mapped[:200]:
                lines.append(f"    {label[:52]:54} -> {{{{ {key} }}}}")
            for label in self.blanked[:200]:
                lines.append(f"    {label[:52]:54} -> (cleared)")
        return lines


# --------------------------------------------------------------------------- #
# Label matching
# --------------------------------------------------------------------------- #
def normalise(text: str) -> str:
    """Loose key for comparing a document label with a form field label."""
    text = re.sub(r"\s+", " ", (text or "").replace("\xa0", " ")).strip().lower()
    text = text.replace("’", "").replace("'", "")
    text = re.sub(r"^[\(\[]?\d{1,3}[\)\].]?\s*", "", text)  # leading serial
    text = re.sub(r"[^a-z0-9 ]+", " ", text)
    text = re.sub(r"\s+", " ", text).strip()
    # Fix common client typos seen verbatim in supplied .docx templates.
    text = re.sub(r"\bfiled investigator\b", "field investigator", text)
    text = re.sub(r"\binvetigation\b", "investigation", text)
    text = re.sub(r"\bpar day\b", "per day", text)
    text = re.sub(r"\bprem paying\b", "premium paying", text)
    return text


def build_index(fields: list) -> dict[str, str]:
    """``normalised label -> field_key`` for one form template.

    Row-group fields (``dob_value`` / ``dob_match`` / ``dob_output``) share a
    label prefix; the suffix variants are indexed separately so a three-column
    row can fill all three.
    """
    index: dict[str, str] = {}
    for entry in fields:
        key = entry.field_key
        label = normalise(entry.label)
        if label and label not in index:
            index[label] = key
        # "DOB / Age — matching with proposal form" also answers to "dob / age".
        base = re.split(r"\s+(?:—|-)\s+", entry.label, maxsplit=1)[0]
        base_norm = normalise(base)
        if base_norm and base_norm not in index:
            index[base_norm] = key
    return index


def find_field(label: str, index: dict[str, str]) -> str | None:
    """Exact match first, then a contained match for reworded questions."""
    key = normalise(label)
    if not key:
        return None
    if key in index:
        return index[key]
    # The document often carries a longer question than the form's label.
    candidates = [
        (len(indexed), field_key)
        for indexed, field_key in index.items()
        if len(indexed) >= 8 and (indexed in key or key in indexed)
    ]
    if candidates:
        return max(candidates)[1]
    return None


def row_group(field_key: str, index: dict[str, str]) -> list[str]:
    """The multi-column sibling keys a row may need (e.g. ``_value/_match/_output``)."""
    keys = set(index.values())
    suffix_groups: tuple[tuple[str, ...], ...] = (
        ("_value", "_match", "_output"),
        ("_proposal", "_profile", "_discrepancy", "_evidence_received", "_evidence"),
        ("_proposal", "_details"),
        ("_details", "_from", "_reason"),
        ("_nominee", "_vicinity", "_mismatch", "_evidence"),
        ("_mismatch", "_source", "_evidence"),
        ("_reason", "_response"),
    )
    for group in suffix_groups:
        for suffix in group:
            if field_key.endswith(suffix):
                stem = field_key[: -len(suffix)]
                found = [f"{stem}{s}" for s in group if f"{stem}{s}" in keys]
                if len(found) >= 2:
                    return found

    # Also support bare primary keys paired with _details / _reading / _from / _reason / _source / _evidence / _remarks / _output.
    for extra_group in (
        (field_key, f"{field_key}_details"),
        (field_key, f"{field_key}_reading"),
        (field_key, f"{field_key}_source", f"{field_key}_evidence"),
        (field_key, f"{field_key}_from", f"{field_key}_reason"),
        (field_key, f"{field_key}_remarks"),
        (field_key, f"{field_key}_output"),
        (field_key, f"{field_key}_evidence"),
    ):
        found = [candidate for candidate in extra_group if candidate in keys]
        if len(found) >= 2:
            return found

    return [field_key]


# --------------------------------------------------------------------------- #
# Cell handling
# --------------------------------------------------------------------------- #
def distinct_cells(row) -> list[_Cell]:
    """Row cells with merged duplicates collapsed to one entry."""
    seen: set[Any] = set()
    cells: list[_Cell] = []
    for cell in row.cells:
        if cell._tc in seen:
            continue
        seen.add(cell._tc)
        cells.append(cell)
    return cells


def set_cell(cell: _Cell, text: str) -> None:
    """Replace a cell's contents, keeping its first run's formatting."""
    paragraphs = cell.paragraphs or []
    if not paragraphs:
        cell.text = text
        return
    first: Paragraph = paragraphs[0]
    if first.runs:
        first.runs[0].text = text
        for run in first.runs[1:]:
            run.text = ""
    else:
        first.text = text
    for extra in paragraphs[1:]:
        for run in extra.runs:
            run.text = ""


def cell_text(cell: _Cell) -> str:
    return re.sub(r"\s+", " ", cell.text.replace(" ", " ")).strip()


#: Below this length, repeated identical text across a row is an answer the
#: specimen gave ("Not shared", "NA"), not a section banner.
BANNER_MIN_LENGTH = 20


def is_section_header(cells: list[_Cell]) -> bool:
    """A banner row spanning the table.

    A real banner is a merged cell, which :func:`distinct_cells` has already
    collapsed to one entry. Several separate cells carrying the same short
    string are not a heading — they are the specimen answering the same way
    six times, and treating that as a banner is how "Not shared" survived a
    whole row.
    """
    if len(cells) <= 1:
        return True
    texts = {cell_text(cell) for cell in cells}
    if len(texts) > 1:
        return False
    only = next(iter(texts), "")
    return len(only) >= BANNER_MIN_LENGTH


def looks_like_column_titles(cells: list[_Cell]) -> bool:
    texts = [normalise(cell_text(cell)) for cell in cells]
    titled = [t for t in texts if t in COLUMN_TITLES]
    return (
        len(titled) >= max(2, len(texts) // 2)
        or any(t in REPEATING_LIST_COL_HINTS for t in texts)
        or (len(texts) >= 2 and texts[0] in {"s no", "sr", "sr no", "sl no", "category", "description", "particulars", "parameter"} and any(t in COLUMN_TITLES for t in texts[1:]))
    )


def _is_repeating_list_header(cells: list[_Cell]) -> bool:
    texts = [normalise(cell_text(cell)) for cell in cells]
    if any(t in REPEATING_LIST_COL_HINTS for t in texts):
        return True
    if len(texts) >= 5 and texts[0] in {"s no", "sr", "sr no", "sl no"}:
        joined = " ".join(texts[1:])
        if "name" in joined and ("relation" in joined or "contact" in joined or "age" in joined or "address" in joined):
            return True
    return False


# --------------------------------------------------------------------------- #
# The pass
# --------------------------------------------------------------------------- #
def _nested(cells: list[_Cell]) -> list[Table]:
    tables: list[Table] = []
    for cell in cells:
        tables.extend(cell.tables)
    return tables


def _tag_vertical(
    table: Table, index: dict[str, str], report: TableTagReport
) -> set[int]:
    """Handle the header-above-values layout, returning the rows it consumed.

    Some forms run their questions across the top and the answers underneath:

        | Agency Name | Investigator | Contact | Assignment date |
        | Virtual …   | Satyapal     | 9161…   | 22.07.2026      |

    Read row-wise, "Virtual …" would be taken for a question. So when a row's
    cells nearly all match field labels and the row below matches none, that
    pair is mapped column by column.

    Only the pairs that actually look like this are claimed — the rest of the
    table still goes through the ordinary label/answer pass, because most
    forms mix both shapes in one table.
    """
    consumed: set[int] = set()
    if len(table.rows) < 2:
        return consumed

    rows = list(table.rows)
    position = 0
    while position < len(rows) - 1:
        header = distinct_cells(rows[position])
        values = distinct_cells(rows[position + 1])
        # Three or more questions side by side is what makes this shape
        # recognisable; two could just as easily be a label and its answer.
        if len(header) < 3 or len(header) != len(values):
            position += 1
            continue

        matches = [find_field(cell_text(cell), index) for cell in header]
        named = [m for m in matches if m]
        below = [m for m in (find_field(cell_text(c), index) for c in values) if m]
        if len(named) < len(header) - 1 or below:
            # Either the top row is not all questions, or the bottom row reads
            # as questions too — in which case this is an ordinary table.
            position += 1
            continue

        for key, answer, label in zip(matches, values, header, strict=False):
            if key:
                set_cell(answer, f"{{{{ {key} }}}}")
                report.mapped.append((cell_text(label), key))
            elif cell_text(answer):
                set_cell(answer, "")
                report.blanked.append(cell_text(label))
        consumed.update({position, position + 1})
        position += 2
    return consumed


def tag_tables(
    tables: list[Table], index: dict[str, str], report: TableTagReport
) -> None:
    for table in tables:
        consumed = _tag_vertical(table, index, report)
        in_repeating_list = False
        rows = list(table.rows)

        for number, row in enumerate(rows):
            cells = distinct_cells(row)

            # Always descend: several client forms wrap their whole body in a
            # single outer cell, and the real questions live one level down.
            inner = _nested(cells)
            if inner:
                tag_tables(inner, index, report)

            if number in consumed:
                continue

            # 1-cell header followed by 1-cell narrative body (SUD Life, etc.).
            if len(cells) == 1:
                in_repeating_list = False
                raw_single = cell_text(cells[0])
                matched_single = find_field(raw_single, index)
                if matched_single is not None and number + 1 < len(rows):
                    next_cells = distinct_cells(rows[number + 1])
                    if (
                        len(next_cells) == 1
                        and not _nested(next_cells)
                        and find_field(cell_text(next_cells[0]), index) is None
                    ):
                        set_cell(next_cells[0], f"{{{{ {matched_single} }}}}")
                        consumed.add(number + 1)
                        report.mapped.append((raw_single, matched_single))
                        continue
                # Colon-prefixed single-cell narrative box ("Label: specimen...")
                if ":" in raw_single and not _nested(cells):
                    prefix, rest = raw_single.split(":", 1)
                    if len(prefix.strip()) <= 60 and len(rest.strip()) > 3:
                        matched_prefix = find_field(prefix.strip(), index)
                        if matched_prefix is not None:
                            set_cell(cells[0], f"{prefix.strip()}: {{{{ {matched_prefix} }}}}")
                            report.mapped.append((prefix.strip(), matched_prefix))
                            continue
                report.skipped_headers += 1
                continue

            if is_section_header(cells):
                in_repeating_list = False
                report.skipped_headers += 1
                continue

            if _is_repeating_list_header(cells):
                in_repeating_list = True
                report.skipped_headers += 1
                continue

            if looks_like_column_titles(cells):
                in_repeating_list = False
                report.skipped_headers += 1
                continue

            if in_repeating_list:
                # Clear specimen rows cleanly until a real question row appears.
                first_match = find_field(cell_text(cells[0]), index)
                second_match = find_field(cell_text(cells[1]), index) if len(cells) >= 2 else None
                if first_match is None and second_match is None:
                    for cell in cells:
                        if cell_text(cell):
                            set_cell(cell, "")
                    report.skipped_headers += 1
                    continue
                in_repeating_list = False

            # Multi-pair horizontal rows: | Label1 | Val1 | Label2 | Val2 |
            if len(cells) >= 4 and len(cells) % 2 == 0:
                first_match = find_field(cell_text(cells[0]), index)
                if (
                    first_match is not None
                    and len(row_group(first_match, index)) == 1
                    and find_field(cell_text(cells[1]), index) is None
                    and any(
                        find_field(cell_text(cells[k]), index) is not None
                        for k in range(2, len(cells), 2)
                    )
                ):
                    for k in range(0, len(cells), 2):
                        pair_label = cell_text(cells[k])
                        pair_answer = cells[k + 1]
                        pair_match = find_field(pair_label, index)
                        if pair_match is not None:
                            set_cell(pair_answer, f"{{{{ {pair_match} }}}}")
                            report.mapped.append((pair_label, pair_match))
                        elif cell_text(pair_answer):
                            set_cell(pair_answer, "")
                            report.blanked.append(pair_label or "(empty)")
                    continue

            position = 0
            if position < len(cells) and SERIAL.match(cell_text(cells[position])):
                position += 1
            elif (
                position == 0
                and len(cells) >= 3
                and (not cell_text(cells[0]) or find_field(cell_text(cells[0]), index) is None)
                and cell_text(cells[1])
                and find_field(cell_text(cells[1]), index) is not None
            ):
                # Category prefix column or blank merged category cell + real question in col 1.
                position = 1

            if position >= len(cells) - 1:
                # Serial + single question cell whose "Ans" sits in the next row (Kotak Discreet Check).
                q_text = cell_text(cells[position]) if position < len(cells) else ""
                q_match = find_field(q_text, index) if q_text else None
                if q_match is not None and number + 1 < len(rows):
                    next_cells = distinct_cells(rows[number + 1])
                    if (
                        len(next_cells) >= 2
                        and normalise(cell_text(next_cells[0])) in {"ans", "answer", "response"}
                    ):
                        keys = row_group(q_match, index)
                        for offset, ans_cell in enumerate(next_cells[1:]):
                            k = keys[offset] if offset < len(keys) else None
                            set_cell(ans_cell, f"{{{{ {k} }}}}" if k else "")
                        consumed.add(number + 1)
                        report.mapped.append((q_text, q_match))
                continue

            label_cell = cells[position]
            label = cell_text(label_cell)
            answers = cells[position + 1 :]
            if not label:
                continue
            if is_specimen_answer(label):
                # An answer sitting where a question should be: a continuation
                # row the specimen filled in. Nothing of ours belongs here.
                set_cell(label_cell, "")
                for answer in answers:
                    if cell_text(answer):
                        set_cell(answer, "")
                report.blanked.append(label)
                continue
            if not answers:
                continue

            matched = find_field(label, index)
            if matched is None:
                # No field owns this row, so nothing of ours belongs here.
                # Clearing it is the whole point: the specimen's answer must
                # not travel out under our name.
                for answer in answers:
                    if cell_text(answer):
                        set_cell(answer, "")
                report.blanked.append(label)
                continue

            keys = row_group(matched, index)
            for offset, answer in enumerate(answers):
                key = keys[offset] if offset < len(keys) else None
                set_cell(answer, f"{{{{ {key} }}}}" if key else "")
            report.mapped.append((label, matched))


def strip_specimen_photos(
    document: Any,
    min_side_emu: int = MIN_SPECIMEN_PHOTO_EMU,
) -> int:
    """Remove specimen customer/field photos embedded inside the template body.

    Section headers and footers (which carry the agency/insurer letterhead)
    and small declaration/seal images below ``min_side_emu`` are preserved.
    """
    body = document.element.body
    drawings = body.xpath(".//*[local-name()='drawing' or local-name()='pict']")
    removed = 0
    touched_paragraphs: list[Any] = []

    for node in drawings:
        # Ignore vector Word textboxes/rectangles (wsp without bitmap blip).
        has_raster = bool(node.xpath(".//*[local-name()='blip' or local-name()='imagedata']"))
        if not has_raster:
            continue

        extents = node.xpath(".//*[local-name()='extent']")
        cx = max((int(el.get("cx", 0) or 0) for el in extents), default=0)
        cy = max((int(el.get("cy", 0) or 0) for el in extents), default=0)
        if max(cx, cy) < min_side_emu:
            continue

        paragraph = node.xpath("ancestor::*[local-name()='p'][1]")
        parent = node.getparent()
        if parent is not None:
            parent.remove(node)
            removed += 1
            # Remove an empty wrapper run, keeping formatting runs clean.
            if parent.tag.endswith("}r") and not any(
                not child.tag.endswith("}rPr") for child in parent
            ):
                r_parent = parent.getparent()
                if r_parent is not None:
                    r_parent.remove(parent)
        if paragraph:
            touched_paragraphs.append(paragraph[0])

    # Drop dangling empty top-level photo paragraphs so reports do not ship
    # trailing blank pages after specimen photos are removed.
    seen_p: set[int] = set()
    for p_el in touched_paragraphs:
        if id(p_el) in seen_p:
            continue
        seen_p.add(id(p_el))
        if p_el.xpath("ancestor::*[local-name()='tbl']"):
            continue
        if "".join(p_el.itertext()).strip():
            continue
        if p_el.xpath(".//*[local-name()='drawing' or local-name()='pict' or local-name()='br' or local-name()='sectPr']"):
            continue
        p_parent = p_el.getparent()
        if p_parent is not None:
            p_parent.remove(p_el)

    return removed


def _set_paragraph(paragraph: Paragraph, text: str) -> None:
    """Replace a paragraph's full text while keeping its leading run style."""
    if paragraph.runs:
        paragraph.runs[0].text = text
        for run in paragraph.runs[1:]:
            run.text = ""
    else:
        paragraph.text = text


def _iter_all_cells(tables: list[Table]) -> list[_Cell]:
    """Flatten every unique cell across top-level and nested tables."""
    found: list[_Cell] = []
    seen_tc: set[Any] = set()
    for table in tables:
        for row in table.rows:
            for cell in row.cells:
                if cell._tc not in seen_tc:
                    seen_tc.add(cell._tc)
                    found.append(cell)
                    if cell.tables:
                        found.extend(_iter_all_cells(list(cell.tables)))
    return found


def _set_txbx_content(txbx: Any, text: str) -> None:
    """Replace all paragraphs inside a DrawingML/VML textbox while keeping formatting."""
    ns_t = "{http://schemas.openxmlformats.org/wordprocessingml/2006/main}t"
    ns_r = "{http://schemas.openxmlformats.org/wordprocessingml/2006/main}r"
    paras = txbx.xpath("./*[local-name()='p']")
    if not paras:
        return
    first = paras[0]
    runs = first.xpath("./*[local-name()='r']")
    if runs:
        t_els = runs[0].xpath("./*[local-name()='t']")
        if t_els:
            t_els[0].text = text
            for extra_t in t_els[1:]:
                extra_t.text = ""
        else:
            t_new = first.makeelement(ns_t)
            t_new.text = text
            runs[0].append(t_new)
        for extra_r in runs[1:]:
            for t_el in extra_r.xpath(".//*[local-name()='t']"):
                t_el.text = ""
    else:
        r_new = first.makeelement(ns_r)
        t_new = first.makeelement(ns_t)
        t_new.text = text
        r_new.append(t_new)
        first.append(r_new)
    for extra_p in paras[1:]:
        for t_el in extra_p.xpath(".//*[local-name()='t']"):
            t_el.text = ""


#: (filename, list of (match_substrings, replacement_or_none_to_clear))
#: Rules run on body paragraphs AND full-width table cells so no specimen
#: narrative from a client's sample PDF/DOCX ever leaks into a live report.
_CELL_NARRATIVE_RULES: dict[str, tuple[tuple[tuple[str, ...], str], ...]] = {
    "Bajaj death claim.docx": (
        (
            ("Brother of the Life Assured",),
            "Verification findings at LA's residence, with Name, relationship and contact details:\n"
            "{{ claimant_name }} ({{ claimant_relation }}, Mobile: {{ claimant_contact }})\n\n"
            "Circumstances of death:\n{{ incident_circumstances }}",
        ),
        (
            ("Vikram Kumar", "Summary of the details shared by the above listed individuals"),
            "Neighbours & witnesses met:\n{{ neighbours }}\n\nSummary of details shared:\n{{ neighbourhood_summary }}",
        ),
        (
            ("Prem Hospital", "Mahananda Hospital"),
            "Hospitals / clinics / labs visited:\n{{ hospitals }}\n\nHospital verification summary:\n{{ hospital_summary }}",
        ),
        (
            ("Name of employer: NA", "Leave records: NA"),
            "Name of employer: {{ employer_name }}\n"
            "Life Assured profile, income & habits: {{ employee_profile }}\n"
            "Contact person: {{ contact_person }}\n"
            "Employer certificate: {{ employer_certificate }}\n"
            "Salary / ITR / Form 16: {{ salary_documents }}\n"
            "Leave & sick-leave records: {{ leave_records }}",
        ),
        (
            ("Circumstances of incident and death", "Then IO went to the local Police Station"),
            "Circumstances of incident and death:\n{{ incident_circumstances }}\n\n"
            "Summary of FIR: {{ fir_summary }}\nSummary of PMR: {{ pmr_summary }}\n"
            "Final police report: {{ final_police_report }}\nViscera report: {{ viscera_report }}",
        ),
        (
            ("Age proof verification incase forgery", "Death certificate by issuing authority"),
            "Age proof verification: {{ age_proof_verification }}\n"
            "Death certificate verified: {{ death_certificate_verified }}\n"
            "Remarks: {{ death_certificate_remarks }}",
        ),
        (
            ("Collect newspaper cutting", "Validate the age proof validity through Internet"),
            "Newspaper & Internet check:\n{{ newspaper_internet_check }}",
        ),
        (
            ("Panchayat Secretary- NA", "Gram Pradhan/Sarpanch- NA"),
            "Panchayat Secretary: {{ panchayat_secretary }}\n"
            "Gram Pradhan / Sarpanch: {{ gram_pradhan }}\n"
            "BDO: {{ bdo }}\nCircle Officer: {{ circle_officer }}\n"
            "Anganwadi / ANM / ASHA: {{ anganwadi }}\n"
            "PHC / CHC: {{ phc_chc }}\nOther authority: {{ other_authority }}",
        ),
        (
            ("Nexus Sourced case",),
            "{{ panchayat_findings }}",
        ),
        (
            ("Further Actionable: 01 Actionable given",),
            "Pending checks: {{ pending_checks }}\n\n"
            "Actionable 1: {{ actionable_1 }}\nActionable 2: {{ actionable_2 }}",
        ),
    ),
    "HDFC Death Claim.docx": (
        (
            ("Verification findings at LA's residence", "7770967775"),
            "Verification findings at LA's residence, with Name, relationship and contact details:\n"
            "{{ nominee_details }}\n\nCircumstances of death:\n{{ incident_circumstances }}",
        ),
        (
            ("Concerned Police Stations Remarks:", "present constable"),
            "Investigation Findings:\n{{ overall_remarks }}\n\nConclusion:\n{{ conclusion }}",
        ),
        (
            ("Suspicious Points if any: NA", "Social media checks"),
            "Case details:\n{{ case_details }}\n\n"
            "Suspicious points: {{ suspicious_points }}\n\n"
            "Online / social media checks: {{ newspaper_internet_check }}",
        ),
        (
            ("List of enclosures:", "validation of given KYC and death certificate online"),
            "Documents collected:\n{{ documents_collected }}\n\nVerification summary:\n{{ conclusion }}",
        ),
        (
            ("Transport business was found at the given location",),
            "Employer name: {{ employer_name }}\nLA profile & income: {{ employee_profile }}\n"
            "Employer contact: {{ contact_person }}\n\n"
            "Self-employed business: {{ business_name }} ({{ business_type }})\n"
            "Business location: {{ business_location }}\n"
            "Business bank / GST checks: {{ business_bank_account }}",
        ),
        (
            ("Circumstances of incident and death", "celphous"),
            "Circumstances of incident and death:\n{{ incident_circumstances }}\n\n"
            "Summary of FIR: {{ fir_summary }}\nSummary of PMR: {{ pmr_summary }}\n"
            "Viscera report: {{ viscera_report }}",
        ),
        (
            ("Age proof verification incase forgery", "Online Verified (Genuine)"),
            "Age proof verification: {{ age_proof_verification }}\n"
            "Death certificate verified: {{ death_certificate_verified }}\n"
            "Remarks: {{ death_certificate_remarks }}",
        ),
        (
            ("Collect newspaper cutting in case of availability:", "Remarks: NA"),
            "Newspaper & Internet checks:\n{{ newspaper_internet_check }}",
        ),
        (
            ("Geo tagging on evidences collected",),
            "Documents collected:\n{{ documents_collected }}\n\nConclusion:\n{{ conclusion }}",
        ),
    ),
    "ICICI Death Claim.docx": (
        (
            ("Statement details: Not Disclosed", "Relationship proof: Not Disclosed"),
            "Statement details: {{ statement_details }}\n"
            "Relationship proof: {{ relationship_proof }}\n"
            "KYC documents: {{ kyc_documents }}",
        ),
        (
            ("Ganesh Chaudhary", "Kishan Kumar"),
            "{{ neighbours }}",
        ),
        (
            ("Summary of the details shared by the above listed individuals", "living at his sister"),
            "Summary of the details shared by the above listed individuals:\n{{ discreet_summary }}",
        ),
        (
            ("Divyansh Medical Centre", "District Hospital"),
            "{{ hospitals }}",
        ),
        (
            ("Investigators visited nearby hospitals", "no past medical history was found"),
            "Summary of the details shared by the above listed individuals:\n{{ medical_records }}",
        ),
        (
            ("Duly filled employer certificate to be collected: NA", "Leave records: NA"),
            "Employer / workplace summary: {{ salaried_or_self_employed }}\n"
            "Employer certificate: {{ employer_certificate }}\n"
            "Salary slip: {{ salary_slip }}\nLeave records: {{ leave_records }}",
        ),
        (
            ("Summary of the details shared by the above listed individuals: NA",),
            "Summary of the details shared by the above listed individuals:\n{{ local_authority_remarks }}",
        ),
        (
            ("LA confessed that he is living in Mumbai", "Overall Remark:"),
            "Overall Remark:\n{{ overall_remarks }}\n\nConclusion:\n{{ conclusion }}",
        ),
    ),
    "FTI Icici.docx": (
        (
            ("Summary of the details shared by the above-mentioned individuals:",),
            "Summary of the details shared by the above-mentioned individuals:\n{{ neighbour_summary }}",
        ),
    ),
    "SUD Life.docx": (
        (
            ("Government-subsidized ration card", "dc.crsorgi.gov.in"),
            "{{ documents_verified }}\nDC Verified Link: {{ dc_verification_link }}",
        ),
        (
            ("Vicinity Check:", "Acharya Tulsi", "Bikaner"),
            "Vicinity Check:\n{{ vicinity_remarks }}\n\n"
            "Additional Remarks:\n{{ overall_remarks }}\n\n"
            "Conclusion:\n{{ conclusion }}",
        ),
    ),
    "HDFC Profile check.docx": (
        (
            ("met with LA", "Iftikhar"),
            "{{ overall_remarks }}\n\n{{ conclusion }}",
        ),
    ),
    "Icici Add.docx": (
        (
            ("Naman", "Kushal", "Geeta Gupta"),
            "Discreet check:\n{{ discreet_check }}\n\nOverall remarks:\n{{ overall_remarks }}",
        ),
    ),
    "Kotak Life.docx": (
        (
            ("IO visited the nearby location of the mentioned address", "could not be traced"),
            "Findings/Observation/remarks:\n{{ vicinity_remarks }}",
        ),
        (
            ("LA’s financial condition is Middle", "IO came to know"),
            "Findings/Observation/remarks:\n{{ discrepancy_details }}",
        ),
        (
            ("Investigation Agency Overall findings:", "studying in class 10th"),
            "Investigation Agency Overall findings:\n{{ overall_remarks }}\n\n"
            "Other information:\n{{ other_information }}",
        ),
    ),
    "Bandhan.docx": (
        (
            ("Photograph with Geo tagging",),
            "Photographs attached below:",
        ),
    ),
    "Icici Payout.docx": (
        (
            ("Nominee DOB-* NOT SHARED",),
            "Nominee DOB",
        ),
    ),
}


_PARAGRAPH_SEQUENCE_RULES: dict[str, tuple[tuple[tuple[str, ...], str], ...]] = {
    "HDFC Profile check.docx": (
        (
            (
                "IO visited the mentioned address and made inquiries",
                "mentioned address belongs to LA and they know LA",
                "LA is unmarried",
                "residing in Lucknow due to work purpose",
                "LA's health condition, they stated that LA has no medical issues",
            ),
            "{{ vicinity_remarks }}",
        ),
    ),
    "ICICI Death Claim.docx": (
        (
            (
                "Pradhan Statement in this case is mentioned of Basti",
                "Gandhariya Faiz",
                "enquiring few distant neighbors and shopkeepers",
                "informed that the Life Assured (LA) is alive",
                "belongs to LA’s sister",
                "LA is an alcoholic due to which he is suffering from liver disease",
                "legislative assembly elections",
            ),
            "{{ vicinity_remarks }}",
        ),
        (
            (
                "After conducting discreet inquiries, the Investigating Officer",
                "KYC photograph of the insured, as provided by the company",
                "captured live photographs of the insured along with her KYC",
                "recorded video footage of the insured, nearby surroundings",
            ),
            "{{ nominee_statement }}",
        ),
    ),
    "HSBC Canara Mistry Shopping.docx": (
        (
            (
                "the SEED visited City Care Parag Pathology",
                "staff collected the SEED’s blood and urine samples",
                "SEED further stated that the medical staff did not ask",
                "SEED also informed that mobile phones were required",
                "All process of tests was doing by staff",
            ),
            "{{ overall_remarks }}",
        ),
    ),
}


_PARAGRAPH_SINGLE_RULES: dict[str, tuple[tuple[str, str], ...]] = {
    "HDFC Profile check.docx": (
        (
            "Photographs to be submitted with Location Tagging",
            "*Photographs attached below.",
        ),
    ),
    "Icici Add.docx": (
        ("All Photographs with Geo tagging", "All Photographs"),
    ),
    "ICICI Death Claim.docx": (
        (
            "Nexus or details of entity involved:",
            "Nexus or details of entity involved: {{ nexus_entity }}  "
            "Location related observations: {{ location_observations }}",
        ),
    ),
    "HSBC Canera life.docx": (
        ("Discreet Check:-", "Discreet Check:- {{ discreet_check }}"),
        ("Residence Visit:", "Residence Visit:- {{ residence_visit }}"),
        ("Health and Habits:-", "Health and Habits:- {{ health_and_habits }}"),
        ("Family Details:-", "Family Details:- {{ family_details }}"),
        ("representative of HSBC Canara Life Insurance", "{{ investigation_findings }}"),
        ("residing there since birth. He is married", ""),
        ("Mr. Harshit Verma", ""),
        ("Note:- As per the IO", "Note:- {{ closing_note }}"),
        ("Photo of LA house with Geo tagging", "Photo of LA house"),
        ("Photo of LA or met person with Geo tagging", "Photo of LA or met person"),
        ("Photo of LA’s KYC with Geo tagging", "Photo of LA’s KYC"),
        ("Field Executive selfie with Geo tagging", "Field Executive selfie"),
    ),
    "HSBC Canara Mistry Shopping.docx": (
        (
            "Note: - Based on the overall observation",
            "Note: - {{ closing_note }}",
        ),
    ),
}


def scrub_specimen_narratives(
    document: Any,
    original_filename: str,
    report: TableTagReport | None = None,
) -> int:
    """Replace multi-line specimen stories and geo-tagging notes inside body & tables."""
    changes = 0
    cells = _iter_all_cells(list(document.tables))

    # 1. Cell-level narrative blocks (usually full-width merged boxes).
    for cell in cells:
        text = cell.text or ""
        if not text.strip():
            continue
        for needles, replacement in _CELL_NARRATIVE_RULES.get(original_filename, ()):
            if all(needle in text for needle in needles):
                set_cell(cell, replacement)
                changes += 1
                if report is not None:
                    report.mapped.append((needles[0][:40], replacement.strip("{} ")))
                break

    # 2. Structural cleanup for repeating neighbour tables that slipped past tagging.
    if original_filename == "ICICI Death Claim.docx":
        la_cols = [
            cell
            for cell in cells
            if "Name of the person:" in (cell.text or "") and "Details shared:" in (cell.text or "")
        ]
        for idx, cell in enumerate(la_cols):
            set_cell(cell, "{{ local_authority_person }}" if idx == 0 else "")
            changes += 1

    if original_filename == "FTI Icici.docx":
        fti_cells = [
            cell
            for cell in cells
            if "Family member or Neighbor:" in (cell.text or "") and "not shared" in (cell.text or "").lower()
        ]
        for idx, cell in enumerate(fti_cells):
            set_cell(cell, "{{ neighbours }}" if idx == 0 else "")
            changes += 1

    if original_filename == "SUD Life.docx":
        for table in document.tables:
            if not table.rows:
                continue
            head = " ".join(cell_text(c).lower() for c in distinct_cells(table.rows[0]))
            if "neighbor verification" in head:
                for ri, row in enumerate(table.rows):
                    if ri < 2:
                        continue
                    row_cells = list(row.cells)
                    if ri == 2 and len(row_cells) >= 5:
                        set_cell(row_cells[0], "1")
                        set_cell(row_cells[1], "{{ neighbours }}")
                        set_cell(row_cells[2], "")
                        set_cell(row_cells[3], "")
                        set_cell(row_cells[4], "{{ vicinity_remarks }}")
                    else:
                        for c in row_cells:
                            set_cell(c, "")
                    changes += 1

    # 3. Body paragraph sequences (replace first matching paragraph, clear continuations).
    for needles, placeholder in _PARAGRAPH_SEQUENCE_RULES.get(original_filename, ()):
        placed = False
        for paragraph in document.paragraphs:
            text = (paragraph.text or "").strip()
            if text and any(needle in text for needle in needles):
                _set_paragraph(paragraph, placeholder if not placed else "")
                if not placed and report is not None:
                    report.mapped.append((text[:40], placeholder.strip("{} ")))
                placed = True
                changes += 1

    # 4. Single body paragraph rules.
    for needle, replacement in _PARAGRAPH_SINGLE_RULES.get(original_filename, ()):
        for paragraph in document.paragraphs:
            text = (paragraph.text or "").strip()
            if needle in text:
                _set_paragraph(paragraph, replacement)
                changes += 1
                if report is not None:
                    report.mapped.append((needle[:40], replacement.strip("{} ") or "cleared"))

    # 5. DrawingML / VML textboxes inside body shapes (e.g., ICICI Landlord, ICICI Payout).
    txbx_nodes = document.element.body.xpath(".//*[local-name()='txbxContent']")
    for txbx in txbx_nodes:
        raw = "\n".join("".join(p.itertext()).strip() for p in txbx.xpath(".//*[local-name()='p']"))
        if original_filename == "Land lord death claim.docx" and (
            "servant/caretaker" in raw or "Capri Loans" in raw or "Indian Overseas Bank" in raw
        ):
            _set_txbx_content(txbx, "Investigation Findings:\n{{ investigation_findings }}")
            changes += 1
        elif original_filename == "Icici Payout.docx" and (
            "policyholder was not present at home" in raw or "Final Remarks:" in raw
        ):
            _set_txbx_content(
                txbx,
                "Final Remarks:\n{{ overall_remarks }}\n\n"
                "Declaration:\n"
                "The investigation report and its findings have been prepared based on information "
                "or documents gathered during investigation and are true to the best of the "
                "investigator's knowledge and assessment.",
            )
            changes += 1

    return changes
