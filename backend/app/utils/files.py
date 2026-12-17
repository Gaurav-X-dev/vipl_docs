"""Safe file storage helpers.

Rules enforced here:

* the browser-supplied filename is never used on disk;
* extension **and** magic bytes must both agree with an allow-list;
* every stored file gets a SHA-256 checksum;
* resolved paths must stay inside the configured storage root.
"""

from __future__ import annotations

import hashlib
import io
import uuid
from datetime import UTC, datetime
from pathlib import Path

from app.core.config import settings
from app.core.errors import ValidationError
from app.utils.text import safe_filename

#: extension -> (allowed content types, magic prefixes)
ALLOWED_EVIDENCE_TYPES: dict[str, tuple[tuple[str, ...], tuple[bytes, ...]]] = {
    ".pdf": (("application/pdf",), (b"%PDF",)),
    ".jpg": (("image/jpeg",), (b"\xff\xd8\xff",)),
    ".jpeg": (("image/jpeg",), (b"\xff\xd8\xff",)),
    ".png": (("image/png",), (b"\x89PNG\r\n\x1a\n",)),
    ".webp": (("image/webp",), (b"RIFF",)),
    ".docx": (
        (
            "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
            "application/octet-stream",
        ),
        (b"PK\x03\x04",),
    ),
    ".xlsx": (
        (
            "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            "application/octet-stream",
        ),
        (b"PK\x03\x04",),
    ),
}

ALLOWED_IMPORT_EXTENSIONS = {".xlsx", ".xlsm", ".xls", ".csv"}


def sha256_bytes(payload: bytes) -> str:
    return hashlib.sha256(payload).hexdigest()


def sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def validate_evidence_upload(filename: str, content_type: str, payload: bytes) -> tuple[str, str]:
    """Validate an evidence upload. Returns ``(extension, content_type)``."""
    if not payload:
        raise ValidationError("The uploaded file is empty.")
    if len(payload) > settings.max_upload_bytes:
        raise ValidationError(f"File is larger than the {settings.MAX_UPLOAD_MB} MB limit.")

    extension = Path(safe_filename(filename)).suffix.lower()
    if extension not in ALLOWED_EVIDENCE_TYPES:
        allowed = ", ".join(sorted(ALLOWED_EVIDENCE_TYPES))
        raise ValidationError(
            f"File type {extension or '(none)'} is not allowed. Allowed: {allowed}"
        )

    allowed_types, magic_prefixes = ALLOWED_EVIDENCE_TYPES[extension]
    if not any(payload.startswith(prefix) for prefix in magic_prefixes):
        raise ValidationError("The file content does not match its extension and was rejected.")
    normalised_type = (content_type or "").split(";")[0].strip().lower()
    if normalised_type and normalised_type not in allowed_types:
        # Trust the magic bytes, but record the declared type we accepted.
        normalised_type = allowed_types[0]
    return extension, normalised_type or allowed_types[0]


def validate_import_upload(filename: str, payload: bytes) -> str:
    if not payload:
        raise ValidationError("The uploaded file is empty.")
    if len(payload) > settings.max_import_bytes:
        raise ValidationError(f"Import file is larger than the {settings.MAX_IMPORT_MB} MB limit.")
    extension = Path(safe_filename(filename)).suffix.lower()
    if extension not in ALLOWED_IMPORT_EXTENSIONS:
        raise ValidationError("Only .xlsx, .xlsm, .xls and .csv files can be imported.")
    return extension


def build_stored_name(extension: str, prefix: str = "") -> str:
    """Generate a collision-free storage name. Never derived from user input."""
    stamp = datetime.now(UTC).strftime("%Y%m%d%H%M%S")
    token = uuid.uuid4().hex[:12]
    head = f"{prefix}_" if prefix else ""
    return f"{head}{stamp}_{token}{extension}"


def dated_subdir(root: Path) -> Path:
    """``root/YYYY/MM`` — keeps directory listings manageable over years."""
    now = datetime.now(UTC)
    path = root / f"{now:%Y}" / f"{now:%m}"
    path.mkdir(parents=True, exist_ok=True)
    return path


def write_bytes(target_dir: Path, stored_name: str, payload: bytes) -> Path:
    target_dir.mkdir(parents=True, exist_ok=True)
    path = target_dir / stored_name
    path.write_bytes(payload)
    return path


def relative_to_storage(path: Path) -> str:
    """Store paths relative to the storage root so the tree stays movable."""
    try:
        return str(path.resolve().relative_to(settings.STORAGE_DIR.resolve())).replace("\\", "/")
    except ValueError:
        return str(path).replace("\\", "/")


def resolve_storage_path(relative_path: str) -> Path:
    """Resolve a stored relative path, refusing anything outside the root."""
    root = settings.STORAGE_DIR.resolve()
    candidate = (root / relative_path).resolve()
    if root not in candidate.parents and candidate != root:
        raise ValidationError("Invalid file path.")
    return candidate


def compress_image_payload(
    extension: str,
    content_type: str,
    payload: bytes,
    *,
    max_dimension: int = 1280,
    quality: int = 80,
) -> tuple[str, str, bytes]:
    """Optimise and resize uploaded photos via Pillow so stored files stay light.

    Non-image uploads (e.g. PDFs) and already small lossless sprites pass through
    unless oversized. Any EXIF orientation flag is baked into pixels cleanly.
    """
    if not content_type.startswith("image/"):
        return extension, content_type, payload

    try:
        from PIL import Image, ImageOps
    except ImportError:
        return extension, content_type, payload

    try:
        with Image.open(io.BytesIO(payload)) as raw_img:
            img = ImageOps.exif_transpose(raw_img)
            w, h = img.size
            resized = False
            if max(w, h) > max_dimension:
                img.thumbnail((max_dimension, max_dimension), Image.Resampling.LANCZOS)
                resized = True

            has_alpha = img.mode in ("RGBA", "LA") or (
                img.mode == "P" and "transparency" in img.info
            )
            buf = io.BytesIO()
            if extension == ".webp":
                out_img = img.convert("RGBA" if has_alpha else "RGB")
                out_img.save(buf, format="WEBP", quality=quality, method=4)
                out_ext, out_type = ".webp", "image/webp"
            elif has_alpha and extension == ".png":
                # Flatten transparent PNG avatars onto clean white -> lightweight JPEG
                bg = Image.new("RGB", img.size, (255, 255, 255))
                rgba = img.convert("RGBA")
                bg.paste(rgba, mask=rgba.split()[3])
                bg.save(buf, format="JPEG", quality=quality, optimize=True, progressive=True)
                out_ext, out_type = ".jpg", "image/jpeg"
            else:
                out_img = img.convert("RGB")
                out_img.save(buf, format="JPEG", quality=quality, optimize=True, progressive=True)
                out_ext, out_type = ".jpg", "image/jpeg"

            compressed = buf.getvalue()
            if compressed and (resized or len(compressed) < len(payload)):
                return out_ext, out_type, compressed
    except Exception:
        return extension, content_type, payload

    return extension, content_type, payload
