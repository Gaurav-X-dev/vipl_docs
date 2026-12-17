"""Regression tests for Active/Inactive presence history and the unified office workflow."""

from __future__ import annotations

import uuid
from datetime import timedelta

from httpx import AsyncClient
from sqlalchemy import select

from app.core.config import settings
from app.models.audit import UserActivity
from app.models.enums import (
    ACTIVITY_MODULES,
    RIP_STATUSES,
    ActivityAction,
    AuditAction,
    CaseStatus,
    FieldType,
)
from app.models.user import User
from app.services import case_workflow, navigation_service
from app.services.case_service import _case_link
from app.utils.dates import utcnow

API = settings.API_V1_PREFIX


def _sample_field_value(field: dict) -> object:
    """Return a valid sample payload value for any form field definition."""
    ftype = field["field_type"]
    mapping = field.get("document_mapping")
    if mapping == "outcome":
        return "Positive"
    if mapping == "report_status":
        return "Final"
    if ftype == FieldType.DATE.value:
        return "2026-08-28"
    if ftype == FieldType.YES_NO_NA.value:
        # Exercise case-insensitive coercion ("yes" -> "Yes").
        return "yes"
    if ftype == FieldType.CHECKBOX.value:
        return True
    if ftype == FieldType.MULTI_SELECT.value:
        options = field.get("options") or ["Option A", "Option B"]
        return [str(options[0])]
    if ftype in {FieldType.SELECT.value, FieldType.RADIO.value}:
        options = field.get("options") or ["Yes"]
        return str(options[0])
    if ftype == FieldType.TABLE.value:
        cols = field.get("options") or ["Column 1", "Column 2"]
        return [{str(col): "Verified" for col in cols}]
    if ftype == FieldType.NUMBER.value:
        return "42"
    return "Verified in office workflow"


class TestWorkflowAndCatalogContracts:
    def test_quality_check_and_closed_buckets_aligned(self):
        buckets = {k: m for k, _label, m in navigation_service.BUCKETS}
        cat_buckets = {k: m for k, _label, m in navigation_service.CATEGORY_BUCKETS}
        assert CaseStatus.QUALITY_CHECK in RIP_STATUSES
        assert CaseStatus.QUALITY_CHECK in case_workflow.REVIEW_STAGE_STATUSES
        assert CaseStatus.QUALITY_CHECK in (buckets["review"] or frozenset())
        assert cat_buckets["quality_check"] == frozenset({CaseStatus.QUALITY_CHECK})
        assert cat_buckets["closed"] == frozenset(
            {CaseStatus.REJECTED, CaseStatus.CANCELLED}
        )

    def test_presence_enums_and_audit_actions_exist(self):
        for action in (
            ActivityAction.USER_ACTIVE,
            ActivityAction.USER_INACTIVE,
            ActivityAction.ACCOUNT_ACTIVE,
            ActivityAction.ACCOUNT_INACTIVE,
        ):
            assert action in ACTIVITY_MODULES
        assert AuditAction.STAFF_ENABLED.value == "STAFF_ENABLED"

    def test_case_link_points_to_valid_frontend_route(self):
        case_id = uuid.uuid4()

        class _StubCase:
            id = case_id

        assert _case_link(_StubCase()) == f"/cases/{case_id}"


class TestPresenceAndActiveHistory:
    async def test_active_inactive_transitions_and_history_endpoints(
        self, client: AsyncClient, admin_headers, seeded
    ):
        # 1. Create an office staff member with OFFICE_STAFF role so they can login.
        roles_resp = await client.get(f"{API}/roles", headers=admin_headers)
        assert roles_resp.status_code == 200, roles_resp.text
        office_role = next(
            (r for r in roles_resp.json() if r["code"] in {"OFFICE_STAFF", "SUPERVISOR", "INVESTIGATOR"}),
            roles_resp.json()[0],
        )

        create_resp = await client.post(
            f"{API}/staff",
            json={
                "employee_code": "EMP-PRES-01",
                "first_name": "Priya",
                "last_name": "Verma",
                "email": "priya.presence@investigation.local",
                "mobile": "9811112233",
                "password": "Office@123456",
                "staff_category": "BACK_OFFICE",
                "role_ids": [office_role["id"]],
                "login_enabled": True,
            },
            headers=admin_headers,
        )
        assert create_resp.status_code == 201, create_resp.text
        employee_id = create_resp.json()["id"]

        # 2. Check /staff/summary before login (account exists, currently inactive).
        summary_before = await client.get(f"{API}/staff/summary", headers=admin_headers)
        assert summary_before.status_code == 200, summary_before.text
        assert summary_before.json()["total_staff"] >= 1

        # 3. Staff logs in -> USER_ACTIVE logged, active_state == ACTIVE.
        login_resp = await client.post(
            f"{API}/auth/login",
            json={
                "email": "priya.presence@investigation.local",
                "password": "Office@123456",
            },
        )
        assert login_resp.status_code == 200, login_resp.text
        staff_token = login_resp.json()["tokens"]["access_token"]
        staff_headers = {"Authorization": f"Bearer {staff_token}"}

        hist_active = await client.get(
            f"{API}/staff/{employee_id}/active-history", headers=admin_headers
        )
        assert hist_active.status_code == 200, hist_active.text
        body_active = hist_active.json()
        assert body_active["active_state"] == "ACTIVE"
        assert body_active["active_since"] is not None
        assert body_active["events"][0]["event_type"] == ActivityAction.USER_ACTIVE.value
        assert body_active["events"][0]["is_current"] is True

        summary_online = await client.get(f"{API}/staff/summary", headers=admin_headers)
        assert summary_online.status_code == 200
        assert summary_online.json()["active_online"] >= 1

        # 4. Simulate 25 minutes passing without heartbeat so idle cutoff triggers after login.
        async with seeded() as session:
            stale_time = utcnow() - timedelta(minutes=25)
            user = (
                await session.execute(
                    select(User).where(User.email == "priya.presence@investigation.local")
                )
            ).scalar_one()
            user.last_activity_at = stale_time
            act_rows = (
                await session.execute(
                    select(UserActivity).where(UserActivity.user_id == user.id)
                )
            ).scalars().all()
            for row in act_rows:
                row.created_at = stale_time
            await session.commit()

        hist_idle = await client.get(
            f"{API}/staff/{employee_id}/active-history", headers=admin_headers
        )
        assert hist_idle.status_code == 200, hist_idle.text
        body_idle = hist_idle.json()
        assert body_idle["active_state"] == "INACTIVE"
        assert body_idle["inactive_since"] is not None
        assert body_idle["events"][0]["event_type"] == ActivityAction.USER_INACTIVE.value
        assert body_idle["total_transitions"] >= 2

        # 5. Staff sends heartbeat -> resumes USER_ACTIVE.
        hb_resp = await client.post(
            f"{API}/auth/heartbeat", json={"page": "/cases"}, headers=staff_headers
        )
        assert hb_resp.status_code == 200, hb_resp.text

        hist_resumed = await client.get(
            f"{API}/staff/{employee_id}/active-history", headers=admin_headers
        )
        assert hist_resumed.status_code == 200
        assert hist_resumed.json()["active_state"] == "ACTIVE"
        assert (
            hist_resumed.json()["events"][0]["event_type"]
            == ActivityAction.USER_ACTIVE.value
        )

        # 6. Staff logs out -> logs USER_INACTIVE.
        logout_resp = await client.post(
            f"{API}/auth/logout", json={}, headers=staff_headers
        )
        assert logout_resp.status_code == 200, logout_resp.text

        hist_logout = await client.get(
            f"{API}/staff/{employee_id}/active-history", headers=admin_headers
        )
        assert hist_logout.status_code == 200
        assert hist_logout.json()["active_state"] == "INACTIVE"
        assert (
            hist_logout.json()["events"][0]["event_type"]
            == ActivityAction.USER_INACTIVE.value
        )

        # 7. Admin disables then re-enables account -> ACCOUNT_INACTIVE / ACCOUNT_ACTIVE.
        disable_resp = await client.post(
            f"{API}/staff/{employee_id}/disable", headers=admin_headers
        )
        assert disable_resp.status_code == 200, disable_resp.text

        disabled_list = await client.get(
            f"{API}/staff",
            params={"active_state": "DISABLED"},
            headers=admin_headers,
        )
        assert disabled_list.status_code == 200
        assert any(row["id"] == employee_id for row in disabled_list.json()["items"])

        hist_disabled = await client.get(
            f"{API}/staff/{employee_id}/active-history", headers=admin_headers
        )
        assert hist_disabled.status_code == 200
        assert hist_disabled.json()["active_state"] == "DISABLED"
        assert (
            hist_disabled.json()["events"][0]["event_type"]
            == ActivityAction.ACCOUNT_INACTIVE.value
        )

        # Disabled account cannot log in again.
        blocked_login = await client.post(
            f"{API}/auth/login",
            json={
                "email": "priya.presence@investigation.local",
                "password": "Office@123456",
            },
        )
        assert blocked_login.status_code in (401, 403), blocked_login.text

        enable_resp = await client.post(
            f"{API}/staff/{employee_id}/enable", headers=admin_headers
        )
        assert enable_resp.status_code == 200, enable_resp.text

        hist_enabled = await client.get(
            f"{API}/staff/{employee_id}/active-history", headers=admin_headers
        )
        assert hist_enabled.status_code == 200
        assert hist_enabled.json()["active_state"] == "INACTIVE"
        assert (
            hist_enabled.json()["events"][0]["event_type"]
            == ActivityAction.ACCOUNT_ACTIVE.value
        )


class TestOfficeFlowAndFormCompleteness:
    async def test_form_catalog_fixes_seeded(self, client: AsyncClient, admin_headers):
        templates_resp = await client.get(f"{API}/form-templates", headers=admin_headers)
        assert templates_resp.status_code == 200, templates_resp.text
        templates = templates_resp.json()

        icici_discreet = next(
            (t for t in templates if t["code"] == "ICICI_DISCREET_CHECK"), None
        )
        assert icici_discreet is not None, "ICICI_DISCREET_CHECK must exist"
        assert "ICICI" in (icici_discreet.get("company_name") or "").upper()
        assert all(t["code"] != "KOTAK_DISCREET_CHECK" for t in templates)

        kotak_pre = next((t for t in templates if t["code"] == "KOTAK_PRE_CLAIM"), None)
        assert kotak_pre is not None
        assert kotak_pre["field_count"] >= 50

        icici_dc = next((t for t in templates if t["code"] == "ICICI_DEATH_CLAIM"), None)
        assert icici_dc is not None
        assert icici_dc["field_count"] >= 100

    async def test_office_processing_form_submit_review_complete_and_reopen(
        self, client: AsyncClient, admin_headers
    ):
        me = await client.get(f"{API}/auth/me", headers=admin_headers)
        admin_id = me.json()["id"]

        templates_resp = await client.get(f"{API}/form-templates", headers=admin_headers)
        assert templates_resp.status_code == 200
        templates = templates_resp.json()
        template = next(
            (t for t in templates if t["code"] == "KOTAK_PRE_CLAIM"),
            next(t for t in templates if t["is_active"]),
        )

        # Create case and assign to admin as field investigator.
        created = await client.post(
            f"{API}/cases",
            json={
                "company_id": template["company_id"],
                "case_type_id": template["case_type_id"],
                "life_assured_name": "Office Flow Subject",
                "krn_no": "KRN-OFFICE-01",
            },
            headers=admin_headers,
        )
        assert created.status_code == 201, created.text
        case_id = created.json()["id"]

        assigned = await client.post(
            f"{API}/cases/{case_id}/assign",
            json={"assigned_to_id": admin_id},
            headers=admin_headers,
        )
        assert assigned.status_code == 200, assigned.text

        # Submit field stage to office queue -> AWAITING_OFFICE_ASSIGNMENT.
        to_office = await client.post(
            f"{API}/cases/{case_id}/submit-to-office",
            json={"outcome": "POSITIVE", "remarks": "Field photos captured"},
            headers=admin_headers,
        )
        assert to_office.status_code == 200, to_office.text

        after_handoff = await client.get(f"{API}/cases/{case_id}", headers=admin_headers)
        assert after_handoff.json()["status"] == CaseStatus.AWAITING_OFFICE_ASSIGNMENT.value

        # Claim/assign in office -> OFFICE_PROCESSING.
        assign_office = await client.post(
            f"{API}/cases/{case_id}/assign-office",
            json={"office_staff_id": admin_id, "notes": "Preparing final report"},
            headers=admin_headers,
        )
        assert assign_office.status_code == 200, assign_office.text

        in_office = await client.get(f"{API}/cases/{case_id}", headers=admin_headers)
        assert in_office.json()["status"] == CaseStatus.OFFICE_PROCESSING.value

        # Fill required fields + any TABLE / YES_NO_NA / MULTI_SELECT fields and submit from OFFICE_PROCESSING.
        form_resp = await client.get(f"{API}/cases/{case_id}/form", headers=admin_headers)
        assert form_resp.status_code == 200, form_resp.text
        payload_values: dict[str, object] = {}
        table_keys: list[str] = []
        yes_no_keys: list[str] = []
        for section in form_resp.json()["template"]["sections"]:
            for field in section["fields"]:
                if field["field_type"] == FieldType.TABLE.value:
                    table_keys.append(field["field_key"])
                    payload_values[field["field_key"]] = _sample_field_value(field)
                elif field["field_type"] == FieldType.YES_NO_NA.value and (
                    field["is_required"] or not yes_no_keys
                ):
                    yes_no_keys.append(field["field_key"])
                    payload_values[field["field_key"]] = _sample_field_value(field)
                elif field["is_required"]:
                    payload_values[field["field_key"]] = _sample_field_value(field)

        saved_office = await client.put(
            f"{API}/cases/{case_id}/form",
            json={"values": payload_values, "submit": True},
            headers=admin_headers,
        )
        assert saved_office.status_code == 200, saved_office.text

        # Submitting form during OFFICE_PROCESSING routes cleanly to UNDER_REVIEW.
        after_office_submit = await client.get(
            f"{API}/cases/{case_id}", headers=admin_headers
        )
        assert after_office_submit.json()["status"] == CaseStatus.UNDER_REVIEW.value

        # Reload form to verify TABLE (value_json) and normalized YES_NO_NA ("yes" -> "Yes").
        reloaded_form = await client.get(
            f"{API}/cases/{case_id}/form", headers=admin_headers
        )
        assert reloaded_form.status_code == 200
        loaded_values = reloaded_form.json()["values"]
        for key in table_keys:
            assert isinstance(loaded_values[key]["value_json"], list)
            assert loaded_values[key]["value_json"][0]
        for key in yes_no_keys:
            assert loaded_values[key]["value"] == "Yes"

        # Send back for CORRECTION_REQUIRED -> verify field_submitted_at is cleared and form unlocks.
        reject_review = await client.post(
            f"{API}/cases/{case_id}/review",
            json={"approve": False, "comment": "Need sharper clarification"},
            headers=admin_headers,
        )
        assert reject_review.status_code == 200, reject_review.text

        after_correction = await client.get(
            f"{API}/cases/{case_id}", headers=admin_headers
        )
        assert after_correction.json()["status"] == CaseStatus.CORRECTION_REQUIRED.value
        assert after_correction.json()["field_submitted_at"] is None

        # Resubmit from CORRECTION_REQUIRED -> routes cleanly, then review+complete.
        resubmit = await client.put(
            f"{API}/cases/{case_id}/form",
            json={"values": payload_values, "submit": True},
            headers=admin_headers,
        )
        assert resubmit.status_code == 200, resubmit.text

        # Complete immediately via review {"approve": True, "complete": True}.
        approve_complete = await client.post(
            f"{API}/cases/{case_id}/review",
            json={"approve": True, "complete": True, "comment": "Final OK"},
            headers=admin_headers,
        )
        assert approve_complete.status_code == 200, approve_complete.text

        completed_case = await client.get(
            f"{API}/cases/{case_id}", headers=admin_headers
        )
        assert completed_case.json()["status"] == CaseStatus.COMPLETED.value

        # Reopen case -> form must unlock (can_edit == True, status resets from APPROVED).
        reopened = await client.post(
            f"{API}/cases/{case_id}/reopen",
            json={"reason": "Client requested additional check"},
            headers=admin_headers,
        )
        assert reopened.status_code == 200, reopened.text

        reopened_form = await client.get(
            f"{API}/cases/{case_id}/form", headers=admin_headers
        )
        assert reopened_form.status_code == 200, reopened_form.text
        assert reopened_form.json()["can_edit"] is True
        assert reopened_form.json()["status"] == "IN_PROGRESS"

    async def test_one_click_review_directly_from_awaiting_office_assignment(
        self, client: AsyncClient, admin_headers
    ):
        me = await client.get(f"{API}/auth/me", headers=admin_headers)
        admin_id = me.json()["id"]

        templates_resp = await client.get(f"{API}/form-templates", headers=admin_headers)
        template = next(t for t in templates_resp.json() if t["is_active"])

        created = await client.post(
            f"{API}/cases",
            json={
                "company_id": template["company_id"],
                "case_type_id": template["case_type_id"],
                "life_assured_name": "Fast Office Approval",
                "krn_no": "KRN-FAST-01",
            },
            headers=admin_headers,
        )
        assert created.status_code == 201, created.text
        case_id = created.json()["id"]

        await client.post(
            f"{API}/cases/{case_id}/assign",
            json={"assigned_to_id": admin_id},
            headers=admin_headers,
        )
        await client.post(
            f"{API}/cases/{case_id}/submit-to-office",
            json={"outcome": "POSITIVE"},
            headers=admin_headers,
        )

        # Reviewer approves directly from AWAITING_OFFICE_ASSIGNMENT without manual hops.
        review = await client.post(
            f"{API}/cases/{case_id}/review",
            json={"approve": True, "complete": True, "comment": "Direct approval"},
            headers=admin_headers,
        )
        assert review.status_code == 200, review.text

        final_case = await client.get(f"{API}/cases/{case_id}", headers=admin_headers)
        assert final_case.json()["status"] == CaseStatus.COMPLETED.value

    async def test_daily_excel_import_formats_and_dashboard_state_distribution(
        self, client: AsyncClient, admin_headers
    ):
        me = await client.get(f"{API}/auth/me", headers=admin_headers)
        admin_name = me.json()["full_name"]

        # Exact headers from user's daily workbooks, including:
        # - Sr. No., Agency, Sum Assured ("75,00,000"), Report, RC Name, duplicate Remark
        # - Mixed Investigation + Death Claim rows in auto-detect upload (no category lock)
        # - Mahindra company, HR Post Verification, BAJAJ Post Issuance, ICICI Post Verification, Claim ( FTI )
        # - Doctor Seeding without LA name (using KRN No), slash multi-IO fallback, and bottom summary total row
        csv_body = "\n".join(
            [
                "Sr. No.,Agency,Co. Name,Case Type,Month,Date,Aging,KRN No.,Policy Number,Application Number,Sum Assured,Life_Assured_Name,City,State,Assign To,Status,Remark,Report,Report Prep By,Completion Date,RC Name,Pin Code",
                f'1,VIRTUALOO7,ICICI,Post Verification,December,2026-12-01,10,1201705,J8450439,,"75,00,000",JAGDISH CHANDRA,Bareilly,UP,{admin_name}/Someone,WIP,,On Portal,Kapil,,Stan,243302',
                "2,VIRTUALOO7,Aditya Birla,HR Post Verification,December,2026-12-10,4,,10616491,LA55046331,,MRS. CHAMELI DEVI,Bahraich,Uttar Pradesh,,WIP,,,Nainika,,,271865",
                "3,VIRTUAL,Bajaj,Post Issuance,November,2026-11-27,17,,0662471925,6167655698,,PRAVINDRA KUMAR,Dehradun,Uttarakhand,,RIP,,,Ankush,,,248001",
                '4,VIRTUALOO7,ICICI,Doctor Seeding,September,2026-09-04,101,1179405,,,," ",Gautam Buddha Nagar,Uttar Pradesh,,Pending,,,,, ,201306',
                "5,INVESTIGATION,Mahindra,Claim ( FTI ),October,2026-10-22,13,,POL-MAH-5,, ,RAHUL KUMAR HARISCHAND,Jaunpur,UP,,WIP,,,,, ,222162",
                ",,,735,85,,,,,,,,,,,,,,,,,",
            ]
        )

        upload = await client.post(
            f"{API}/imports/upload",
            files={"file": ("daily_master.csv", csv_body.encode("utf-8"), "text/csv")},
            headers=admin_headers,
        )
        assert upload.status_code == 201, upload.text
        preview = upload.json()
        # Summary footer row ',,,735,85' skipped cleanly -> only 5 data rows counted.
        assert preview["summary"]["total_rows"] == 5, preview
        assert preview["summary"]["errors"] == 0, preview["rows"]
        assert preview["unmapped_headers"] == [], preview["unmapped_headers"]

        commit = await client.post(
            f"{API}/imports/{preview['batch']['id']}/commit",
            json={"skip_duplicates": True, "auto_assign": True},
            headers=admin_headers,
        )
        assert commit.status_code == 200, commit.text
        assert commit.json()["summary"]["imported"] == 5

        first_id = commit.json()["created_case_ids"][0]
        first_case = await client.get(f"{API}/cases/{first_id}", headers=admin_headers)
        assert first_case.status_code == 200
        assert first_case.json()["external_reference"] == "VIRTUALOO7"
        assert float(first_case.json()["sum_assured"]) == 7500000.0
        assert first_case.json()["assigned_to"] is not None

        # Check Power BI /dashboard/state-distribution & sliced recent-cases
        states = await client.get(
            f"{API}/dashboard/state-distribution",
            params={"category": "DEATH_CLAIM"},
            headers=admin_headers,
        )
        assert states.status_code == 200, states.text
        assert len(states.json()) >= 1
