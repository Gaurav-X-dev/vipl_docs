import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowLeft,
  Building2,
  CheckCircle2,
  Download,
  FileDown,
  FileText,
  MapPin,
  MessageSquarePlus,
  Paperclip,
  RotateCcw,
  Save,
  Send,
  Trash2,
  UploadCloud,
  UserRoundCheck,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import { api, download, errorMessage } from "../api";
import { useAuth } from "../auth";
import { isValidEmail, isValidPhone } from "../validation";
import {
  Card,
  Empty,
  ErrorState,
  Loading,
  Online,
  PageHeader,
  Status,
  fmtDate,
  fmtDateTime,
} from "../components";
import {
  Checkbox,
  ConfirmDialog,
  Field,
  Form,
  FormGrid,
  Modal,
  SelectInput,
  Tabs,
  TextArea,
  TextInput,
  useToast,
} from "../ui";
import {
  FIELD_STAGE_OVER,
  OUTCOMES,
  PRIORITIES,
  STATUS_LABELS,
  asOptions,
  titleCase,
  type AssignmentRow,
  type AssignableStaff,
  type AuditLog,
  type CaseDetail as CaseDetailType,
  type CaseDocument,
  type CaseForm,
  type CaseNote,
  type GeneratedDocument,
  type MissingField,
  type StatusHistoryRow,
  type TimelineEvent,
} from "../types";

import {
  ReopenDialog,
  SubmitToOfficeDialog,
  VisitDialog,
  WorkflowTab,
} from "../casestage";
import { OfficeAssignDialog } from "../office";
import { EvidenceDialog, InlinePhotoField, PhotoUploadPanel } from "../evidence";

/** Pull the server's list of empty required fields out of an API error. */
function missingFields(error: unknown): MissingField[] {
  const details = (
    error as {
      response?: { data?: { error?: { details?: { missing?: MissingField[] } } } };
    }
  )?.response?.data?.error?.details?.missing;
  return Array.isArray(details) ? details : [];
}

/** Validate all required/typed form answers before sending a full submission. */
function validateDynamicForm(
  formData: CaseForm | undefined,
  mergedValues: Record<string, unknown>,
): { fieldErrors: MissingField[]; errorMsg: string | null } {
  if (!formData?.template) return { fieldErrors: [], errorMsg: null };
  const fieldErrors: MissingField[] = [];
  for (const section of formData.template.sections) {
    for (const field of section.fields) {
      if (field.field_type === "HEADING" || field.is_readonly) continue;
      const raw = mergedValues[field.field_key];
      let str = "";
      if (field.field_type === "TABLE") {
        str =
          Array.isArray(raw) &&
          raw.some(
            (row) =>
              row &&
              typeof row === "object" &&
              Object.values(row as Record<string, unknown>).some(
                (v) => String(v ?? "").trim() !== "",
              ),
          )
            ? "ok"
            : "";
      } else {
        str =
          raw == null
            ? ""
            : Array.isArray(raw)
              ? raw.length
                ? "ok"
                : ""
              : String(raw).trim();
      }

      if (field.is_required && !str) {
        fieldErrors.push({
          field_key: field.field_key,
          label: field.label,
          section: section.title,
        });
        continue;
      }
      if (!str) continue;
      if (field.field_type === "EMAIL" && !isValidEmail(str)) {
        fieldErrors.push({
          field_key: field.field_key,
          label: `${field.label} (invalid email)`,
          section: section.title,
        });
      } else if (field.field_type === "PHONE" && !isValidPhone(str)) {
        fieldErrors.push({
          field_key: field.field_key,
          label: `${field.label} (invalid phone)`,
          section: section.title,
        });
      } else if (
        (field.field_type === "NUMBER" || field.field_type === "CURRENCY") &&
        Number.isNaN(Number(str.replace(/,/g, "")))
      ) {
        fieldErrors.push({
          field_key: field.field_key,
          label: `${field.label} (must be numeric)`,
          section: section.title,
        });
      }
    }
  }
  if (!fieldErrors.length) return { fieldErrors: [], errorMsg: null };
  return {
    fieldErrors,
    errorMsg: `${fieldErrors.length} required or invalid field${fieldErrors.length === 1 ? "" : "s"} highlighted below.`,
  };
}

/** Scroll a form field into view and put the cursor in it. */
function focusField(fieldKey: string) {
  // Rendering the form tab is a state change, so wait a frame for the node.
  requestAnimationFrame(() => {
    const node = document.querySelector<HTMLElement>(
      `[data-field="${CSS.escape(fieldKey)}"]`,
    );
    if (!node) return;
    node.scrollIntoView({ behavior: "smooth", block: "center" });
    node
      .querySelector<HTMLElement>("input, select, textarea")
      ?.focus({ preventScroll: true });
  });
}

const ASSIGNEE_STATUSES = new Set([
  "ACCEPTED",
  "WIP",
  "FIELD_INVESTIGATION",
  "DOCUMENTS_PENDING",
  "RIP",
  "REPORT_SUBMITTED",
]);

const STATUS_PERM_MAP: Record<string, string[]> = {
  IMPORTED: ["case.edit"],
  UNASSIGNED: ["case.assign", "case.reassign"],
  ASSIGNED: ["case.assign", "case.reassign"],
  ACCEPTED: ["case.edit"],
  WIP: ["case.edit"],
  FIELD_INVESTIGATION: ["case.edit"],
  DOCUMENTS_PENDING: ["case.edit"],
  RIP: ["case.edit"],
  REPORT_SUBMITTED: ["case.edit"],
  AWAITING_OFFICE_ASSIGNMENT: ["case.assign_office", "case.process_office", "case.edit"],
  OFFICE_PROCESSING: ["case.assign_office", "case.process_office"],
  UNDER_REVIEW: ["case.process_office", "case.review"],
  QUALITY_CHECK: ["case.review"],
  CORRECTION_REQUIRED: ["case.review"],
  VERIFIED: ["case.review"],
  REJECTED: ["case.review"],
  COMPLETED: ["case.complete"],
  CANCELLED: ["case.delete"],
};

function filterAllowedTransitions(
  allowed: string[],
  isSuperAdmin: boolean,
  isAssignee: boolean,
  isOfficeOwner: boolean,
  can: (perm: string) => boolean,
): string[] {
  if (isSuperAdmin) return allowed;
  return allowed.filter((target) => {
    if (isAssignee && ASSIGNEE_STATUSES.has(target)) return true;
    if (isOfficeOwner && (target === "UNDER_REVIEW" || target === "OFFICE_PROCESSING")) {
      return true;
    }
    const req = STATUS_PERM_MAP[target] ?? [];
    return req.some((code) => can(code));
  });
}

export default function CaseDetail() {
  const { id = "" } = useParams();
  const [searchParams, setSearchParams] = useSearchParams();
  const { user, can } = useAuth();
  const client = useQueryClient();
  const toast = useToast();
  const initialTab = searchParams.get("tab") || "overview";
  const [tab, setTab] = useState(initialTab);
  const [values, setValues] = useState<Record<string, unknown>>({});

  useEffect(() => {
    const requested = searchParams.get("tab");
    if (requested && requested !== tab) {
      setTab(requested);
    }
  }, [searchParams, tab]);

  function selectTab(next: string) {
    setTab(next);
    if (searchParams.has("tab")) {
      const nextParams = new URLSearchParams(searchParams);
      nextParams.delete("tab");
      setSearchParams(nextParams, { replace: true });
    }
  }
  const [missing, setMissing] = useState<MissingField[]>([]);
  const [dialog, setDialog] = useState<
    | "assign"
    | "status"
    | "review"
    | "note"
    | "upload"
    | "office"
    | "submit-office"
    | "visit"
    | "reopen"
    | null
  >(null);
  const [presetStatus, setPresetStatus] = useState("");

  /** Open the status dialog with one step already chosen. */
  function openStatus(target: string) {
    setPresetStatus(target);
    setDialog("status");
  }

  const detail = useQuery({
    queryKey: ["case", id],
    queryFn: () =>
      api.get<CaseDetailType>(`/cases/${id}`).then((r) => r.data),
  });

  const form = useQuery({
    queryKey: ["case-form", id],
    retry: false,
    queryFn: () => api.get<CaseForm>(`/cases/${id}/form`).then((r) => r.data),
  });

  const invalidate = () => {
    client.invalidateQueries({ queryKey: ["case", id] });
    client.invalidateQueries({ queryKey: ["case-form", id] });
    client.invalidateQueries({ queryKey: ["case-timeline", id] });
    client.invalidateQueries({ queryKey: ["cases"] });
    client.invalidateQueries({ queryKey: ["case-stages", id] });
    client.invalidateQueries({ queryKey: ["case-locked", id] });
    client.invalidateQueries({ queryKey: ["navigation"] });
  };

  const merged = useMemo(() => {
    const server = form.data?.values ?? {};
    const flat: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(server)) {
      flat[key] = entry.value_json ?? entry.value ?? "";
    }
    return { ...flat, ...values };
  }, [form.data, values]);

  const save = useMutation({
    mutationFn: (submit: boolean) =>
      api.put(`/cases/${id}/form`, { values: merged, submit }),
    onSuccess: (response, submit) => {
      const msg = (response.data as { message?: string })?.message;
      toast.success(msg || (submit ? "Report submitted for review." : "Draft saved."));
      setMissing([]);
      setValues({});
      invalidate();
    },
    onError: (error) => {
      // A long report has hundreds of fields. Rather than naming the empty
      // ones and leaving the user to hunt, mark them and scroll to the first.
      const found = missingFields(error);
      setMissing(found);
      toast.error(errorMessage(error));
      if (found.length) {
        setTab("form");
        focusField(found[0].field_key);
      }
    },
  });

  const claimOffice = useMutation({
    mutationFn: () =>
      api.post(`/cases/${id}/assign-office`, {
        office_staff_id: user?.id,
        notes: "Started office processing directly from case workspace",
      }),
    onSuccess: () => {
      toast.success("Case moved to your Office Processing desk.");
      invalidate();
    },
    onError: (e) => toast.error(errorMessage(e)),
  });

  const generate = useMutation({
    mutationFn: (format: "DOCX" | "PDF") =>
      api
        .post(`/cases/${id}/generate`, {
          output_format: format,
          force: false,
        })
        .then((r) => r.data as GeneratedDocument),
    onSuccess: async (doc) => {
      client.invalidateQueries({ queryKey: ["case-generated", id] });
      client.invalidateQueries({ queryKey: ["case", id] });
      try {
        await download(
          `/cases/${id}/generated/${doc.id}/download`,
          doc.display_name,
        );
        toast.success("Document generated and downloaded.");
      } catch (error) {
        toast.error(errorMessage(error));
      }
    },
    onError: (e) => toast.error(errorMessage(e)),
  });

  if (detail.isLoading) return <Loading />;
  if (detail.isError || !detail.data)
    return <ErrorState message={errorMessage(detail.error)} />;

  const c = detail.data;
  const canAssign = can("case.assign");
  const canReview = can("case.review");
  const canGenerate = can("document.generate");
  const canUpload = can("document.upload");
  const isAssignee = Boolean(user?.id && c.assigned_to?.id === user.id);
  const isOfficeOwner = Boolean(user?.id && c.office_staff?.id === user.id);
  const allowedForUser = filterAllowedTransitions(
    c.allowed_transitions,
    Boolean(user?.is_super_admin),
    isAssignee,
    isOfficeOwner,
    can,
  );
  const template = form.data?.template;
  const dirty = Object.keys(values).length > 0;

  function handleFormSubmit() {
    const check = validateDynamicForm(form.data, merged);
    if (check.fieldErrors.length) {
      setMissing(check.fieldErrors);
      toast.error(check.errorMsg || "Please check required fields.");
      selectTab("form");
      focusField(check.fieldErrors[0].field_key);
      return;
    }
    save.mutate(true);
  }

  return (
    <>
      <Link to={c.category === "DEATH_CLAIM" ? "/cases?category=DEATH_CLAIM" : "/cases"} className="back">
        <ArrowLeft /> Back to cases
      </Link>

      <PageHeader
        eyebrow={c.category === "DEATH_CLAIM" ? "Death claim dossier" : "Investigation dossier"}
        title={c.case_number}
        subtitle={`${c.company_name} · ${c.case_type_name}`}
        actions={
          <>
            {canGenerate && (
              <>
                <button
                  className="secondary"
                  disabled={generate.isPending}
                  onClick={() => generate.mutate("DOCX")}
                  title="Render the insurer's own Word form"
                >
                  <FileDown /> DOCX
                </button>
                <button
                  className="secondary"
                  disabled={generate.isPending}
                  onClick={() => generate.mutate("PDF")}
                >
                  <Download /> PDF
                </button>
                <button
                  className="secondary"
                  onClick={() => window.print()}
                  title="Print this case"
                >
                  Print
                </button>
              </>
            )}
            {canReview &&
              [
                "REPORT_SUBMITTED",
                "AWAITING_OFFICE_ASSIGNMENT",
                "OFFICE_PROCESSING",
                "UNDER_REVIEW",
                "QUALITY_CHECK",
              ].includes(c.status) && (
                <button className="primary" onClick={() => setDialog("review")}>
                  Review &amp; approve
                </button>
              )}
            {canReview && c.status === "UNDER_REVIEW" && (
              <button
                className="secondary"
                onClick={() => openStatus("QUALITY_CHECK")}
              >
                Quality check
              </button>
            )}
            {(can("case.process_office") || can("case.assign_office")) &&
              user?.id &&
              !c.office_staff &&
              ["REPORT_SUBMITTED", "AWAITING_OFFICE_ASSIGNMENT"].includes(
                c.status,
              ) && (
                <button
                  className="secondary"
                  disabled={claimOffice.isPending}
                  onClick={() => claimOffice.mutate()}
                >
                  <Building2 />{" "}
                  {claimOffice.isPending
                    ? "Starting…"
                    : "Start office work"}
                </button>
              )}
            {can("case.assign_office") &&
              (c.field_submitted_at || FIELD_STAGE_OVER.includes(c.status)) &&
              !["COMPLETED", "VERIFIED", "CANCELLED", "REJECTED"].includes(
                c.status,
              ) && (
                <button className="secondary" onClick={() => setDialog("office")}>
                  <Building2 />{" "}
                  {c.office_staff ? "Reassign office" : "Assign to office"}
                </button>
              )}
            {can("investigation.edit") &&
              (isAssignee || canAssign || Boolean(user?.is_super_admin)) &&
              !c.field_submitted_at &&
              !FIELD_STAGE_OVER.includes(c.status) &&
              !["IMPORTED", "UNASSIGNED"].includes(c.status) && (
                <button
                  className="secondary"
                  onClick={() => setDialog("submit-office")}
                >
                  <Send /> Submit to office
                </button>
              )}
            {can("case.process_office") && c.status === "OFFICE_PROCESSING" && (
              <button
                className="primary"
                onClick={() => openStatus("UNDER_REVIEW")}
              >
                <Send /> Send for review
              </button>
            )}
            {can("case.complete") && c.status === "VERIFIED" && (
              <button
                className="primary"
                onClick={() => openStatus("COMPLETED")}
              >
                <CheckCircle2 /> Mark completed
              </button>
            )}
            {can("case.edit") &&
              ["COMPLETED", "REJECTED", "CANCELLED"].includes(c.status) && (
                <button className="primary" onClick={() => setDialog("reopen")}>
                  <RotateCcw /> Reopen case
                </button>
              )}
            {canAssign && (
              <button className="secondary" onClick={() => setDialog("assign")}>
                <UserRoundCheck />{" "}
                {c.assigned_to ? "Reassign" : "Assign investigator"}
              </button>
            )}
          </>
        }
      />

      <div className="case-hero">
        <div>
          <span className="company-logo">{c.company_code.slice(0, 3)}</span>
          <span>
            <b>{c.life_assured_name}</b>
            <small>
              {c.policy_number ||
                c.application_number ||
                c.krn_no ||
                "No external reference"}
            </small>
          </span>
        </div>
        <button
          className="hero-status"
          onClick={() => setDialog("status")}
          title={allowedForUser.length ? "Change status" : "No status changes permitted for your role"}
          disabled={!allowedForUser.length}
        >
          <Status value={c.status} label={c.status_label} />
        </button>
        <div>
          <span>Outcome</span>
          <b>{c.outcome ? titleCase(c.outcome) : "Not set"}</b>
        </div>
        <div>
          <span>TAT</span>
          <Status value={c.tat_state} />
          <small>{c.aging_days} days aging</small>
        </div>
        <div>
          <span>Investigator</span>
          {c.assigned_to ? (
            <>
              <b>{c.assigned_to.full_name}</b>
              <Online online={c.assigned_to.is_online} />
            </>
          ) : (
            <b>Unassigned</b>
          )}
        </div>
        <div>
          <span>Office staff</span>
          {c.office_staff ? (
            <>
              <b>{c.office_staff.full_name}</b>
              <Online online={c.office_staff.is_online} />
            </>
          ) : (
            <b>
              {c.status === "AWAITING_OFFICE_ASSIGNMENT"
                ? "Awaiting assignment"
                : "Not yet"}
            </b>
          )}
        </div>
        <div>
          <span>Visit</span>
          <b>{c.visit_status_label ?? "Not started"}</b>
        </div>
      </div>

      <div className="flow-stepper" aria-label="Case progress">
        <button
          type="button"
          className={`flow-step ${["IMPORTED", "UNASSIGNED", "ASSIGNED", "ACCEPTED", "WIP", "FIELD_INVESTIGATION", "DOCUMENTS_PENDING"].includes(c.status) ? "current" : "done"}`}
          onClick={() => selectTab("overview")}
        >
          <span className="flow-step-num">1</span>
          <span>
            <b>1. Case &amp; Field</b>
            <small>{c.assigned_to ? c.assigned_to.full_name : "Ready to work"}</small>
          </span>
        </button>
        <button
          type="button"
          className={`flow-step ${tab === "form" || ["WIP", "RIP", "OFFICE_PROCESSING", "CORRECTION_REQUIRED"].includes(c.status) ? "current" : form.data && form.data.completion_percent >= 100 ? "done" : ""}`}
          onClick={() => selectTab("form")}
        >
          <span className="flow-step-num">2</span>
          <span>
            <b>2. Fill Report Form</b>
            <small>
              {form.data
                ? `${form.data.completion_percent}% complete · Click to fill`
                : "Open verification form"}
            </small>
          </span>
        </button>
        <button
          type="button"
          className={`flow-step ${["REPORT_SUBMITTED", "AWAITING_OFFICE_ASSIGNMENT", "OFFICE_PROCESSING", "UNDER_REVIEW", "QUALITY_CHECK"].includes(c.status) ? "current" : ["VERIFIED", "COMPLETED"].includes(c.status) ? "done" : ""}`}
          onClick={() => selectTab("workflow")}
        >
          <span className="flow-step-num">3</span>
          <span>
            <b>3. Review &amp; Approve</b>
            <small>{c.status_label}</small>
          </span>
        </button>
        <button
          type="button"
          className={`flow-step ${c.status === "COMPLETED" ? "done" : ""}`}
          onClick={() => selectTab("documents")}
        >
          <span className="flow-step-num">4</span>
          <span>
            <b>4. Final Report</b>
            <small>{c.status === "COMPLETED" ? "Ready to download" : "Generate Word / PDF"}</small>
          </span>
        </button>
      </div>

      {c.status === "CORRECTION_REQUIRED" && form.data?.can_edit && (
        <div className="banner warning" style={{ justifyContent: "space-between", alignItems: "center" }}>
          <div>
            <b>Action required · Returned for correction</b>
            <span>
              {form.data.correction_remark ||
                "Please update the highlighted answers in the form and resubmit."}
            </span>
          </div>
          {tab !== "form" && (
            <button type="button" className="primary small" onClick={() => selectTab("form")}>
              Open form &amp; fix
            </button>
          )}
        </div>
      )}

      {["ASSIGNED", "ACCEPTED", "WIP", "FIELD_INVESTIGATION", "DOCUMENTS_PENDING", "RIP"].includes(
        c.status,
      ) &&
        form.data?.can_edit &&
        tab !== "form" && (
          <div className="banner info" style={{ justifyContent: "space-between", alignItems: "center" }}>
            <div>
              <b>Field Desk · Form {form.data.completion_percent}% complete</b>
              <span>
                Upload evidence photos, fill the verification checklist, select outcome and submit the report.
              </span>
            </div>
            <button type="button" className="primary small" onClick={() => selectTab("form")}>
              <FileText size={14} /> Open form
            </button>
          </div>
        )}

      {["REPORT_SUBMITTED", "AWAITING_OFFICE_ASSIGNMENT"].includes(c.status) &&
        !c.office_staff &&
        (can("case.process_office") || can("case.assign_office")) && (
          <div className="banner info" style={{ justifyContent: "space-between", alignItems: "center" }}>
            <div>
              <b>Office Queue · Field stage submitted</b>
              <span>
                Claim this case onto your desk with Start office work, or assign it to a back-office processor.
              </span>
            </div>
            <div className="actions">
              {can("case.process_office") && (
                <button
                  type="button"
                  className="primary small"
                  disabled={claimOffice.isPending}
                  onClick={() => claimOffice.mutate()}
                >
                  <Building2 size={14} /> {claimOffice.isPending ? "Starting…" : "Start office work"}
                </button>
              )}
              {can("case.assign_office") && (
                <button type="button" className="secondary small" onClick={() => setDialog("office")}>
                  Assign office staff
                </button>
              )}
            </div>
          </div>
        )}

      {c.status === "OFFICE_PROCESSING" && can("case.process_office") && (
        <div className="banner info" style={{ justifyContent: "space-between", alignItems: "center" }}>
          <div>
            <b>Office Processing · With {c.office_staff?.full_name ?? "office desk"}</b>
            <span>
              Verify details in Investigation Form, preview DOCX/PDF, then send for review.
            </span>
          </div>
          <div className="actions">
            {tab !== "form" && (
              <button type="button" className="secondary small" onClick={() => selectTab("form")}>
                Review form
              </button>
            )}
            <button type="button" className="primary small" onClick={() => openStatus("UNDER_REVIEW")}>
              <Send size={14} /> Send for review
            </button>
          </div>
        </div>
      )}

      <Tabs
        tabs={[
          { key: "overview", label: "Overview" },
          { key: "imported", label: "Imported data", count: c.imported_fields.length },
          { key: "form", label: "Investigation form" },
          { key: "documents", label: "Documents", count: c.document_count },
          { key: "workflow", label: "Workflow" },
          { key: "assignment", label: "Assignment" },
          { key: "timeline", label: "Timeline" },
          { key: "notes", label: "Notes", count: c.note_count },
          ...(can("audit.view") ? [{ key: "audit", label: "Audit" }] : []),
        ]}
        active={tab}
        onChange={selectTab}
      />

      {tab === "overview" && <OverviewTab c={c} />}
      {tab === "imported" && <ImportedTab c={c} />}
      {tab === "form" && (
        <FormTab
          caseId={id}
          caseStatus={c.status}
          form={form.data}
          isLoading={form.isLoading}
          isError={form.isError}
          error={form.error}
          merged={merged}
          setValues={setValues}
          dirty={dirty}
          saving={save.isPending}
          onSave={() => save.mutate(false)}
          onSubmit={handleFormSubmit}
          templateName={template?.name}
          missing={missing}
          onJump={focusField}
          canUpload={canUpload}
          onOpenUpload={() => setDialog("upload")}
        />
      )}
      {tab === "documents" && (
        <DocumentsTab
          caseId={id}
          canUpload={canUpload}
          canDelete={can("document.delete")}
          onUpload={() => setDialog("upload")}
        />
      )}
      {tab === "workflow" && (
        <WorkflowTab
          c={c}
          onAssignOffice={() => setDialog("office")}
          onSubmitToOffice={() => setDialog("submit-office")}
          onUpdateVisit={() => setDialog("visit")}
          onOpenForm={() => selectTab("form")}
          onSendForReview={() => openStatus("UNDER_REVIEW")}
          onReviewApprove={() => setDialog("review")}
          onMarkCompleted={() => openStatus("COMPLETED")}
          onDownloadDocx={() => generate.mutate("DOCX")}
          onDownloadPdf={() => generate.mutate("PDF")}
          generating={generate.isPending}
        />
      )}
      {tab === "assignment" && <AssignmentTab caseId={id} />}
      {tab === "timeline" && <TimelineTab caseId={id} />}
      {tab === "notes" && (
        <NotesTab caseId={id} onAdd={() => setDialog("note")} />
      )}
      {tab === "audit" && <AuditTab caseId={id} />}

      <AssignDialog
        open={dialog === "assign"}
        caseId={id}
        current={c.assigned_to?.id}
        onClose={() => setDialog(null)}
        onDone={invalidate}
      />
      <StatusDialog
        open={dialog === "status"}
        caseId={id}
        allowed={allowedForUser}
        currentOutcome={c.outcome}
        preset={presetStatus}
        onClose={() => {
          setPresetStatus("");
          setDialog(null);
        }}
        onDone={invalidate}
      />
      <ReviewDialog
        open={dialog === "review"}
        caseId={id}
        currentOutcome={c.outcome}
        canComplete={can("case.complete")}
        onClose={() => setDialog(null)}
        onDone={invalidate}
      />
      <NoteDialog
        open={dialog === "note"}
        caseId={id}
        onClose={() => setDialog(null)}
        onDone={invalidate}
      />
      <EvidenceDialog
        open={dialog === "upload"}
        caseId={id}
        onClose={() => setDialog(null)}
        onDone={invalidate}
      />
      <OfficeAssignDialog
        open={dialog === "office"}
        caseId={id}
        currentStaffId={c.office_staff?.id}
        onClose={() => setDialog(null)}
        onDone={invalidate}
      />
      <SubmitToOfficeDialog
        open={dialog === "submit-office"}
        caseId={id}
        currentOutcome={c.outcome}
        completionPercent={form.data?.completion_percent}
        onClose={() => setDialog(null)}
        onDone={invalidate}
      />
      <VisitDialog
        open={dialog === "visit"}
        caseId={id}
        current={c.visit_status}
        onClose={() => setDialog(null)}
        onDone={invalidate}
      />
      <ReopenDialog
        open={dialog === "reopen"}
        caseId={id}
        currentStatus={c.status_label}
        onClose={() => setDialog(null)}
        onDone={invalidate}
      />
    </>
  );
}

/* ------------------------------------------------------------ Overview */
function OverviewTab({ c }: { c: CaseDetailType }) {
  const { can } = useAuth();
  return (
    <div className="detail-grid">
      <Card title="Case information">
        <dl className="details">
          {[
            ["KRN number", c.krn_no],
            ["Policy number", c.policy_number],
            ["Application number", c.application_number],
            ["Product", c.product_name],
            ["Sum assured", c.sum_assured],
            ["Premium", c.premium_amount],
            ["Risk commencement", fmtDate(c.risk_commencement_date)],
            ["Nominee", c.nominee_name],
            ["Nominee relation", c.nominee_relation],
            ["Priority", titleCase(c.priority)],
            ["Report status", c.report_status ? titleCase(c.report_status) : null],
          ].map(([label, value]) => (
            <div key={String(label)}>
              <dt>{label}</dt>
              <dd>{value || "—"}</dd>
            </div>
          ))}
        </dl>
      </Card>

      <Card title="Location & contact">
        <div className="location">
          <MapPin />
          <div>
            <b>
              {c.city || "Location unavailable"}
              {c.state ? `, ${c.state}` : ""}
            </b>
            <p>
              {c.address || "No address supplied"} {c.pin_code || ""}
            </p>
            <span>{c.contact_number || "No contact number"}</span>
            {c.alternate_contact && <span>Alt: {c.alternate_contact}</span>}
            {c.email_id && <span>{c.email_id}</span>}
          </div>
        </div>
      </Card>

      {can("document.upload") && (
        <Card title="Photographs">
          <PhotoUploadPanel caseId={c.id} />
        </Card>
      )}

      <Card title="Turn around time">
        <dl className="details">
          {[
            ["Received", fmtDateTime(c.received_at)],
            ["Assigned", fmtDateTime(c.assigned_at)],
            ["Started", fmtDateTime(c.started_at)],
            ["Submitted", fmtDateTime(c.submitted_at)],
            ["Verified", fmtDateTime(c.verified_at)],
            ["Completed", fmtDateTime(c.completed_at)],
            ["Due", fmtDateTime(c.due_at)],
            [
              "Days taken",
              c.tat_days_taken !== undefined && c.tat_days_taken !== null
                ? `${c.tat_days_taken} days`
                : null,
            ],
          ].map(([label, value]) => (
            <div key={String(label)}>
              <dt>{label}</dt>
              <dd>{value || "—"}</dd>
            </div>
          ))}
        </dl>
      </Card>

      {c.death_claim && (
        <Card title="Claim details" className="wide">
          <dl className="details">
            {Object.entries(c.death_claim)
              .filter(([key]) => key !== "id")
              .filter(([, value]) => value !== null && value !== "")
              .map(([key, value]) => (
                <div key={key}>
                  <dt>{titleCase(key)}</dt>
                  <dd>{String(value)}</dd>
                </div>
              ))}
          </dl>
        </Card>
      )}

      {c.outcome_reason && (
        <Card title="Conclusion" className="wide">
          <p className="wrap">{c.outcome_reason}</p>
        </Card>
      )}
    </div>
  );
}

/* ------------------------------------------------------------ Imported */
function ImportedTab({ c }: { c: CaseDetailType }) {
  if (c.imported_fields.length) return <ImportedProvenance c={c} />;
  if (!c.imported_fields.length)
    return (
      <Card>
        <Empty
          title="No bank-supplied data"
          detail="This case was created manually rather than imported from a client file."
        />
      </Card>
    );

  return null;
}

function ImportedProvenance({ c }: { c: CaseDetailType }) {
  return (
    <Card
      title="Client-supplied data"
      action={<Status value="BANK_SUPPLIED" label="Imported" />}
    >
      <p className="card-note">
        These values arrived in the daily import. The original is retained even
        after an investigator edits the field.
      </p>
      <div className="table-scroll">
        <table>
          <thead>
            <tr>
              <th>Field</th>
              <th>Current value</th>
              <th>Original from client</th>
              <th>Source column</th>
              <th>Imported</th>
            </tr>
          </thead>
          <tbody>
            {c.imported_fields.map((f) => (
              <tr key={f.field}>
                <td>
                  <b>{f.label}</b>
                </td>
                <td>{f.value || "—"}</td>
                <td className={f.was_edited ? "changed-value" : ""}>
                  {f.original_value || "—"}
                  {f.was_edited && <small>edited by staff</small>}
                </td>
                <td>
                  <code>{f.original_column || "—"}</code>
                </td>
                <td>{fmtDateTime(f.imported_at ?? undefined)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Card>
  );
}

/* ---------------------------------------------------------------- Form */
function normaliseTableRows(raw: unknown): Record<string, string>[] {
  if (Array.isArray(raw)) {
    return raw.map((item) => {
      if (item && typeof item === "object" && !Array.isArray(item)) {
        const cleanRow: Record<string, string> = {};
        for (const [k, v] of Object.entries(item)) {
          cleanRow[k] = v == null ? "" : String(v);
        }
        return cleanRow;
      }
      return {};
    });
  }
  if (typeof raw === "string" && raw.trim()) {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return normaliseTableRows(parsed);
    } catch {
      return [];
    }
  }
  return [];
}

function normaliseMultiValue(raw: unknown): string[] {
  if (Array.isArray(raw)) return raw.map((x) => String(x));
  if (typeof raw === "string" && raw.trim()) {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return parsed.map((x) => String(x));
    } catch {
      return raw
        .split(",")
        .map((x) => x.trim())
        .filter(Boolean);
    }
  }
  return [];
}

function normaliseYesNoNa(raw: unknown, opts: string[]): string {
  const s = raw == null ? "" : String(raw).trim();
  if (!s) return "";
  const hit = opts.find((o) => o.toLowerCase() === s.toLowerCase());
  return hit ?? s;
}

function EditableTableField({
  columns,
  rows,
  disabled,
  onChange,
}: {
  columns: { key: string; label: string }[];
  rows: Record<string, string>[];
  disabled: boolean;
  onChange: (next: Record<string, string>[]) => void;
}) {
  const cols = columns.length
    ? columns
    : [{ key: "item", label: "Details" }];

  const updateCell = (rowIndex: number, colKey: string, val: string) => {
    const next = rows.map((row, idx) =>
      idx === rowIndex ? { ...row, [colKey]: val } : row,
    );
    onChange(next);
  };

  const addRow = () => {
    const blank: Record<string, string> = {};
    for (const c of cols) blank[c.key] = "";
    onChange([...rows, blank]);
  };

  const removeRow = (rowIndex: number) => {
    onChange(rows.filter((_, idx) => idx !== rowIndex));
  };

  return (
    <div className="form-table-field">
      <div className="form-table-scroll">
        <table className="form-table-grid">
          <thead>
            <tr>
              {cols.map((col) => (
                <th key={col.key}>{col.label}</th>
              ))}
              {!disabled && <th style={{ width: 64 }}>Action</th>}
            </tr>
          </thead>
          <tbody>
            {rows.length ? (
              rows.map((row, rowIndex) => (
                <tr key={rowIndex}>
                  {cols.map((col) => (
                    <td key={col.key}>
                      <input
                        type="text"
                        value={row[col.key] ?? ""}
                        disabled={disabled}
                        onChange={(e) =>
                          updateCell(rowIndex, col.key, e.target.value)
                        }
                      />
                    </td>
                  ))}
                  {!disabled && (
                    <td>
                      <button
                        type="button"
                        className="icon-btn"
                        aria-label="Remove row"
                        onClick={() => removeRow(rowIndex)}
                      >
                        <Trash2 size={14} />
                      </button>
                    </td>
                  )}
                </tr>
              ))
            ) : (
              <tr>
                <td colSpan={cols.length + (disabled ? 0 : 1)}>
                  <small className="muted">No entries added yet.</small>
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      {!disabled && (
        <div className="form-table-actions">
          <small className="muted">
            {rows.length} {rows.length === 1 ? "row" : "rows"}
          </small>
          <button type="button" className="secondary small" onClick={addRow}>
            + Add row
          </button>
        </div>
      )}
    </div>
  );
}

function FormTab({
  caseId,
  caseStatus,
  form,
  isLoading,
  isError,
  error,
  merged,
  setValues,
  dirty,
  saving,
  onSave,
  onSubmit,
  templateName,
  missing = [],
  onJump,
  canUpload,
  onOpenUpload,
}: {
  caseId: string;
  caseStatus?: string;
  form?: CaseForm;
  isLoading: boolean;
  isError: boolean;
  error: unknown;
  merged: Record<string, unknown>;
  setValues: React.Dispatch<React.SetStateAction<Record<string, unknown>>>;
  dirty: boolean;
  saving: boolean;
  onSave: () => void;
  onSubmit: () => void;
  templateName?: string;
  missing?: MissingField[];
  onJump?: (fieldKey: string) => void;
  canUpload?: boolean;
  onOpenUpload?: () => void;
}) {
  const uploadedDocsQuery = useQuery({
    queryKey: ["case-documents", caseId],
    queryFn: () =>
      api.get<CaseDocument[]>(`/cases/${caseId}/documents`).then((r) => r.data),
  });
  const uploadedDocs = uploadedDocsQuery.data ?? [];

  if (isLoading) return <Loading />;
  if (isError)
    return (
      <Card>
        <ErrorState message={errorMessage(error)} />
      </Card>
    );
  if (!form) return <Card><Empty title="No form attached" /></Card>;

  const readOnly = !form.can_edit;
  const missingKeys = new Set(missing.map((m) => m.field_key));
  const submitLabel =
    caseStatus &&
    ["AWAITING_OFFICE_ASSIGNMENT", "OFFICE_PROCESSING"].includes(caseStatus)
      ? "Save & Send for Review"
      : "Save & Submit Report";

  return (
    <>
      <div className="form-banner">
        <FileText />
        <span>
          <b>{templateName || "Company investigation form"}</b>
          <small>
            Version {form.template.version} · Imported fields are marked and
            retained for audit.
          </small>
        </span>
        <span className="completion">{form.completion_percent}% complete</span>
      </div>

      {missing.length > 0 && (
        <div className="banner danger">
          <div>
            <b>
              {missing.length} required field
              {missing.length === 1 ? "" : "s"} still empty
            </b>
            <span>Click one to jump straight to it.</span>
            <div className="missing-list">
              {missing.map((item) => (
                <button
                  key={item.field_key}
                  type="button"
                  className="missing-chip"
                  onClick={() => onJump?.(item.field_key)}
                >
                  {item.label}
                  <small>{item.section}</small>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {readOnly && (
        <div className="banner warning">
          <div>
            <b>This form is read-only</b>
            <span>
              {form.locked_reason ??
                "This report can no longer be edited."}
            </span>
          </div>
        </div>
      )}

      {form.correction_remark && (
        <div className="banner warning">
          <div>
            <b>Correction requested</b>
            <span>{form.correction_remark}</span>
          </div>
        </div>
      )}

      {form.template.sections.map((section) => {
        const cleanTitle = section.title.replace(/\s*\(geo-tagged\)/gi, "").trim();
        const cleanDesc =
          section.description && /location tagging|geo/i.test(section.description)
            ? "Upload photos from your computer or select an already-uploaded photo below. Attached photos are included in the Word/PDF report."
            : section.description;
        return (
        <Card title={cleanTitle} key={section.id}>
          {cleanDesc && (
            <p className="card-note">{cleanDesc}</p>
          )}
          <div className="dynamic-form">
            {section.fields.map((field) => {
              const key = field.field_key;
              const rawValue = merged[key];
              const strValue =
                rawValue == null
                  ? ""
                  : typeof rawValue === "string"
                    ? rawValue
                    : typeof rawValue === "number" ||
                        typeof rawValue === "boolean"
                      ? String(rawValue)
                      : "";
              const disabled = readOnly || field.is_readonly;
              const change = (next: unknown) =>
                setValues((v) => ({ ...v, [key]: next }));
              const bankSupplied = field.source === "BANK_SUPPLIED";

              if (field.field_type === "HEADING") {
                return (
                  <div className="form-field-block span-2" key={field.id}>
                    <strong>{field.label}</strong>
                    {field.help_text && <small>{field.help_text}</small>}
                  </div>
                );
              }

              if (field.field_type === "TABLE") {
                const tableRows = normaliseTableRows(rawValue);
                return (
                  <div
                    className={[
                      "form-field-block",
                      "span-2",
                      missingKeys.has(key) ? "field-missing" : "",
                    ]
                      .filter(Boolean)
                      .join(" ")}
                    key={field.id}
                    data-field={key}
                  >
                    <span>
                      {field.label}
                      {field.is_required && <i> *</i>}
                    </span>
                    <EditableTableField
                      columns={field.table_columns ?? []}
                      rows={tableRows}
                      disabled={disabled}
                      onChange={change}
                    />
                    {field.help_text && <small>{field.help_text}</small>}
                  </div>
                );
              }

              if (field.field_type === "MULTI_SELECT") {
                const selectedOpts = normaliseMultiValue(rawValue);
                const opts = (field.options ?? []).map(String);
                const toggleOpt = (opt: string) => {
                  if (disabled) return;
                  const exists = selectedOpts.includes(opt);
                  change(
                    exists
                      ? selectedOpts.filter((x) => x !== opt)
                      : [...selectedOpts, opt],
                  );
                };
                return (
                  <div
                    className={[
                      "form-field-block",
                      field.col_span >= 12 ? "span-2" : "",
                      missingKeys.has(key) ? "field-missing" : "",
                    ]
                      .filter(Boolean)
                      .join(" ")}
                    key={field.id}
                    data-field={key}
                  >
                    <span>
                      {field.label}
                      {field.is_required && <i> *</i>}
                    </span>
                    <div className="form-checkbox-group">
                      {opts.map((opt) => {
                        const checked = selectedOpts.includes(opt);
                        return (
                          <button
                            key={opt}
                            type="button"
                            disabled={disabled}
                            className={`form-checkbox-pill ${checked ? "checked" : ""}`}
                            onClick={() => toggleOpt(opt)}
                          >
                            {checked ? "✓ " : ""}
                            {opt}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                );
              }

              if (field.field_type === "IMAGE") {
                const help =
                  field.help_text && !/location tagging|geo/i.test(field.help_text)
                    ? field.help_text
                    : undefined;
                return (
                  <div
                    className={[
                      "form-field-block",
                      field.col_span >= 12 ? "span-2" : "",
                      missingKeys.has(key) ? "field-missing" : "",
                    ]
                      .filter(Boolean)
                      .join(" ")}
                    key={field.id}
                    data-field={key}
                  >
                    <span>
                      {field.label}
                      {field.is_required && <i> *</i>}
                    </span>
                    <InlinePhotoField
                      caseId={caseId}
                      fieldLabel={field.label}
                      value={strValue}
                      disabled={disabled}
                      canUpload={canUpload}
                      uploadedDocs={uploadedDocs}
                      onChange={change}
                      onOpenFullUploader={onOpenUpload}
                    />
                    {help && <small>{help}</small>}
                  </div>
                );
              }

              const ynOpts = (field.options ?? []).length
                ? (field.options ?? []).map(String)
                : ["Yes", "No", "NA"];
              const selectOptions =
                field.field_type === "YES_NO_NA"
                  ? ynOpts
                  : (field.options ?? []).map(String);
              const selectValue =
                field.field_type === "YES_NO_NA"
                  ? normaliseYesNoNa(strValue, selectOptions)
                  : strValue;

              return (
                <label
                  className={[
                    field.col_span >= 12 ? "span-2" : "",
                    missingKeys.has(key) ? "field-missing" : "",
                  ]
                    .filter(Boolean)
                    .join(" ")}
                  key={field.id}
                  data-field={key}
                >
                  <span>
                    {field.label}
                    {field.is_required && <i> *</i>}
                  </span>

                  {field.field_type === "TEXTAREA" ? (
                    <TextArea
                      value={strValue}
                      onChange={change}
                      disabled={disabled}
                      rows={4}
                    />
                  ) : field.field_type === "SELECT" ||
                    field.field_type === "RADIO" ||
                    field.field_type === "YES_NO_NA" ? (
                    <SelectInput
                      value={selectValue}
                      onChange={change}
                      disabled={disabled}
                      options={selectOptions.map((o) => ({ value: o, label: o }))}
                    />
                  ) : field.field_type === "BOOLEAN" ||
                    field.field_type === "CHECKBOX" ? (
                    <Checkbox
                      checked={
                        strValue.toLowerCase() === "true" ||
                        strValue.toUpperCase() === "YES"
                      }
                      disabled={disabled}
                      onChange={(checked) => change(checked ? "Yes" : "No")}
                      label="Yes"
                    />
                  ) : (
                    <TextInput
                      type={
                        field.field_type === "DATE"
                          ? "date"
                          : field.field_type === "DATETIME"
                            ? "datetime-local"
                            : field.field_type === "TIME"
                              ? "time"
                              : field.field_type === "NUMBER" ||
                                  field.field_type === "CURRENCY"
                                ? "number"
                                : field.field_type === "EMAIL"
                                  ? "email"
                                  : field.field_type === "PHONE"
                                    ? "tel"
                                    : "text"
                      }
                      value={strValue}
                      onChange={change}
                      disabled={disabled}
                      placeholder={field.placeholder ?? undefined}
                    />
                  )}

                  {missingKeys.has(key) && (
                    <small className="field-error">Required or invalid value — please check this field.</small>
                  )}
                  {bankSupplied && (
                    <small className="badge badge-bank-supplied">
                      Supplied by the client · correct it if it is wrong
                    </small>
                  )}
                  {field.help_text && !bankSupplied && (
                    <small>{field.help_text}</small>
                  )}
                </label>
              );
            })}
          </div>
        </Card>
        );
      })}

      {!readOnly && (
        <div className="sticky-save">
          <span>
            {dirty
              ? "Unsaved changes — every edit is audit logged."
              : "All changes saved."}
          </span>
          <div className="actions">
            <button className="secondary" onClick={onSave} disabled={saving}>
              <Save /> {saving ? "Saving…" : "Save draft"}
            </button>
            <button className="primary" onClick={onSubmit} disabled={saving}>
              <Send /> {saving ? "Submitting…" : submitLabel}
            </button>
          </div>
        </div>
      )}
    </>
  );
}

/* ----------------------------------------------------------- Documents */
function DocumentsTab({
  caseId,
  canUpload,
  canDelete,
  onUpload,
}: {
  caseId: string;
  canUpload: boolean;
  canDelete: boolean;
  onUpload: () => void;
}) {
  const client = useQueryClient();
  const toast = useToast();
  const [removing, setRemoving] = useState<CaseDocument | null>(null);

  const documents = useQuery({
    queryKey: ["case-documents", caseId],
    queryFn: () =>
      api.get<CaseDocument[]>(`/cases/${caseId}/documents`).then((r) => r.data),
  });

  const generated = useQuery({
    queryKey: ["case-generated", caseId],
    queryFn: () =>
      api
        .get<GeneratedDocument[]>(`/cases/${caseId}/generated`)
        .then((r) => r.data),
  });

  const remove = useMutation({
    mutationFn: (documentId: string) =>
      api.delete(`/cases/${caseId}/documents/${documentId}`),
    onSuccess: () => {
      toast.success("Document removed.");
      client.invalidateQueries({ queryKey: ["case-documents", caseId] });
      client.invalidateQueries({ queryKey: ["case", caseId] });
      setRemoving(null);
    },
    onError: (e) => {
      toast.error(errorMessage(e));
      setRemoving(null);
    },
  });

  async function get(path: string, name: string) {
    try {
      await download(path, name);
    } catch (error) {
      toast.error(errorMessage(error));
    }
  }

  return (
    <>
      <Card
        title="Evidence"
        action={
          canUpload && (
            <button className="primary" onClick={onUpload}>
              <UploadCloud /> Upload evidence
            </button>
          )
        }
      >
        {documents.isLoading ? (
          <Loading />
        ) : documents.isError ? (
          <ErrorState message={errorMessage(documents.error)} />
        ) : !documents.data?.length ? (
          <Empty
            title="No evidence uploaded"
            detail="Upload photos, ID proofs, or supporting documents from your computer."
          />
        ) : (
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>File</th>
                  <th>Category</th>
                  <th>Size</th>
                  <th>Location</th>
                  <th>Uploaded by</th>
                  <th>When</th>
                  <th aria-label="Actions" />
                </tr>
              </thead>
              <tbody>
                {documents.data.map((d) => (
                  <tr key={d.id}>
                    <td>
                      <Paperclip className="table-icon" />
                      <b>{d.display_name}</b>
                      {d.description && <small>{d.description}</small>}
                    </td>
                    <td>
                      <Status value={d.category} />
                    </td>
                    <td>{(d.size_bytes / 1024).toFixed(0)} KB</td>
                    <td>
                      {d.geo_latitude && d.geo_longitude
                        ? `${d.geo_latitude.toFixed(4)}, ${d.geo_longitude.toFixed(4)}`
                        : "—"}
                    </td>
                    <td>{d.uploaded_by?.full_name || "—"}</td>
                    <td>{fmtDateTime(d.created_at)}</td>
                    <td className="row-actions">
                      <button
                        className="icon-button"
                        title="Download"
                        onClick={() =>
                          get(
                            `/cases/${caseId}/documents/${d.id}/download`,
                            d.display_name,
                          )
                        }
                      >
                        <Download />
                      </button>
                      {canDelete && (
                        <button
                          className="icon-button danger"
                          title="Remove"
                          onClick={() => setRemoving(d)}
                        >
                          <Trash2 />
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Card title="Generated client documents">
        {generated.isLoading ? (
          <Loading />
        ) : !generated.data?.length ? (
          <Empty
            title="Nothing generated yet"
            detail="Generate the client form once the case is verified or completed."
          />
        ) : (
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>Document</th>
                  <th>Format</th>
                  <th>Template</th>
                  <th>Rendered from</th>
                  <th>Generated by</th>
                  <th>When</th>
                  <th aria-label="Actions" />
                </tr>
              </thead>
              <tbody>
                {generated.data.map((g) => (
                  <tr key={g.id}>
                    <td>
                      <b>{g.display_name}</b>
                    </td>
                    <td>
                      <Status value={g.output_format} />
                    </td>
                    <td>
                      {g.template_name || "Built-in layout"}
                      {g.template_version && <small>v{g.template_version}</small>}
                    </td>
                    <td>
                      {g.used_client_template
                        ? "Client's own Word form"
                        : "Built-in PDF report"}
                    </td>
                    <td>{g.generated_by?.full_name || "—"}</td>
                    <td>{fmtDateTime(g.generated_at)}</td>
                    <td>
                      <button
                        className="icon-button"
                        title="Download"
                        onClick={() =>
                          get(
                            `/cases/${caseId}/generated/${g.id}/download`,
                            g.display_name,
                          )
                        }
                      >
                        <Download />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <ConfirmDialog
        open={Boolean(removing)}
        title="Remove this document?"
        message={`${removing?.display_name} will no longer appear on the case. The deletion is audit logged.`}
        confirmLabel="Remove"
        danger
        busy={remove.isPending}
        onConfirm={() => removing && remove.mutate(removing.id)}
        onClose={() => setRemoving(null)}
      />
    </>
  );
}

/* ---------------------------------------------------------- Assignment */
function AssignmentTab({ caseId }: { caseId: string }) {
  const assignments = useQuery({
    queryKey: ["case-assignments", caseId],
    queryFn: () =>
      api
        .get<AssignmentRow[]>(`/cases/${caseId}/assignments`)
        .then((r) => r.data),
  });

  const history = useQuery({
    queryKey: ["case-status-history", caseId],
    queryFn: () =>
      api
        .get<StatusHistoryRow[]>(`/cases/${caseId}/status-history`)
        .then((r) => r.data),
  });

  return (
    <>
      <Card title="Assignment history">
        {assignments.isLoading ? (
          <Loading />
        ) : !assignments.data?.length ? (
          <Empty title="Never assigned" />
        ) : (
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>Assigned to</th>
                  <th>Assigned by</th>
                  <th>Type</th>
                  <th>Priority</th>
                  <th>Due</th>
                  <th>Notes</th>
                  <th>When</th>
                </tr>
              </thead>
              <tbody>
                {assignments.data.map((a) => (
                  <tr key={a.id}>
                    <td>
                      <b>{a.assigned_to?.full_name || "—"}</b>
                    </td>
                    <td>{a.assigned_by?.full_name || "System"}</td>
                    <td>
                      <Status
                        value={a.is_reassignment ? "REASSIGNED" : "ASSIGNED"}
                      />
                    </td>
                    <td>{titleCase(a.priority)}</td>
                    <td>{fmtDate(a.due_at)}</td>
                    <td className="wrap">{a.notes || "—"}</td>
                    <td>{fmtDateTime(a.created_at)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Card title="Status history">
        {history.isLoading ? (
          <Loading />
        ) : !history.data?.length ? (
          <Empty title="No status changes" />
        ) : (
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>From</th>
                  <th>To</th>
                  <th>Changed by</th>
                  <th>Comment</th>
                  <th>When</th>
                </tr>
              </thead>
              <tbody>
                {history.data.map((h) => (
                  <tr key={h.id}>
                    <td>
                      {h.previous_status ? (
                        <Status
                          value={h.previous_status}
                          label={STATUS_LABELS[h.previous_status]}
                        />
                      ) : (
                        "—"
                      )}
                    </td>
                    <td>
                      <Status
                        value={h.new_status}
                        label={STATUS_LABELS[h.new_status]}
                      />
                    </td>
                    <td>{h.changed_by?.full_name || "System"}</td>
                    <td className="wrap">{h.comment || "—"}</td>
                    <td>{fmtDateTime(h.created_at)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </>
  );
}

/* ------------------------------------------------------------ Timeline */
function TimelineTab({ caseId }: { caseId: string }) {
  const query = useQuery({
    queryKey: ["case-timeline", caseId],
    queryFn: () =>
      api.get<TimelineEvent[]>(`/cases/${caseId}/timeline`).then((r) => r.data),
  });

  if (query.isLoading) return <Loading />;
  if (query.isError)
    return (
      <Card>
        <ErrorState message={errorMessage(query.error)} />
      </Card>
    );
  if (!query.data?.length)
    return (
      <Card>
        <Empty title="No activity yet" />
      </Card>
    );

  return (
    <Card title="Case activity">
      <ol className="timeline">
        {query.data.map((event) => (
          <li key={event.id}>
            <span className="timeline-dot" />
            <div>
              <b>{event.summary}</b>
              {event.detail && <p>{event.detail}</p>}
              <small>
                {fmtDateTime(event.occurred_at)} ·{" "}
                {event.actor_label || "System"}
              </small>
            </div>
          </li>
        ))}
      </ol>
    </Card>
  );
}

/* --------------------------------------------------------------- Notes */
function NotesTab({
  caseId,
  onAdd,
}: {
  caseId: string;
  onAdd: () => void;
}) {
  const query = useQuery({
    queryKey: ["case-notes", caseId],
    queryFn: () =>
      api.get<CaseNote[]>(`/cases/${caseId}/notes`).then((r) => r.data),
  });

  return (
    <Card
      title="Notes"
      action={
        <button className="primary" onClick={onAdd}>
          <MessageSquarePlus /> Add note
        </button>
      }
    >
      {query.isLoading ? (
        <Loading />
      ) : !query.data?.length ? (
        <Empty title="No notes yet" />
      ) : (
        <ol className="note-list">
          {query.data.map((note) => (
            <li key={note.id}>
              <header>
                <b>{note.author?.full_name || "System"}</b>
                <small>{fmtDateTime(note.created_at)}</small>
                {note.is_internal && <Status value="INTERNAL" />}
              </header>
              <p className="wrap">{note.body}</p>
            </li>
          ))}
        </ol>
      )}
    </Card>
  );
}

/* --------------------------------------------------------------- Audit */
function AuditTab({ caseId }: { caseId: string }) {
  const query = useQuery({
    queryKey: ["case-audit", caseId],
    queryFn: () =>
      api.get<AuditLog[]>(`/cases/${caseId}/audit`).then((r) => r.data),
  });

  if (query.isLoading) return <Loading />;
  if (query.isError)
    return (
      <Card>
        <ErrorState message={errorMessage(query.error)} />
      </Card>
    );

  return (
    <Card title="Audit trail">
      {!query.data?.length ? (
        <Empty title="No audit entries" />
      ) : (
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th>When</th>
                <th>Actor</th>
                <th>Action</th>
                <th>Changes</th>
                <th>IP</th>
              </tr>
            </thead>
            <tbody>
              {query.data.map((row) => (
                <tr key={row.id}>
                  <td>{fmtDateTime(row.created_at)}</td>
                  <td>{row.actor_label || "System"}</td>
                  <td>
                    <Status value={row.action} label={titleCase(row.action)} />
                  </td>
                  <td className="wrap">
                    {row.new_values
                      ? Object.entries(row.new_values)
                          .map(([k, v]) => `${titleCase(k)}: ${String(v)}`)
                          .join(" · ")
                      : row.remarks || "—"}
                  </td>
                  <td>{row.ip_address || "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}

/* ------------------------------------------------------------- Dialogs */
function AssignDialog({
  open,
  caseId,
  current,
  onClose,
  onDone,
}: {
  open: boolean;
  caseId: string;
  current?: string;
  onClose: () => void;
  onDone: () => void;
}) {
  const toast = useToast();
  const [assignee, setAssignee] = useState("");
  const [due, setDue] = useState("");
  const [priority, setPriority] = useState("");
  const [notes, setNotes] = useState("");

  useEffect(() => {
    if (open) {
      setAssignee("");
      setDue("");
      setPriority("");
      setNotes("");
    }
  }, [open]);

  const staff = useQuery({
    queryKey: ["assignable-staff", "FIELD_INVESTIGATION"],
    enabled: open,
    queryFn: () =>
      api
        .get<AssignableStaff[]>("/cases/assignable-staff", {
          params: { stage: "FIELD_INVESTIGATION" },
        })
        .then((r) => r.data),
  });

  const assign = useMutation({
    mutationFn: () =>
      api.post(`/cases/${caseId}/assign`, {
        assigned_to_id: assignee,
        due_at: due ? new Date(due).toISOString() : null,
        priority: priority || null,
        notes: notes || null,
      }),
    onSuccess: () => {
      toast.success("Case assigned.");
      onDone();
      onClose();
    },
    onError: (e) => toast.error(errorMessage(e)),
  });

  return (
    <Modal
      open={open}
      wide
      title="Assign case"
      subtitle="Eligible investigators are sorted with active and lightest workload first."
      onClose={onClose}
      footer={
        <>
          <button className="secondary" onClick={onClose}>
            Cancel
          </button>
          <button
            className="primary"
            onClick={() => assign.mutate()}
            disabled={assign.isPending || !assignee}
          >
            {assign.isPending ? "Assigning…" : "Assign case"}
          </button>
        </>
      }
    >
      {staff.isLoading ? (
        <Loading />
      ) : (
        <>
          <div className="assignee-list">
            {(staff.data ?? []).map((s) => (
              <button
                key={s.id}
                type="button"
                className={
                  assignee === s.id ? "assignee selected" : "assignee"
                }
                onClick={() => setAssignee(s.id)}
                disabled={s.id === current}
              >
                <span className="avatar small">
                  {s.full_name
                    .split(" ")
                    .map((x) => x[0])
                    .slice(0, 2)
                    .join("")}
                </span>
                <span className="assignee-main">
                  <b>{s.full_name}</b>
                  <small>{s.roles.join(", ") || s.email}</small>
                </span>
                <Online
                  online={s.is_online}
                  label={s.is_online ? "Active" : "Offline"}
                />
                <span className="assignee-load">
                  <b>{s.active_cases}</b>
                  <small>open</small>
                </span>
                {s.id === current && <Status value="CURRENT" />}
              </button>
            ))}
          </div>
          <FormGrid>
            <Field label="Due date">
              <TextInput type="date" value={due} onChange={setDue} />
            </Field>
            <Field label="Priority">
              <SelectInput
                value={priority}
                onChange={setPriority}
                placeholder="Keep current"
                options={asOptions(PRIORITIES)}
              />
            </Field>
            <Field label="Notes for the investigator" span={2}>
              <TextArea value={notes} onChange={setNotes} rows={2} />
            </Field>
          </FormGrid>
        </>
      )}
    </Modal>
  );
}

function StatusDialog({
  open,
  caseId,
  allowed,
  currentOutcome,
  preset,
  onClose,
  onDone,
}: {
  open: boolean;
  caseId: string;
  allowed: string[];
  currentOutcome?: string;
  /** Chosen for the user when a named action opened this dialog. */
  preset?: string;
  onClose: () => void;
  onDone: () => void;
}) {
  const toast = useToast();
  const [status, setStatus] = useState("");
  const [comment, setComment] = useState("");
  const [outcome, setOutcome] = useState(currentOutcome ?? "");
  const [reportStatus, setReportStatus] = useState("");

  // The dialog is mounted once and reopened, so preset and defaults sync on open.
  useEffect(() => {
    if (open) {
      setStatus(preset ?? "");
      setComment("");
      setOutcome(currentOutcome ?? "");
      setReportStatus("");
    }
  }, [open, preset, currentOutcome]);

  const needsOutcome = ["REPORT_SUBMITTED", "VERIFIED", "COMPLETED"].includes(
    status,
  );

  const change = useMutation({
    mutationFn: () =>
      api.post(`/cases/${caseId}/status`, {
        status,
        comment: comment || null,
        outcome: outcome || null,
        report_status: reportStatus || null,
      }),
    onSuccess: () => {
      toast.success("Status updated.");
      onDone();
      onClose();
    },
    onError: (e) => toast.error(errorMessage(e)),
  });

  return (
    <Modal
      open={open}
      title="Change case status"
      subtitle="Only transitions the workflow permits are listed."
      onClose={onClose}
      footer={
        <>
          <button className="secondary" onClick={onClose}>
            Cancel
          </button>
          <button
            className="primary"
            onClick={() => change.mutate()}
            disabled={
              change.isPending ||
              !status ||
              (needsOutcome && !outcome && !currentOutcome)
            }
          >
            {change.isPending ? "Updating…" : "Update status"}
          </button>
        </>
      }
    >
      <Form onSubmit={() => change.mutate()}>
        <FormGrid>
          <Field label="New status" required span={2}>
            <SelectInput
              value={status}
              onChange={setStatus}
              placeholder="Select the next status…"
              options={allowed.map((s) => ({
                value: s,
                label: STATUS_LABELS[s] ?? titleCase(s),
              }))}
            />
          </Field>
          {needsOutcome && (
            <>
              <Field
                label="Outcome"
                required
                hint="Required before a report can leave the investigator."
              >
                <SelectInput
                  value={outcome}
                  onChange={setOutcome}
                  options={asOptions(OUTCOMES)}
                />
              </Field>
              <Field label="Report status">
                <SelectInput
                  value={reportStatus}
                  onChange={setReportStatus}
                  options={[
                    { value: "INTERIM", label: "Interim" },
                    { value: "FINAL", label: "Final" },
                  ]}
                />
              </Field>
            </>
          )}
          <Field label="Comment" span={2}>
            <TextArea value={comment} onChange={setComment} rows={3} />
          </Field>
        </FormGrid>
      </Form>
    </Modal>
  );
}

function ReviewDialog({
  open,
  caseId,
  currentOutcome,
  canComplete = false,
  onClose,
  onDone,
}: {
  open: boolean;
  caseId: string;
  currentOutcome?: string | null;
  canComplete?: boolean;
  onClose: () => void;
  onDone: () => void;
}) {
  const toast = useToast();
  const [approve, setApprove] = useState(true);
  const [comment, setComment] = useState("");
  const [outcome, setOutcome] = useState(currentOutcome ?? "");
  const [completeNow, setCompleteNow] = useState(false);

  useEffect(() => {
    if (open) {
      setApprove(true);
      setComment("");
      setOutcome(currentOutcome ?? "");
      setCompleteNow(false);
    }
  }, [open, currentOutcome]);

  const review = useMutation({
    mutationFn: () =>
      api.post(`/cases/${caseId}/review`, {
        approve,
        comment: comment || null,
        outcome: outcome || null,
        complete: approve && canComplete && completeNow,
      }),
    onSuccess: (response) => {
      const msg = (response.data as { message?: string })?.message;
      toast.success(msg || (approve ? "Case approved." : "Returned for correction."));
      onDone();
      onClose();
    },
    onError: (e) => toast.error(errorMessage(e)),
  });

  return (
    <Modal
      open={open}
      title="Review submitted report"
      onClose={onClose}
      footer={
        <>
          <button className="secondary" onClick={onClose}>
            Cancel
          </button>
          <button
            className={approve ? "primary" : "danger"}
            onClick={() => review.mutate()}
            disabled={review.isPending || (!approve && !comment.trim())}
          >
            {review.isPending
              ? "Saving…"
              : approve && completeNow
                ? "Approve & complete"
                : approve
                  ? "Approve"
                  : "Return for correction"}
          </button>
        </>
      }
    >
      <Form onSubmit={() => review.mutate()}>
        <FormGrid>
          <Field label="Decision" span={2}>
            <SelectInput
              value={approve ? "approve" : "return"}
              onChange={(v) => setApprove(v === "approve")}
              allowEmpty={false}
              options={[
                { value: "approve", label: "Approve — mark verified" },
                { value: "return", label: "Return for correction" },
              ]}
            />
          </Field>
          {approve && (
            <Field label="Confirm outcome" hint="Leave blank to keep the existing outcome.">
              <SelectInput
                value={outcome}
                onChange={setOutcome}
                options={asOptions(OUTCOMES)}
              />
            </Field>
          )}
          {approve && canComplete && (
            <div style={{ gridColumn: "1 / -1" }}>
              <Checkbox
                checked={completeNow}
                onChange={setCompleteNow}
                label="Also mark Completed immediately (final closure)"
              />
            </div>
          )}
          <Field
            label={approve ? "Comment" : "Reason for correction"}
            required={!approve}
            span={2}
          >
            <TextArea value={comment} onChange={setComment} rows={3} />
          </Field>
        </FormGrid>
      </Form>
    </Modal>
  );
}

function NoteDialog({
  open,
  caseId,
  onClose,
  onDone,
}: {
  open: boolean;
  caseId: string;
  onClose: () => void;
  onDone: () => void;
}) {
  const client = useQueryClient();
  const toast = useToast();
  const [body, setBody] = useState("");
  const [internal, setInternal] = useState(false);

  const add = useMutation({
    mutationFn: () =>
      api.post(`/cases/${caseId}/notes`, { body, is_internal: internal }),
    onSuccess: () => {
      toast.success("Note added.");
      client.invalidateQueries({ queryKey: ["case-notes", caseId] });
      onDone();
      setBody("");
      onClose();
    },
    onError: (e) => toast.error(errorMessage(e)),
  });

  return (
    <Modal
      open={open}
      title="Add note"
      onClose={onClose}
      footer={
        <>
          <button className="secondary" onClick={onClose}>
            Cancel
          </button>
          <button
            className="primary"
            onClick={() => add.mutate()}
            disabled={add.isPending || !body.trim()}
          >
            {add.isPending ? "Saving…" : "Add note"}
          </button>
        </>
      }
    >
      <Form
        onSubmit={() => {
          if (!body.trim()) {
            toast.error("Please enter a note before saving.");
            return;
          }
          add.mutate();
        }}
      >
        <Field label="Note" required span={2}>
          <TextArea value={body} onChange={setBody} rows={5} />
        </Field>
        <Checkbox
          checked={internal}
          onChange={setInternal}
          label="Internal note — hidden from the investigator's timeline"
        />
      </Form>
    </Modal>
  );
}
