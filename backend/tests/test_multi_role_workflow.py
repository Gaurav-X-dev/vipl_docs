"""End-to-end multi-role verification of the investigation form workflow.

Exercises real staff logins (INVESTIGATOR, OFFICE_STAFF, REVIEWER) across every
hand-off, stage edit guard, correction roundtrip, and final DOCX/PDF generation.
"""

from __future__ import annotations

from httpx import AsyncClient

from app.core.config import settings
from app.models.enums import CaseStatus, FieldType

API = settings.API_V1_PREFIX


def _fill_form_answers(template: dict) -> dict[str, object]:
    """Build valid answers for required fields + sample TABLE/MULTI_SELECT fields."""
    values: dict[str, object] = {}
    for section in template["sections"]:
        for field in section["fields"]:
            ftype = field["field_type"]
            if ftype == FieldType.HEADING.value or field.get("is_readonly"):
                continue
            mapping = field.get("document_mapping")
            should_fill = (
                field.get("is_required")
                or mapping in {"outcome", "report_status"}
                or ftype in {FieldType.TABLE.value, FieldType.MULTI_SELECT.value}
            )
            if not should_fill:
                continue
            if mapping == "outcome":
                values[field["field_key"]] = "Positive"
            elif mapping == "report_status":
                values[field["field_key"]] = "Final"
            elif ftype == FieldType.DATE.value:
                values[field["field_key"]] = "2026-12-16"
            elif ftype == FieldType.YES_NO_NA.value:
                values[field["field_key"]] = "YES"
            elif ftype == FieldType.CHECKBOX.value:
                values[field["field_key"]] = True
            elif ftype == FieldType.MULTI_SELECT.value:
                opts = field.get("options") or ["Option A"]
                values[field["field_key"]] = [str(opts[0])]
            elif ftype == FieldType.TABLE.value:
                cols = field.get("table_columns") or field.get("options") or ["Column 1"]
                keys = [
                    str(col["key"] if isinstance(col, dict) else col)
                    for col in cols
                ]
                values[field["field_key"]] = [dict.fromkeys(keys, "Verified")]
            elif ftype in {FieldType.SELECT.value, FieldType.RADIO.value}:
                opts = field.get("options") or ["Yes"]
                values[field["field_key"]] = str(opts[0])
            elif ftype in {FieldType.NUMBER.value, FieldType.CURRENCY.value}:
                values[field["field_key"]] = "50000"
            elif ftype == FieldType.EMAIL.value:
                values[field["field_key"]] = "verify@example.com"
            elif ftype == FieldType.PHONE.value:
                values[field["field_key"]] = "9876543210"
            else:
                values[field["field_key"]] = "Verified on site visit"
    return values


async def _create_staff_user(
    client: AsyncClient,
    admin_headers: dict[str, str],
    *,
    code: str,
    first_name: str,
    email: str,
    category: str,
    role_id: str,
) -> tuple[str, dict[str, str]]:
    created = await client.post(
        f"{API}/staff",
        json={
            "employee_code": code,
            "first_name": first_name,
            "last_name": "Tester",
            "email": email,
            "mobile": "9812345678",
            "password": "RoleTest@12345",
            "staff_category": category,
            "role_ids": [role_id],
            "login_enabled": True,
        },
        headers=admin_headers,
    )
    assert created.status_code == 201, created.text

    login = await client.post(
        f"{API}/auth/login",
        json={"email": email, "password": "RoleTest@12345"},
    )
    assert login.status_code == 200, login.text
    payload = login.json()
    return payload["user"]["id"], {"Authorization": f"Bearer {payload['tokens']['access_token']}"}


class TestMultiRoleFormWorkflow:
    async def test_end_to_end_investigator_office_reviewer_flow(
        self, client: AsyncClient, admin_headers
    ):
        roles_resp = await client.get(f"{API}/roles", headers=admin_headers)
        assert roles_resp.status_code == 200, roles_resp.text
        role_by_code = {r["code"]: r["id"] for r in roles_resp.json()}

        inv_id, inv_headers = await _create_staff_user(
            client,
            admin_headers,
            code="EMP-FLOW-INV",
            first_name="Amit",
            email="amit.flow@investigation.local",
            category="FIELD",
            role_id=role_by_code["INVESTIGATOR"],
        )
        office_id, office_headers = await _create_staff_user(
            client,
            admin_headers,
            code="EMP-FLOW-OFF",
            first_name="Priya",
            email="priya.flow@investigation.local",
            category="BACK_OFFICE",
            role_id=role_by_code["OFFICE_STAFF"],
        )
        _rev_id, rev_headers = await _create_staff_user(
            client,
            admin_headers,
            code="EMP-FLOW-REV",
            first_name="Ravi",
            email="ravi.flow@investigation.local",
            category="MANAGEMENT",
            role_id=role_by_code["REVIEWER"],
        )

        templates = await client.get(f"{API}/form-templates", headers=admin_headers)
        template = next(t for t in templates.json() if t["is_active"])

        # Admin creates two cases: only one goes to Amit so investigator scoping is tested too.
        created = await client.post(
            f"{API}/cases",
            json={
                "company_id": template["company_id"],
                "case_type_id": template["case_type_id"],
                "life_assured_name": "Multi Role Subject",
                "krn_no": "KRN-ROLE-FLOW-1",
            },
            headers=admin_headers,
        )
        assert created.status_code == 201, created.text
        case_id = created.json()["id"]

        other_case = await client.post(
            f"{API}/cases",
            json={
                "company_id": template["company_id"],
                "case_type_id": template["case_type_id"],
                "life_assured_name": "Unassigned Other Subject",
                "krn_no": "KRN-ROLE-FLOW-2",
            },
            headers=admin_headers,
        )
        assert other_case.status_code == 201

        assigned = await client.post(
            f"{API}/cases/{case_id}/assign",
            json={"assigned_to_id": inv_id, "notes": "Assigned for field check"},
            headers=admin_headers,
        )
        assert assigned.status_code == 200, assigned.text

        # --- Stage 1: Field Investigator ---
        inv_cases = await client.get(f"{API}/cases", headers=inv_headers)
        assert inv_cases.status_code == 200
        assert inv_cases.json()["meta"]["total"] == 1
        assert inv_cases.json()["items"][0]["id"] == case_id

        inv_sidebar = await client.get(f"{API}/navigation/sidebar", headers=inv_headers)
        assert inv_sidebar.json()["my_desk"]["field_open"] == 1

        inv_form = await client.get(f"{API}/cases/{case_id}/form", headers=inv_headers)
        assert inv_form.status_code == 200
        assert inv_form.json()["can_edit"] is True

        # Investigator cannot jump WIP straight to COMPLETED (workflow conflict 409).
        illegal_jump = await client.post(
            f"{API}/cases/{case_id}/status",
            json={"status": CaseStatus.COMPLETED.value, "outcome": "POSITIVE"},
            headers=inv_headers,
        )
        assert illegal_jump.status_code == 409

        # Fill all required fields + submit report.
        answers = _fill_form_answers(inv_form.json()["template"])
        submit_form = await client.put(
            f"{API}/cases/{case_id}/form",
            json={"values": answers, "submit": True},
            headers=inv_headers,
        )
        assert submit_form.status_code == 200, submit_form.text

        # Legal transition REPORT_SUBMITTED -> UNDER_REVIEW is blocked for Investigator (403).
        illegal_review = await client.post(
            f"{API}/cases/{case_id}/status",
            json={"status": CaseStatus.UNDER_REVIEW.value, "outcome": "POSITIVE"},
            headers=inv_headers,
        )
        assert illegal_review.status_code == 403

        after_inv = await client.get(f"{API}/cases/{case_id}", headers=admin_headers)
        assert after_inv.json()["status"] == CaseStatus.REPORT_SUBMITTED.value
        assert after_inv.json()["field_submitted_at"] is not None

        # Once handed in, field investigator's form becomes read-only unless returned for correction.
        inv_form_after = await client.get(f"{API}/cases/{case_id}/form", headers=inv_headers)
        assert inv_form_after.json()["can_edit"] is False
        blocked_edit = await client.put(
            f"{API}/cases/{case_id}/form",
            json={"values": answers, "submit": False},
            headers=inv_headers,
        )
        assert blocked_edit.status_code == 403

        inv_sidebar_after = await client.get(f"{API}/navigation/sidebar", headers=inv_headers)
        assert inv_sidebar_after.json()["my_desk"]["field_open"] == 0
        assert inv_sidebar_after.json()["my_desk"]["submitted_tracking"] == 1

        # --- Stage 2: Office Staff ---
        office_queue = await client.get(
            f"{API}/cases", params={"unclaimed_office": True}, headers=office_headers
        )
        assert office_queue.status_code == 200
        assert any(row["id"] == case_id for row in office_queue.json()["items"])

        # Office staff cannot assign to somebody else without case.assign_office.
        forbidden_assign = await client.post(
            f"{API}/cases/{case_id}/assign-office",
            json={"office_staff_id": inv_id},
            headers=office_headers,
        )
        assert forbidden_assign.status_code == 403

        # Office staff self-claims case onto their desk using case.process_office.
        claim = await client.post(
            f"{API}/cases/{case_id}/assign-office",
            json={"office_staff_id": office_id, "notes": "Claimed from office queue"},
            headers=office_headers,
        )
        assert claim.status_code == 200, claim.text

        office_form = await client.get(f"{API}/cases/{case_id}/form", headers=office_headers)
        assert office_form.json()["can_edit"] is True

        # Office staff saves verification & sends directly for review.
        send_review = await client.put(
            f"{API}/cases/{case_id}/form",
            json={"values": {}, "submit": True},
            headers=office_headers,
        )
        assert send_review.status_code == 200, send_review.text
        in_review = await client.get(f"{API}/cases/{case_id}", headers=office_headers)
        assert in_review.json()["status"] == CaseStatus.UNDER_REVIEW.value

        # --- Stage 3: Reviewer correction -> Investigator resubmit -> Final Approval ---
        ret = await client.post(
            f"{API}/cases/{case_id}/review",
            json={"approve": False, "comment": "Please double-check neighbour witness note"},
            headers=rev_headers,
        )
        assert ret.status_code == 200, ret.text

        inv_corr_sidebar = await client.get(f"{API}/navigation/sidebar", headers=inv_headers)
        assert inv_corr_sidebar.json()["my_desk"]["correction_required"] == 1

        inv_corr_form = await client.get(f"{API}/cases/{case_id}/form", headers=inv_headers)
        assert inv_corr_form.json()["can_edit"] is True
        assert "neighbour" in (inv_corr_form.json()["correction_remark"] or "")

        resubmit = await client.put(
            f"{API}/cases/{case_id}/form",
            json={"values": {}, "submit": True},
            headers=inv_headers,
        )
        assert resubmit.status_code == 200, resubmit.text

        approve = await client.post(
            f"{API}/cases/{case_id}/review",
            json={
                "approve": True,
                "complete": True,
                "outcome": "POSITIVE",
                "comment": "All verification details confirmed",
            },
            headers=rev_headers,
        )
        assert approve.status_code == 200, approve.text

        final_case = await client.get(f"{API}/cases/{case_id}", headers=admin_headers)
        assert final_case.json()["status"] == CaseStatus.COMPLETED.value

        # Completed case locks form edits for both investigator and office staff.
        inv_final_form = await client.get(f"{API}/cases/{case_id}/form", headers=inv_headers)
        office_final_form = await client.get(
            f"{API}/cases/{case_id}/form", headers=office_headers
        )
        assert inv_final_form.json()["can_edit"] is False
        assert office_final_form.json()["can_edit"] is False

        inv_sidebar_done = await client.get(f"{API}/navigation/sidebar", headers=inv_headers)
        assert inv_sidebar_done.json()["my_desk"]["completed"] >= 1

        pdf = await client.post(
            f"{API}/cases/{case_id}/generate",
            json={"output_format": "PDF"},
            headers=rev_headers,
        )
        assert pdf.status_code == 201, pdf.text
