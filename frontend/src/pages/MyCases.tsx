import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "react-router-dom";
import {
  AlertTriangle,
  Building2,
  CheckCircle2,
  Clock3,
  Inbox,
  MapPin,
  RotateCcw,
  Send,
} from "lucide-react";
import { api, errorMessage, toParams } from "../api";
import { useAuth } from "../auth";
import {
  Card,
  Empty,
  ErrorState,
  Loading,
  PageHeader,
  Pagination,
  Status,
  fmtDate,
  num,
} from "../components";
import { Tabs, useToast } from "../ui";
import type { CaseItem, Page, Sidebar } from "../types";

type DeskTab =
  | "field"
  | "queue"
  | "office"
  | "submitted"
  | "correction"
  | "completed";

export default function MyCases() {
  const { user, can } = useAuth();
  const navigate = useNavigate();
  const client = useQueryClient();
  const toast = useToast();
  const [selectedTab, setSelectedTab] = useState<DeskTab | null>(null);
  const [page, setPage] = useState(1);

  const nav = useQuery({
    queryKey: ["navigation", "sidebar"],
    queryFn: () => api.get<Sidebar>("/navigation/sidebar").then((r) => r.data),
  });

  const desk = nav.data?.my_desk;
  const canOffice = can("case.process_office") || can("case.assign_office");
  const isOfficePrimary =
    canOffice &&
    (user?.staff_category === "BACK_OFFICE" ||
      (!user?.is_super_admin && !can("case.assign")));

  const defaultTab: DeskTab = isOfficePrimary
    ? (desk?.office_open ?? 0) > 0 || (desk?.office_queue ?? 0) === 0
      ? "office"
      : "queue"
    : (desk?.field_open ?? 0) === 0 && (desk?.office_open ?? 0) > 0
      ? "office"
      : (desk?.field_open ?? 0) === 0 &&
          canOffice &&
          (desk?.office_queue ?? 0) > 0
        ? "queue"
        : "field";

  const tab = selectedTab ?? defaultTab;

  const tabs = [
    { key: "field", label: "Field work", count: desk?.field_open ?? 0 },
    ...(canOffice
      ? [
          { key: "queue", label: "Office queue", count: desk?.office_queue ?? 0 },
          { key: "office", label: "Office processing", count: desk?.office_open ?? 0 },
        ]
      : (desk?.office_open ?? 0) > 0
        ? [{ key: "office", label: "Office processing", count: desk?.office_open ?? 0 }]
        : []),
    ...((desk?.submitted_tracking ?? 0) > 0 || user?.staff_category === "FIELD"
      ? [
          {
            key: "submitted",
            label: "Submitted by me",
            count: desk?.submitted_tracking ?? 0,
          },
        ]
      : []),
    {
      key: "correction",
      label: "Correction required",
      count: desk?.correction_required ?? 0,
    },
    { key: "completed", label: "Completed", count: desk?.completed ?? 0 },
  ];

  const scope =
    tab === "field"
      ? {
          assigned_to_id: user?.id,
          status: [
            "ASSIGNED",
            "ACCEPTED",
            "WIP",
            "FIELD_INVESTIGATION",
            "DOCUMENTS_PENDING",
            "RIP",
          ],
        }
      : tab === "queue"
        ? {
            unclaimed_office: true,
          }
        : tab === "office"
          ? {
              office_staff_id: user?.id,
              status: [
                "REPORT_SUBMITTED",
                "AWAITING_OFFICE_ASSIGNMENT",
                "OFFICE_PROCESSING",
                "UNDER_REVIEW",
                "QUALITY_CHECK",
              ],
            }
          : tab === "submitted"
            ? {
                assigned_to_id: user?.id,
                status: [
                  "REPORT_SUBMITTED",
                  "AWAITING_OFFICE_ASSIGNMENT",
                  "OFFICE_PROCESSING",
                  "UNDER_REVIEW",
                  "QUALITY_CHECK",
                ],
              }
            : tab === "correction"
              ? { my_desk: true, bucket: "correction" }
              : {
                  my_desk: true,
                  status: ["VERIFIED", "COMPLETED", "REJECTED", "CANCELLED"],
                };

  const params = toParams({ ...scope, page, page_size: 20 });
  const query = useQuery({
    queryKey: ["cases", "mine", tab, params],
    queryFn: () =>
      api.get<Page<CaseItem>>("/cases", { params }).then((r) => r.data),
  });

  const claimAndOpen = useMutation({
    mutationFn: (caseId: string) =>
      api.post(`/cases/${caseId}/assign-office`, {
        office_staff_id: user?.id,
        notes: "Claimed from Office Queue in My Cases",
      }),
    onSuccess: (_res, caseId) => {
      toast.success("Case moved to your Office Processing desk.");
      client.invalidateQueries({ queryKey: ["cases"] });
      client.invalidateQueries({ queryKey: ["navigation"] });
      navigate(`/cases/${caseId}?tab=form`);
    },
    onError: (e) => toast.error(errorMessage(e)),
  });

  const items = query.data?.items ?? [];

  function switchTab(next: DeskTab) {
    setSelectedTab(next);
    setPage(1);
  }

  return (
    <>
      <PageHeader
        eyebrow="Personal workspace"
        title="My cases"
        subtitle={
          isOfficePrimary
            ? "Claim submitted field reports, finish verification forms, and send them for final approval."
            : "Every case on your desk across field collection, office hand-off, corrections, and closure."
        }
        actions={
          can("case.view_all") && (
            <Link to="/cases" className="secondary">
              Browse all cases
            </Link>
          )
        }
      />

      <div className="pbi-kpis">
        <button
          type="button"
          className={`pbi-kpi pbi-kpi-btn ${tab === "field" ? "kpi-selected" : ""}`}
          onClick={() => switchTab("field")}
        >
          <div className="pbi-kpi-top">
            <span>Field work open</span>
            <span className="dash-kpi-ico">
              <Inbox size={16} />
            </span>
          </div>
          <strong>{num(desk?.field_open ?? 0)}</strong>
          <small>Assigned cases to inspect &amp; submit</small>
        </button>

        {canOffice && (
          <button
            type="button"
            className={`pbi-kpi purple pbi-kpi-btn ${tab === "queue" ? "kpi-selected" : ""}`}
            onClick={() => switchTab("queue")}
          >
            <div className="pbi-kpi-top">
              <span>Awaiting office claim</span>
              <span className="dash-kpi-ico">
                <Clock3 size={16} />
              </span>
            </div>
            <strong>{num(desk?.office_queue ?? 0)}</strong>
            <small>Field reports ready for office pickup</small>
          </button>
        )}

        <button
          type="button"
          className={`pbi-kpi teal pbi-kpi-btn ${tab === "office" ? "kpi-selected" : ""}`}
          onClick={() => switchTab("office")}
        >
          <div className="pbi-kpi-top">
            <span>Office processing</span>
            <span className="dash-kpi-ico">
              <Building2 size={16} />
            </span>
          </div>
          <strong>{num(desk?.office_open ?? 0)}</strong>
          <small>Reports currently on office desk</small>
        </button>

        <button
          type="button"
          className={`pbi-kpi ${desk?.correction_required ? "amber" : ""} pbi-kpi-btn ${tab === "correction" ? "kpi-selected" : ""}`}
          onClick={() => switchTab("correction")}
        >
          <div className="pbi-kpi-top">
            <span>Correction required</span>
            <span className="dash-kpi-ico">
              <AlertTriangle size={16} />
            </span>
          </div>
          <strong>{num(desk?.correction_required ?? 0)}</strong>
          <small>Returned by reviewer for updates</small>
        </button>

        <button
          type="button"
          className={`pbi-kpi green pbi-kpi-btn ${tab === "completed" ? "kpi-selected" : ""}`}
          onClick={() => switchTab("completed")}
        >
          <div className="pbi-kpi-top">
            <span>Completed &amp; closed</span>
            <span className="dash-kpi-ico">
              <CheckCircle2 size={16} />
            </span>
          </div>
          <strong>{num(desk?.completed ?? 0)}</strong>
          <small>Verified, completed or closed cases</small>
        </button>
      </div>

      <Card>
        <Tabs
          tabs={tabs}
          active={tab}
          onChange={(k) => switchTab(k as DeskTab)}
        />

        {query.isLoading ? (
          <Loading />
        ) : query.isError ? (
          <ErrorState
            message={errorMessage(query.error)}
            retry={() => query.refetch()}
          />
        ) : !items.length ? (
          <Empty
            title="Nothing here right now"
            detail={
              tab === "correction"
                ? "No case has been returned to you for correction."
                : tab === "queue"
                  ? "Every submitted field case has already been picked up."
                  : tab === "submitted"
                    ? "Cases you submit from Field work appear here while in Office / Review."
                    : "New work will appear here as soon as it reaches this stage."
            }
          />
        ) : (
          <>
            <div className="table-scroll">
              <table className="case-table">
                <thead>
                  <tr>
                    <th>Case reference</th>
                    <th>Customer / LA</th>
                    <th>Company</th>
                    <th>Status &amp; Outcome</th>
                    <th>{tab === "queue" ? "Investigator" : "Visit / Owner"}</th>
                    <th>TAT &amp; Due</th>
                    <th aria-label="Action" />
                  </tr>
                </thead>
                <tbody>
                  {items.map((c) => (
                    <tr key={c.id}>
                      <td>
                        <Link to={`/cases/${c.id}`}>
                          <b>{c.case_number}</b>
                        </Link>
                        <small>{c.case_type_name}</small>
                      </td>
                      <td>
                        <b>{c.life_assured_name}</b>
                        <small>{c.policy_number || c.krn_no || "No reference"}</small>
                      </td>
                      <td>
                        <span className="company-chip">{c.company_code}</span>
                      </td>
                      <td>
                        <Status value={c.status} label={c.status_label} />
                        {c.outcome && (
                          <div style={{ marginTop: 4 }}>
                            <Status value={c.outcome} />
                          </div>
                        )}
                      </td>
                      <td>
                        {tab === "queue" ? (
                          <span>{c.assigned_to?.full_name ?? "—"}</span>
                        ) : c.visit_status_label ? (
                          <span className="pill stage">
                            <MapPin size={12} /> {c.visit_status_label}
                          </span>
                        ) : (
                          <span className="muted">—</span>
                        )}
                      </td>
                      <td>
                        <Status value={c.tat_state} />
                        <small>
                          {c.due_at ? `Due ${fmtDate(c.due_at)} · ` : ""}
                          {c.aging_days}d aging
                        </small>
                      </td>
                      <td className="row-actions">
                        {tab === "queue" && can("case.process_office") ? (
                          <button
                            type="button"
                            className="primary small"
                            disabled={claimAndOpen.isPending}
                            onClick={() => claimAndOpen.mutate(c.id)}
                          >
                            <Building2 size={14} /> Claim &amp; open
                          </button>
                        ) : (
                          <Link
                            to={`/cases/${c.id}${["field", "office", "correction"].includes(tab) ? "?tab=form" : ""}`}
                            className="secondary small"
                          >
                            {["field", "office", "correction"].includes(tab) ? (
                              <>
                                <Send size={13} /> Open form
                              </>
                            ) : (
                              "View case"
                            )}
                          </Link>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {query.data && (
              <Pagination
                page={query.data.meta.page}
                totalPages={query.data.meta.total_pages}
                onPage={setPage}
              />
            )}
          </>
        )}
      </Card>

      <Card title="Role-by-role workflow">
        <p className="muted" style={{ marginTop: 0 }}>
          Each case moves cleanly across desks without losing its field records.
        </p>
        <div className="stage-track">
          <div className="stage-step done">
            <small>1 · Field Investigator</small>
            <b>
              <Inbox /> Collect &amp; Submit Form
            </b>
            <span>
              Fill the case form, upload field photos, record Positive / Negative / Suspicious outcome and submit to office.
            </span>
          </div>
          <div className="stage-step current">
            <small>2 · Back Office Staff</small>
            <b>
              <Building2 /> Claim, Verify &amp; Send for Review
            </b>
            <span>
              Claim submitted cases from Office Queue, verify or update report fields, download DOCX/PDF drafts, and send for review.
            </span>
          </div>
          <div className="stage-step">
            <small>3 · Reviewer / Manager</small>
            <b>
              <RotateCcw /> Approve, Return or Complete
            </b>
            <span>
              Approve &amp; close the case for client download, or return for correction back to the field/office desk.
            </span>
          </div>
        </div>
      </Card>
    </>
  );
}
