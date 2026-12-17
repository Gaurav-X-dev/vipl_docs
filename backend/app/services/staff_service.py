"""Staff management: login account + employee profile as one unit."""

from __future__ import annotations

import uuid
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any

from fastapi import Request
from sqlalchemy import Select, func, or_, select, update
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.core.config import settings
from app.core.errors import ConflictError, NotFoundError, ValidationError
from app.core.permissions import INVESTIGATOR_ROLE_CODE
from app.core.security import generate_temporary_password, hash_password
from app.models.audit import UserActivity
from app.models.enums import ActivityAction, AuditAction, StaffCategory
from app.models.hr import Department, Designation, Employee
from app.models.rbac import Role
from app.models.user import User, UserSession
from app.schemas.staff import StaffCreate, StaffUpdate
from app.services import audit_service, settings_service
from app.utils.dates import utcnow
from app.utils.files import (
    build_stored_name,
    compress_image_payload,
    relative_to_storage,
    resolve_storage_path,
    validate_evidence_upload,
    write_bytes,
)


async def online_timeout(session: AsyncSession) -> int:
    return await settings_service.get_int(session, "staff_online_timeout_minutes", 5)


def status_label(is_online: bool) -> str:
    return "Online" if is_online else "Offline"


def active_state_for(user: User | None, timeout_minutes: int) -> str:
    if user is None:
        return "INACTIVE"
    if not user.is_active:
        return "DISABLED"
    return "ACTIVE" if user.is_online(timeout_minutes) else "INACTIVE"


def _as_utc(value: datetime | None) -> datetime | None:
    if value is None:
        return None
    return value.replace(tzinfo=UTC) if value.tzinfo is None else value.astimezone(UTC)


def format_duration_seconds(seconds: int | None) -> str | None:
    if seconds is None:
        return None
    total = max(0, int(seconds))
    hours, rem = divmod(total, 3600)
    minutes, secs = divmod(rem, 60)
    if hours:
        return f"{hours}h {minutes}m"
    if minutes:
        return f"{minutes}m"
    return f"{secs}s"


async def presence_timestamps_for_users(
    session: AsyncSession,
    user_ids: list[uuid.UUID],
) -> dict[uuid.UUID, dict[str, datetime | None]]:
    """Return latest USER_ACTIVE, USER_INACTIVE, and ACCOUNT_* timestamps per user."""
    if not user_ids:
        return {}
    actions = (
        ActivityAction.USER_ACTIVE.value,
        ActivityAction.USER_INACTIVE.value,
        ActivityAction.ACCOUNT_ACTIVE.value,
        ActivityAction.ACCOUNT_INACTIVE.value,
        ActivityAction.LOGIN.value,
        ActivityAction.LOGOUT.value,
    )
    rows = (
        (
            await session.execute(
                select(UserActivity)
                .where(UserActivity.user_id.in_(user_ids), UserActivity.activity_type.in_(actions))
                .order_by(UserActivity.created_at.desc())
            )
        )
        .scalars()
        .all()
    )
    out: dict[uuid.UUID, dict[str, datetime | None]] = {}
    for row in rows:
        bucket = out.setdefault(
            row.user_id,
            {
                "user_active_at": None,
                "user_inactive_at": None,
                "login_at": None,
                "logout_at": None,
                "account_changed_at": None,
            },
        )
        kind = row.activity_type
        if kind == ActivityAction.USER_ACTIVE.value and bucket["user_active_at"] is None:
            bucket["user_active_at"] = _as_utc(row.created_at)
        elif kind == ActivityAction.USER_INACTIVE.value and bucket["user_inactive_at"] is None:
            bucket["user_inactive_at"] = _as_utc(row.created_at)
        elif kind == ActivityAction.LOGIN.value and bucket["login_at"] is None:
            bucket["login_at"] = _as_utc(row.created_at)
        elif kind == ActivityAction.LOGOUT.value and bucket["logout_at"] is None:
            bucket["logout_at"] = _as_utc(row.created_at)
        elif (
            kind in (ActivityAction.ACCOUNT_ACTIVE.value, ActivityAction.ACCOUNT_INACTIVE.value)
            and bucket["account_changed_at"] is None
        ):
            bucket["account_changed_at"] = _as_utc(row.created_at)
    return out


def _derive_since_timestamps(
    user: User | None,
    timeout_minutes: int,
    presence_entry: dict[str, datetime | None] | None,
) -> tuple[datetime | None, datetime | None, datetime | None]:
    if user is None:
        return None, None, None
    entry = presence_entry or {}
    is_online = user.is_online(timeout_minutes)
    raw_active = entry.get("user_active_at") or entry.get("login_at") or _as_utc(user.last_login_at)
    raw_inactive = (
        entry.get("user_inactive_at")
        or entry.get("logout_at")
        or _as_utc(user.last_logout_at)
    )
    last_activity = _as_utc(user.last_activity_at)
    if is_online:
        active_since = raw_active or last_activity
        if raw_inactive and active_since and raw_inactive > active_since and last_activity:
            active_since = last_activity
        return active_since, raw_inactive, entry.get("account_changed_at")

    inactive_since = raw_inactive
    if inactive_since is None and last_activity is not None:
        inactive_since = min(utcnow(), last_activity + timedelta(minutes=timeout_minutes))
    return raw_active, inactive_since, entry.get("account_changed_at")


# --------------------------------------------------------------------------- #
# Queries
# --------------------------------------------------------------------------- #
def build_staff_query(
    *,
    search: str | None = None,
    department_id: uuid.UUID | None = None,
    designation_id: uuid.UUID | None = None,
    staff_category: StaffCategory | None = None,
    role_code: str | None = None,
    is_active: bool | None = None,
    online_only: bool | None = None,
    active_state: str | None = None,
    online_threshold=None,
) -> Select[Any]:
    statement = (
        select(Employee)
        .options(
            selectinload(Employee.user).selectinload(User.roles),
            selectinload(Employee.department),
            selectinload(Employee.designation),
        )
        .outerjoin(User, Employee.user_id == User.id)
    )
    if search:
        term = f"%{search.strip()}%"
        statement = statement.where(
            or_(
                Employee.employee_code.ilike(term),
                Employee.first_name.ilike(term),
                Employee.last_name.ilike(term),
                Employee.mobile.ilike(term),
                Employee.email.ilike(term),
                User.email.ilike(term),
                User.full_name.ilike(term),
            )
        )
    if department_id:
        statement = statement.where(Employee.department_id == department_id)
    if designation_id:
        statement = statement.where(Employee.designation_id == designation_id)
    if staff_category:
        statement = statement.where(Employee.staff_category == staff_category)
    if is_active is not None:
        statement = statement.where(
            User.is_active.is_(is_active) if is_active is not None else True
        )
    if role_code:
        statement = statement.where(User.roles.any(Role.code == role_code))
    if online_only is True and online_threshold is not None:
        statement = statement.where(
            User.is_active.is_(True),
            User.last_activity_at.is_not(None),
            User.last_activity_at >= online_threshold,
        )
    elif online_only is False and online_threshold is not None:
        statement = statement.where(
            or_(
                User.is_active.is_(False),
                User.last_activity_at.is_(None),
                User.last_activity_at < online_threshold,
            )
        )
    if active_state == "ACTIVE" and online_threshold is not None:
        statement = statement.where(
            User.is_active.is_(True),
            User.last_activity_at.is_not(None),
            User.last_activity_at >= online_threshold,
        )
    elif active_state == "INACTIVE" and online_threshold is not None:
        statement = statement.where(
            User.is_active.is_(True),
            or_(
                User.last_activity_at.is_(None),
                User.last_activity_at < online_threshold,
            ),
        )
    elif active_state == "DISABLED":
        statement = statement.where(User.is_active.is_(False))
    return statement.order_by(Employee.first_name.asc(), Employee.employee_code.asc())


async def get_employee(session: AsyncSession, employee_id: uuid.UUID) -> Employee:
    result = await session.execute(
        select(Employee)
        .options(
            selectinload(Employee.user).selectinload(User.roles),
            selectinload(Employee.department),
            selectinload(Employee.designation),
            selectinload(Employee.reporting_manager),
        )
        .where(Employee.id == employee_id)
    )
    employee = result.scalar_one_or_none()
    if employee is None:
        raise NotFoundError("Staff member not found.")
    return employee


def staff_payload(
    employee: Employee,
    timeout_minutes: int,
    workload: dict[uuid.UUID, dict[str, int]] | None = None,
    presence: dict[uuid.UUID, dict[str, datetime | None]] | None = None,
) -> dict[str, Any]:
    user = employee.user
    is_online = bool(user and user.is_online(timeout_minutes))
    stats = workload.get(user.id, {}) if workload and user is not None else {}
    presence_entry = presence.get(user.id) if presence and user is not None else None
    active_since, inactive_since, account_changed_at = _derive_since_timestamps(
        user, timeout_minutes, presence_entry
    )
    return {
        "id": employee.id,
        "user_id": user.id if user else None,
        "employee_code": employee.employee_code,
        "full_name": employee.full_name,
        "email": (user.email if user else employee.email),
        "mobile": employee.mobile,
        "gender": employee.gender,
        "staff_category": employee.staff_category,
        "department": employee.department.name if employee.department else None,
        "designation": employee.designation.name if employee.designation else None,
        "employment_status": employee.employment_status,
        "joining_date": employee.joining_date,
        "city": employee.city,
        "state": employee.state,
        "roles": [role.name for role in user.roles] if user else [],
        "login_enabled": bool(user and user.login_enabled),
        "is_active": bool(user.is_active) if user else True,
        "is_online": is_online,
        "status_label": status_label(is_online),
        "active_state": active_state_for(user, timeout_minutes),
        "active_since": active_since,
        "inactive_since": inactive_since,
        "account_status_changed_at": account_changed_at,
        "last_login_at": user.last_login_at if user else None,
        "last_activity_at": user.last_activity_at if user else None,
        "last_logout_at": user.last_logout_at if user else None,
        "open_cases": stats.get("open", 0),
        "completed_cases": stats.get("completed", 0),
        "overdue_cases": stats.get("overdue", 0),
        "has_profile_photo": bool(employee.profile_photo_path),
        "has_id_proof": bool(employee.id_proof_path),
        "profile_photo_name": (
            Path(employee.profile_photo_path).name if employee.profile_photo_path else None
        ),
        "id_proof_filename": (
            Path(employee.id_proof_path).name if employee.id_proof_path else None
        ),
    }


async def save_staff_document(
    session: AsyncSession,
    employee: Employee,
    *,
    kind: str,
    filename: str,
    content_type: str,
    payload: bytes,
    actor: User,
    request: Request | None = None,
) -> Path:
    """Validate and store a staff profile photo or ID proof document."""
    extension, resolved_type = validate_evidence_upload(filename, content_type, payload)
    if kind == "profile_photo" and not resolved_type.startswith("image/"):
        raise ValidationError("Profile photo must be a JPG, PNG or WebP image.")

    extension, resolved_type, payload = compress_image_payload(
        extension,
        resolved_type,
        payload,
        max_dimension=512 if kind == "profile_photo" else 1400,
        quality=80,
    )

    previous_rel = (
        employee.profile_photo_path if kind == "profile_photo" else employee.id_proof_path
    )
    target_dir = settings.staff_documents_dir / str(employee.id)
    stored_name = build_stored_name(extension, prefix=kind)
    stored_path = write_bytes(target_dir, stored_name, payload)
    stored_rel = relative_to_storage(stored_path)

    if kind == "profile_photo":
        employee.profile_photo_path = stored_rel
        remark = "Uploaded staff profile photo"
    else:
        employee.id_proof_path = stored_rel
        remark = "Uploaded staff ID proof"

    if previous_rel and previous_rel != stored_rel:
        try:
            old_path = resolve_storage_path(previous_rel)
            if old_path.is_file():
                old_path.unlink()
        except ValidationError:
            pass

    await audit_service.record(
        session,
        action=AuditAction.STAFF_UPDATED,
        module="Staff",
        actor=actor,
        entity_type="Employee",
        entity_id=employee.id,
        entity_label=employee.full_name,
        new_values={kind: stored_name},
        remarks=remark,
        request=request,
    )
    return stored_path


def _safe_file_size(relative_path: str | None) -> int | None:
    if not relative_path:
        return None
    try:
        target = resolve_storage_path(relative_path)
        return target.stat().st_size if target.is_file() else None
    except (OSError, ValidationError):
        return None


def staff_detail_payload(
    employee: Employee,
    timeout_minutes: int,
    workload: dict[uuid.UUID, dict[str, int]] | None = None,
    presence: dict[uuid.UUID, dict[str, datetime | None]] | None = None,
) -> dict[str, Any]:
    payload = staff_payload(employee, timeout_minutes, workload, presence)
    user = employee.user
    payload.update(
        {
            "first_name": employee.first_name,
            "last_name": employee.last_name,
            "date_of_birth": employee.date_of_birth,
            "alternate_mobile": employee.alternate_mobile,
            "address_line1": employee.address_line1,
            "address_line2": employee.address_line2,
            "pin_code": employee.pin_code,
            "department_id": employee.department_id,
            "designation_id": employee.designation_id,
            "reporting_manager": (
                employee.reporting_manager.full_name if employee.reporting_manager else None
            ),
            "base_city": employee.base_city,
            "base_state": employee.base_state,
            "exit_date": employee.exit_date,
            "id_proof_type": employee.id_proof_type,
            "id_proof_number": employee.id_proof_number,
            "profile_photo_size_bytes": _safe_file_size(employee.profile_photo_path),
            "id_proof_size_bytes": _safe_file_size(employee.id_proof_path),
            "bank_account_name": employee.bank_account_name,
            "bank_account_number": employee.bank_account_number,
            "bank_name": employee.bank_name,
            "bank_ifsc": employee.bank_ifsc,
            "notes": employee.notes,
            "must_change_password": bool(user and user.must_change_password),
            "last_login_ip": user.last_login_ip if user else None,
            "role_ids": [role.id for role in user.roles] if user else [],
        }
    )
    return payload


# --------------------------------------------------------------------------- #
# Mutations
# --------------------------------------------------------------------------- #
async def _assert_unique(
    session: AsyncSession,
    *,
    email: str,
    employee_code: str,
    exclude_user_id: uuid.UUID | None = None,
    exclude_employee_id: uuid.UUID | None = None,
) -> None:
    email_query = select(User).where(func.lower(User.email) == email.lower())
    if exclude_user_id:
        email_query = email_query.where(User.id != exclude_user_id)
    if (await session.execute(email_query)).scalar_one_or_none() is not None:
        raise ConflictError(f"A user with the email {email} already exists.")

    code_query = select(Employee).where(func.lower(Employee.employee_code) == employee_code.lower())
    if exclude_employee_id:
        code_query = code_query.where(Employee.id != exclude_employee_id)
    if (await session.execute(code_query)).scalar_one_or_none() is not None:
        raise ConflictError(f"Employee code {employee_code} is already in use.")


async def create_staff(
    session: AsyncSession,
    payload: StaffCreate,
    *,
    actor: User,
    request: Request | None = None,
) -> tuple[Employee, str | None]:
    """Create the login account and the employee profile together.

    Returns ``(employee, temporary_password)`` — the temporary password is only
    returned when the system generated it, and is never stored in plain text.
    """
    await _assert_unique(session, email=str(payload.email), employee_code=payload.employee_code)

    generated: str | None = None
    raw_password = payload.password
    if not raw_password:
        raw_password = generate_temporary_password()
        generated = raw_password

    full_name = " ".join(
        part for part in (payload.first_name, payload.middle_name, payload.last_name) if part
    )
    user = User(
        email=str(payload.email).lower(),
        password_hash=hash_password(raw_password),
        full_name=full_name,
        phone=payload.mobile,
        staff_category=payload.staff_category,
        login_enabled=payload.login_enabled,
        is_active=True,
        must_change_password=generated is not None,
        password_changed_at=utcnow(),
    )
    assigned_role_codes: list[str] = []
    if payload.role_ids:
        roles = (
            (await session.execute(select(Role).where(Role.id.in_(payload.role_ids))))
            .scalars()
            .all()
        )
        if len(roles) != len(set(payload.role_ids)):
            raise ValidationError("One or more selected roles do not exist.")
        user.roles = list(roles)
        assigned_role_codes = [role.code for role in roles]
    elif payload.staff_category == StaffCategory.FIELD:
        # A field employee without an explicit role would be able to log in but
        # could not see the cases assigned to them. Apply the least-privileged
        # investigator role as the professional default.
        investigator_role = (
            await session.execute(select(Role).where(Role.code == INVESTIGATOR_ROLE_CODE))
        ).scalar_one_or_none()
        if investigator_role is not None:
            user.roles = [investigator_role]
            assigned_role_codes = [investigator_role.code]
    session.add(user)
    await session.flush()

    employee = Employee(
        employee_code=payload.employee_code,
        user_id=user.id,
        first_name=payload.first_name,
        middle_name=payload.middle_name,
        last_name=payload.last_name,
        gender=payload.gender,
        date_of_birth=payload.date_of_birth,
        mobile=payload.mobile,
        alternate_mobile=payload.alternate_mobile,
        email=str(payload.email).lower(),
        address_line1=payload.address_line1,
        address_line2=payload.address_line2,
        city=payload.city,
        state=payload.state,
        pin_code=payload.pin_code,
        department_id=payload.department_id,
        designation_id=payload.designation_id,
        reporting_manager_id=payload.reporting_manager_id,
        staff_category=payload.staff_category,
        joining_date=payload.joining_date,
        employment_status=payload.employment_status,
        base_city=payload.base_city or payload.city,
        base_state=payload.base_state or payload.state,
        id_proof_type=payload.id_proof_type,
        id_proof_number=payload.id_proof_number,
        bank_account_name=payload.bank_account_name,
        bank_account_number=payload.bank_account_number,
        bank_name=payload.bank_name,
        bank_ifsc=payload.bank_ifsc,
        notes=payload.notes,
    )
    session.add(employee)
    await session.flush()

    await audit_service.record(
        session,
        action=AuditAction.STAFF_CREATED,
        module="Staff",
        actor=actor,
        entity_type="Employee",
        entity_id=employee.id,
        entity_label=f"{employee.employee_code} — {employee.full_name}",
        new_values={
            "employee_code": employee.employee_code,
            "email": user.email,
            "staff_category": employee.staff_category.value,
            # Do not access a not-yet-loaded relationship on AsyncSession.
            "roles": assigned_role_codes,
        },
        request=request,
    )
    return employee, generated


async def update_staff(
    session: AsyncSession,
    employee: Employee,
    payload: StaffUpdate,
    *,
    actor: User,
    request: Request | None = None,
) -> Employee:
    changes = payload.model_dump(exclude_unset=True)
    role_ids = changes.pop("role_ids", None)
    login_enabled = changes.pop("login_enabled", None)
    is_active = changes.pop("is_active", None)
    email = changes.pop("email", None)

    user = employee.user
    if email and user is not None and str(email).lower() != user.email:
        await _assert_unique(
            session,
            email=str(email),
            employee_code=employee.employee_code,
            exclude_user_id=user.id,
            exclude_employee_id=employee.id,
        )
        user.email = str(email).lower()
        employee.email = str(email).lower()

    before = {key: getattr(employee, key, None) for key in changes}
    for key, value in changes.items():
        setattr(employee, key, value)

    if user is not None:
        now = utcnow()
        prev_is_active = user.is_active
        prev_login_enabled = user.login_enabled
        was_online_or_recent = user.last_activity_at is not None

        if any(k in changes for k in ("first_name", "middle_name", "last_name")):
            user.full_name = employee.full_name
        if "mobile" in changes:
            user.phone = employee.mobile
        if "staff_category" in changes:
            user.staff_category = employee.staff_category
        if login_enabled is not None:
            user.login_enabled = login_enabled
        if is_active is not None:
            user.is_active = is_active
            if not is_active:
                user.last_activity_at = None
                await session.execute(
                    update(UserSession)
                    .where(UserSession.user_id == user.id, UserSession.is_active.is_(True))
                    .values(is_active=False, ended_at=now)
                )
                if prev_is_active:
                    if was_online_or_recent:
                        session.add(
                            UserActivity(
                                user_id=user.id,
                                activity_type=ActivityAction.USER_INACTIVE.value,
                                user_label=user.full_name,
                                module="Presence",
                                summary=f"Became Inactive (Disabled by {actor.full_name})",
                                created_at=now,
                            )
                        )
                    session.add(
                        UserActivity(
                            user_id=user.id,
                            activity_type=ActivityAction.ACCOUNT_INACTIVE.value,
                            user_label=user.full_name,
                            module="Staff",
                            summary=f"Account disabled by {actor.full_name}",
                            entity_type="Employee",
                            entity_id=str(employee.id),
                            entity_label=employee.full_name,
                            created_at=now,
                        )
                    )
            elif not prev_is_active:
                session.add(
                    UserActivity(
                        user_id=user.id,
                        activity_type=ActivityAction.ACCOUNT_ACTIVE.value,
                        user_label=user.full_name,
                        module="Staff",
                        summary=f"Account enabled by {actor.full_name}",
                        entity_type="Employee",
                        entity_id=str(employee.id),
                        entity_label=employee.full_name,
                        created_at=now,
                    )
                )
        if role_ids is not None:
            if user.is_super_admin:
                raise ConflictError("The Super Admin's roles cannot be changed.")
            roles = (
                (await session.execute(select(Role).where(Role.id.in_(role_ids)))).scalars().all()
            )
            user.roles = list(roles)
    else:
        prev_is_active = True
        prev_login_enabled = False

    old_values, new_values = audit_service.diff(before, changes)
    if is_active is False and prev_is_active:
        action = AuditAction.STAFF_DISABLED
    elif is_active is True and not prev_is_active:
        action = AuditAction.STAFF_ENABLED
    elif login_enabled is False and prev_login_enabled:
        action = AuditAction.STAFF_DISABLED
    elif login_enabled is True and not prev_login_enabled:
        action = AuditAction.STAFF_ENABLED
    else:
        action = AuditAction.STAFF_UPDATED
    await audit_service.record(
        session,
        action=action,
        module="Staff",
        actor=actor,
        entity_type="Employee",
        entity_id=employee.id,
        entity_label=f"{employee.employee_code} — {employee.full_name}",
        old_values=old_values,
        new_values={
            **new_values,
            **({"login_enabled": login_enabled} if login_enabled is not None else {}),
            **({"is_active": is_active} if is_active is not None else {}),
            **({"role_ids": role_ids} if role_ids is not None else {}),
        },
        request=request,
    )
    return employee


# --------------------------------------------------------------------------- #
# Status list used by the assignment screen and the dashboard strip
# --------------------------------------------------------------------------- #
async def status_list(
    session: AsyncSession,
    *,
    staff_category: StaffCategory | None = None,
    only_assignable: bool = True,
) -> list[dict[str, Any]]:
    from app.services import auth_service, case_service

    timeout_minutes = await online_timeout(session)
    await auth_service.sync_idle_inactivity(session, timeout_minutes, commit=True)
    workload = await case_service.workload_by_user(session)

    statement = (
        select(User, Employee)
        .outerjoin(Employee, Employee.user_id == User.id)
        .where(User.is_active.is_(True))
    )
    if only_assignable:
        statement = statement.where(User.login_enabled.is_(True))
    if staff_category:
        statement = statement.where(User.staff_category == staff_category)

    rows = (await session.execute(statement)).unique().all()
    user_ids = [u.id for u, _ in rows]
    presence = await presence_timestamps_for_users(session, user_ids)
    payload: list[dict[str, Any]] = []
    for user, employee in rows:
        # ``is_online`` normalises naive timestamps, which SQLite returns.
        is_online = user.is_online(timeout_minutes)
        stats = workload.get(user.id, {})
        active_since, inactive_since, _ = _derive_since_timestamps(
            user, timeout_minutes, presence.get(user.id)
        )
        payload.append(
            {
                "id": user.id,
                "full_name": user.full_name,
                "staff_category": user.staff_category,
                "is_online": is_online,
                "status_label": status_label(is_online),
                "active_state": active_state_for(user, timeout_minutes),
                "active_since": active_since,
                "inactive_since": inactive_since,
                "last_activity_at": user.last_activity_at,
                "open_cases": stats.get("open", 0),
                "pending_cases": stats.get("wip", 0) + stats.get("rip", 0),
                "completed_cases": stats.get("completed", 0),
                "base_city": employee.base_city if employee else None,
                "base_state": employee.base_state if employee else None,
            }
        )
    # Online staff first, then the lightest workload — the order an admin wants
    # when choosing who to give the next case to.
    payload.sort(key=lambda row: (not row["is_online"], row["open_cases"]))
    return payload


async def staff_summary_counts(session: AsyncSession, timeout_minutes: int) -> dict[str, int]:
    rows = (
        await session.execute(
            select(User, Employee).join(Employee, Employee.user_id == User.id)
        )
    ).all()
    total = len(rows)
    active_online = 0
    inactive_offline = 0
    disabled_accounts = 0
    field_active = 0
    office_active = 0
    for user, employee in rows:
        if not user.is_active:
            disabled_accounts += 1
            continue
        if user.is_online(timeout_minutes):
            active_online += 1
            if employee.staff_category == StaffCategory.FIELD:
                field_active += 1
            else:
                office_active += 1
        else:
            inactive_offline += 1
    return {
        "total_staff": total,
        "active_online": active_online,
        "inactive_offline": inactive_offline,
        "disabled_accounts": disabled_accounts,
        "field_active": field_active,
        "office_active": office_active,
    }


async def get_active_history(
    session: AsyncSession,
    employee: Employee,
    timeout_minutes: int,
    *,
    limit: int = 120,
) -> dict[str, Any]:
    """Build complete chronological Active / Inactive transition history for a staff member."""
    from app.services import auth_service

    await auth_service.sync_idle_inactivity(session, timeout_minutes, commit=True)
    user = employee.user
    if user is None:
        return {
            "employee_id": employee.id,
            "user_id": None,
            "full_name": employee.full_name,
            "is_active": False,
            "is_online": False,
            "status_label": "Offline",
            "active_state": "DISABLED",
            "total_transitions": 0,
            "events": [],
        }

    presence_map = await presence_timestamps_for_users(session, [user.id])
    active_since, inactive_since, account_changed_at = _derive_since_timestamps(
        user, timeout_minutes, presence_map.get(user.id)
    )
    now = utcnow()

    tracked_actions = (
        ActivityAction.USER_ACTIVE.value,
        ActivityAction.USER_INACTIVE.value,
        ActivityAction.ACCOUNT_ACTIVE.value,
        ActivityAction.ACCOUNT_INACTIVE.value,
    )
    raw_rows = list(
        (
            await session.execute(
                select(UserActivity)
                .where(
                    UserActivity.user_id == user.id,
                    UserActivity.activity_type.in_(tracked_actions),
                )
                .order_by(UserActivity.created_at.asc())
                .limit(limit * 2)
            )
        )
        .scalars()
        .all()
    )

    events_asc: list[dict[str, Any]] = []
    for row in raw_rows:
        occurred = _as_utc(row.created_at) or now
        if row.activity_type == ActivityAction.USER_ACTIVE.value:
            state = "ACTIVE"
        elif row.activity_type == ActivityAction.ACCOUNT_INACTIVE.value:
            state = "DISABLED"
        elif row.activity_type == ActivityAction.ACCOUNT_ACTIVE.value:
            state = "ACCOUNT_ACTIVE"
        else:
            state = "INACTIVE"
        events_asc.append(
            {
                "id": str(row.id),
                "event_type": row.activity_type,
                "state": state,
                "summary": row.summary or row.activity_type,
                "detail": row.detail,
                "occurred_at": occurred,
                "ip_address": row.ip_address,
            }
        )

    # Historical fallback if no USER_ACTIVE/USER_INACTIVE rows exist yet for older sessions.
    if not any(
        ev["event_type"] in (ActivityAction.USER_ACTIVE.value, ActivityAction.USER_INACTIVE.value)
        for ev in events_asc
    ):
        legacy_sessions = list(
            (
                await session.execute(
                    select(UserSession)
                    .where(UserSession.user_id == user.id)
                    .order_by(UserSession.started_at.asc())
                    .limit(limit)
                )
            )
            .scalars()
            .all()
        )
        for sess in legacy_sessions:
            start_utc = _as_utc(sess.started_at)
            if start_utc is not None:
                events_asc.append(
                    {
                        "id": f"sess-in-{sess.id}",
                        "event_type": ActivityAction.USER_ACTIVE.value,
                        "state": "ACTIVE",
                        "summary": f"Became Active (Session started · {sess.device_label or 'Web'})",
                        "detail": sess.ip_address,
                        "occurred_at": start_utc,
                        "ip_address": sess.ip_address,
                    }
                )
            end_utc = _as_utc(sess.ended_at) or (
                (_as_utc(sess.last_seen_at) + timedelta(minutes=timeout_minutes))
                if sess.last_seen_at
                and (_as_utc(sess.last_seen_at) < now - timedelta(minutes=timeout_minutes))
                else None
            )
            if end_utc is not None:
                events_asc.append(
                    {
                        "id": f"sess-out-{sess.id}",
                        "event_type": ActivityAction.USER_INACTIVE.value,
                        "state": "INACTIVE",
                        "summary": "Became Inactive (Session ended)"
                        if sess.ended_at
                        else f"Became Inactive (Idle timeout after {timeout_minutes}m)",
                        "detail": None,
                        "occurred_at": min(now, end_utc),
                        "ip_address": sess.ip_address,
                    }
                )
        events_asc.sort(key=lambda item: item["occurred_at"])

    # Compute duration of each state until the next state change (or now for latest).
    presence_only_indices = [
        idx
        for idx, ev in enumerate(events_asc)
        if ev["event_type"] in (ActivityAction.USER_ACTIVE.value, ActivityAction.USER_INACTIVE.value)
    ]
    today_start = now.replace(hour=0, minute=0, second=0, microsecond=0)
    active_seconds_today = 0

    for pos, idx in enumerate(presence_only_indices):
        ev = events_asc[idx]
        next_ev = (
            events_asc[presence_only_indices[pos + 1]]
            if pos + 1 < len(presence_only_indices)
            else None
        )
        ended_at = next_ev["occurred_at"] if next_ev is not None else now
        is_current = next_ev is None
        dur_secs = max(0, int((ended_at - ev["occurred_at"]).total_seconds()))
        ev["ended_at"] = None if is_current else ended_at
        ev["duration_seconds"] = dur_secs
        ev["duration_display"] = format_duration_seconds(dur_secs)
        ev["is_current"] = is_current
        if ev["state"] == "ACTIVE":
            overlap_start = max(ev["occurred_at"], today_start)
            overlap_end = ended_at
            if overlap_end > overlap_start:
                active_seconds_today += int((overlap_end - overlap_start).total_seconds())

    for ev in events_asc:
        if "ended_at" not in ev:
            ev["ended_at"] = None
            ev["duration_seconds"] = None
            ev["duration_display"] = None
            ev["is_current"] = False

    events_desc = list(reversed(events_asc[-limit:]))
    is_online = user.is_online(timeout_minutes)
    active_minutes_today = active_seconds_today // 60
    return {
        "employee_id": employee.id,
        "user_id": user.id,
        "full_name": employee.full_name,
        "is_active": user.is_active,
        "is_online": is_online,
        "status_label": status_label(is_online),
        "active_state": active_state_for(user, timeout_minutes),
        "active_since": active_since,
        "inactive_since": inactive_since,
        "account_status_changed_at": account_changed_at,
        "last_login_at": user.last_login_at,
        "last_activity_at": user.last_activity_at,
        "last_logout_at": user.last_logout_at,
        "active_minutes_today": active_minutes_today,
        "active_display_today": format_duration_seconds(active_seconds_today) or "0m",
        "total_transitions": len(events_asc),
        "events": events_desc,
    }


async def ensure_masters(session: AsyncSession) -> None:
    """Guarantee at least one department and designation exist."""
    if (await session.execute(select(func.count()).select_from(Department))).scalar_one() == 0:
        session.add(Department(code="OPS", name="Operations"))
    if (await session.execute(select(func.count()).select_from(Designation))).scalar_one() == 0:
        session.add(Designation(code="IO", name="Investigating Officer"))
