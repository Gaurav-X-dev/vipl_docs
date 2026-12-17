import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowLeft,
  Building2,
  CheckCircle2,
  Clock3,
  Download,
  Filter,
  FilterX,
  Inbox,
  Layers,
  Plus,
  Search,
  UserRoundCheck,
} from "lucide-react";
import { useEffect, useState } from "react";
import { Link, useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { api, download, errorMessage, toParams } from "../api";
import { useAuth } from "../auth";
import { isValidPhone, isValidPinCode } from "../validation";
import {
  Card,
  Empty,
  ErrorState,
  Loading,
  Online,
  PageHeader,
  Pagination,
  Status,
  fmtDate,
} from "../components";
import {
  Checkbox,
  Field,
  Form,
  FormGrid,
  SelectInput,
  TextArea,
  TextInput,
  useDebounced,
  useToast,
} from "../ui";
import {
  CASE_STATUSES,
  PRIORITIES,
  STATUS_LABELS,
  asOptions,
  titleCase,
  type AssignableStaff,
  type CaseItem,
  type CaseType,
  type Company,
  type NavCategory,
  type Page,
  type Sidebar,
  type StaffStatus,
} from "../types";
import { OfficeAssignDialog } from "../office";

const TAT_STATES = [
  { value: "IN_TAT", label: "In TAT" },
  { value: "ABOUT_TO_BREACH", label: "About to breach" },
  { value: "OUT_OF_TAT", label: "Out of TAT" },
];

/** URL segment -> case category, so /investigation is a real route. */
const PATH_CATEGORY: Record<string, string> = {
  "/investigation": "INVESTIGATION",
  "/death-claim": "DEATH_CLAIM",
};

export default function Cases() {
  const [params, setParams] = useSearchParams();
  const location = useLocation();
  const navigate = useNavigate();
  const { can } = useAuth();
  const toast = useToast();
  // The sidebar drives this page: the category comes from the path, the
  // company and status bucket from the querystring. Landing here from the
  // menu therefore needs no further filtering by hand.
  const category = PATH_CATEGORY[location.pathname] ?? params.get("category") ?? "";
  const scopedCompanyId = params.get("company_id") ?? "";
  const bucket = params.get("bucket") ?? "";
  const scopedCaseTypeId = params.get("case_type_id") ?? "";
  const urlSearch = params.get("search") ?? "";

  const [filters, setFilters] = useState({
    search: urlSearch,
    status: "",
    tat_state: "",
    company_id: "",
    case_type_id: "",
    priority: "",
    assigned_to_id: "",
    unassigned: "",
    received_from: "",
    received_to: "",
  });
  // Cases closed longer ago than the retention window drop out of the working
  // views. They are never deleted, so this brings them back when someone needs
  // to look one up.
  const [includeArchived, setIncludeArchived] = useState(false);
  const [moreFilters, setMoreFilters] = useState(false);
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<string[]>([]);
  const [dialog, setDialog] = useState<
    "create" | "bulk" | "office" | null
  >(null);
  const debouncedSearch = useDebounced(filters.search);

  useEffect(() => {
    setPage(1);
    setSelected([]);
  }, [location.pathname, scopedCompanyId, scopedCaseTypeId, bucket]);

  useEffect(() => {
    setFilters((prev) =>
      prev.search === urlSearch ? prev : { ...prev, search: urlSearch },
    );
    setPage(1);
  }, [urlSearch]);

  useEffect(() => {
    if (can("case.create") && params.get("new") === "1") {
      setDialog("create");
      const next = new URLSearchParams(params);
      next.delete("new");
      setParams(next, { replace: true });
    }
  }, [can, params, setParams]);

  const companies = useQuery({
    queryKey: ["companies", "all"],
    queryFn: () => api.get<Company[]>("/companies").then((r) => r.data),
  });
  const caseTypes = useQuery({
    queryKey: ["case-types", "all"],
    queryFn: () => api.get<CaseType[]>("/case-types").then((r) => r.data),
  });
  const staff = useQuery({
    queryKey: ["staff", "status", "all"],
    queryFn: () =>
      api
        .get<StaffStatus[]>("/staff/status", {
          params: { only_assignable: false },
        })
        .then((r) => r.data),
    enabled: can("staff.view"),
  });

  const nav = useQuery({
    queryKey: ["navigation", "sidebar"],
    queryFn: () => api.get<Sidebar>("/navigation/sidebar").then((r) => r.data),
    staleTime: 30000,
  });

  const queryParams = toParams({
    category: category || undefined,
    company_id: scopedCompanyId || filters.company_id || undefined,
    case_type_id: scopedCaseTypeId || filters.case_type_id || undefined,
    bucket: filters.status ? undefined : bucket || undefined,
    search: debouncedSearch,
    status: filters.status || undefined,
    tat_state: filters.tat_state,
    priority: filters.priority,
    assigned_to_id: filters.assigned_to_id,
    unassigned: filters.unassigned === "yes" ? true : undefined,
    received_from: filters.received_from,
    received_to: filters.received_to,
    include_archived: includeArchived || undefined,
    page,
    page_size: 20,
  });

  const query = useQuery({
    queryKey: ["cases", queryParams],
    queryFn: () =>
      api.get<Page<CaseItem>>("/cases", { params: queryParams }).then((r) => r.data),
  });

  const set = (key: keyof typeof filters, value: string) => {
    setFilters((f) => ({ ...f, [key]: value }));
    setPage(1);
    setSelected([]);
  };

  const clearFilters = () => {
    setFilters({
      search: "",
      status: "",
      tat_state: "",
      company_id: "",
      case_type_id: "",
      priority: "",
      assigned_to_id: "",
      unassigned: "",
      received_from: "",
      received_to: "",
    });
    if (params.has("search")) {
      const next = new URLSearchParams(params);
      next.delete("search");
      setParams(next, { replace: true });
    }
    setPage(1);
  };

  const activeFilters =
    Object.entries(filters).filter(([, v]) => v !== "").length +
    (includeArchived ? 1 : 0);
  const extraFilterCount = [
    filters.case_type_id,
    filters.assigned_to_id,
    filters.unassigned,
    filters.priority,
    filters.received_from,
    filters.received_to,
    includeArchived ? "1" : "",
  ].filter(Boolean).length;

  const bucketTotal = (...keys: string[]) => {
    const branches = category
      ? (nav.data?.categories ?? []).filter((b) => b.category === category)
      : (nav.data?.categories ?? []);
    return branches.reduce(
      (sum, b) =>
        sum +
        keys.reduce(
          (inner, key) =>
            inner + (b.buckets.find((bk) => bk.key === key)?.count ?? 0),
          0,
        ),
      0,
    );
  };
  const totalScopedOpen = (
    category
      ? (nav.data?.categories ?? []).filter((b) => b.category === category)
      : (nav.data?.categories ?? [])
  ).reduce((sum, b) => sum + b.open_total, 0);
  const unassignedCount = bucketTotal("unassigned");
  const officeReviewCount = bucketTotal(
    "submitted",
    "awaiting_office",
    "office",
    "review",
    "quality_check",
  );
  const completedCount = bucketTotal("completed");

  const items = query.data?.items ?? [];
  const allSelected = items.length > 0 && selected.length === items.length;

  async function exportCases(format: "xlsx" | "csv") {
    try {
      const search = new URLSearchParams(
        toParams({ ...queryParams, page: undefined, page_size: undefined, format }) as Record<string, string>,
      );
      await download(`/cases/export?${search}`, `cases.${format}`);
      toast.success("Export downloaded.");
    } catch (error) {
      toast.error(errorMessage(error));
    }
  }

  const branch: NavCategory | undefined = (nav.data?.categories ?? []).find(
    (c) => c.category === category,
  );
  const scopedCompany = branch?.companies.find((c) => c.id === scopedCompanyId);
  const scopedForm = scopedCompany?.forms.find(
    (f) => f.case_type_id === scopedCaseTypeId,
  );
  const bucketLabel =
    branch?.buckets.find((b) => b.key === bucket)?.label ?? "";

  // Same labels as the menu: the client's own file names.
  const formOptions = scopedCompany
    ? scopedCompany.forms.map((f) => ({ value: f.case_type_id, label: f.name }))
    : Array.from(
        new Map(
          (branch?.companies ?? [])
            .flatMap((c) => c.forms)
            .map((f) => [f.case_type_id, { value: f.case_type_id, label: f.name }]),
        ).values(),
      );

  const baseTitle =
    category === "DEATH_CLAIM"
      ? "Death claim cases"
      : category === "INVESTIGATION"
        ? "Investigation cases"
        : "All cases";
  // The heading mirrors the menu path the user clicked, so they can see at a
  // glance which of a company's several forms they are looking at.
  const title = scopedForm
    ? `${scopedCompany?.short_name} — ${scopedForm.name}`
    : scopedCompany
      ? `${scopedCompany.short_name} — ${category === "DEATH_CLAIM" ? "death claims" : "investigation"}`
      : baseTitle;
  const subtitle = bucketLabel && bucket !== "all"
    ? `Showing ${bucketLabel.toLowerCase()}. Filters below narrow this further.`
    : "Search, review, assign and track every case from receipt to completion.";

  if (dialog === "create") {
    return (
      <CreateCaseView
        companies={companies.data ?? []}
        caseTypes={caseTypes.data ?? []}
        onClose={() => setDialog(null)}
      />
    );
  }

  if (dialog === "bulk") {
    return (
      <BulkAssignView
        caseIds={selected}
        onClose={() => setDialog(null)}
        onDone={() => setSelected([])}
      />
    );
  }

  return (
    <>
      <PageHeader
        eyebrow={category ? titleCase(category) : "Case pipeline"}
        title={title}
        subtitle={subtitle}
        actions={
          <>
            {can("case.export") && (
              <>
                <button
                  className="secondary"
                  onClick={() => exportCases("xlsx")}
                >
                  <Download /> Excel
                </button>
                <button className="secondary" onClick={() => exportCases("csv")}>
                  CSV
                </button>
              </>
            )}
            {can("case.create") && (
              <button className="primary" onClick={() => setDialog("create")}>
                <Plus /> New case
              </button>
            )}
          </>
        }
      />

      <div className="pbi-kpis">
        <button
          type="button"
          className={`pbi-kpi pbi-kpi-btn ${!filters.unassigned && !filters.status && !filters.tat_state ? "kpi-selected" : ""}`}
          onClick={() => {
            setFilters((f) => ({ ...f, status: "", unassigned: "", tat_state: "" }));
            setPage(1);
          }}
        >
          <div className="pbi-kpi-top">
            <span>Matching / Open</span>
            <span className="dash-kpi-ico">
              <Layers size={16} />
            </span>
          </div>
          <strong>{query.data?.meta.total ?? totalScopedOpen}</strong>
          <small>{totalScopedOpen} open in current queue</small>
        </button>

        <button
          type="button"
          className={`pbi-kpi amber pbi-kpi-btn ${filters.unassigned === "yes" ? "kpi-selected" : ""}`}
          onClick={() =>
            setFilters((f) => ({
              ...f,
              unassigned: f.unassigned === "yes" ? "" : "yes",
              status: "",
            }))
          }
        >
          <div className="pbi-kpi-top">
            <span>Unassigned</span>
            <span className="dash-kpi-ico">
              <Inbox size={16} />
            </span>
          </div>
          <strong>{unassignedCount}</strong>
          <small>Ready to assign to investigator</small>
        </button>

        <button
          type="button"
          className={`pbi-kpi purple pbi-kpi-btn ${filters.status === "OFFICE_PROCESSING" ? "kpi-selected" : ""}`}
          onClick={() =>
            setFilters((f) => ({
              ...f,
              status: f.status === "OFFICE_PROCESSING" ? "" : "OFFICE_PROCESSING",
              unassigned: "",
            }))
          }
        >
          <div className="pbi-kpi-top">
            <span>Office &amp; Review</span>
            <span className="dash-kpi-ico">
              <Building2 size={16} />
            </span>
          </div>
          <strong>{officeReviewCount}</strong>
          <small>Submitted, office desk &amp; QA</small>
        </button>

        <button
          type="button"
          className={`pbi-kpi rose pbi-kpi-btn ${filters.tat_state === "OUT_OF_TAT" ? "kpi-selected" : ""}`}
          onClick={() =>
            setFilters((f) => ({
              ...f,
              tat_state: f.tat_state === "OUT_OF_TAT" ? "" : "OUT_OF_TAT",
            }))
          }
        >
          <div className="pbi-kpi-top">
            <span>TAT &amp; Completed</span>
            <span className="dash-kpi-ico">
              {filters.tat_state === "OUT_OF_TAT" ? (
                <Clock3 size={16} />
              ) : (
                <CheckCircle2 size={16} />
              )}
            </span>
          </div>
          <strong>{completedCount}</strong>
          <small>Closed · Click to toggle Out of TAT</small>
        </button>
      </div>

      <Card>
        <div className="filters-bar">
          <div className="filters-primary">
            <div className="search">
              <Search />
              <input
                placeholder="Search case no, KRN, policy, name, company or phone…"
                value={filters.search}
                onChange={(e) => set("search", e.target.value)}
              />
            </div>
            <SelectInput
              value={filters.status}
              onChange={(v) => set("status", v)}
              placeholder="All statuses"
              options={CASE_STATUSES.map((s) => ({
                value: s,
                label: STATUS_LABELS[s],
              }))}
            />
            <SelectInput
              value={scopedCompanyId || filters.company_id}
              onChange={(v) => {
                if (scopedCompanyId || scopedCaseTypeId || bucket) {
                  const next = new URLSearchParams(params);
                  if (v) next.set("company_id", v);
                  else next.delete("company_id");
                  navigate({ search: next.toString() ? `?${next}` : "" });
                }
                set("company_id", v);
              }}
              placeholder="All companies"
              options={(companies.data ?? []).map((c) => ({
                value: c.id,
                label: c.short_name,
              }))}
            />
            <SelectInput
              value={filters.tat_state}
              onChange={(v) => set("tat_state", v)}
              placeholder="Any TAT"
              options={TAT_STATES}
            />
            <button
              type="button"
              className="secondary"
              onClick={() => setMoreFilters((m) => !m)}
            >
              <Filter size={15} />
              {moreFilters || extraFilterCount > 0 ? "Fewer filters" : "More filters"}
              {extraFilterCount > 0 && ` (${extraFilterCount})`}
            </button>
            {activeFilters > 0 && (
              <button
                type="button"
                className="secondary"
                onClick={() => {
                  setIncludeArchived(false);
                  clearFilters();
                }}
              >
                <FilterX size={15} /> Clear ({activeFilters})
              </button>
            )}
          </div>

          {(moreFilters || extraFilterCount > 0) && (
            <div className="filters-extra">
              <SelectInput
                value={scopedCaseTypeId || filters.case_type_id}
                onChange={(v) => {
                  if (scopedCaseTypeId || scopedCompanyId || bucket) {
                    const next = new URLSearchParams(params);
                    if (v) next.set("case_type_id", v);
                    else next.delete("case_type_id");
                    navigate({ search: next.toString() ? `?${next}` : "" });
                  }
                  set("case_type_id", v);
                }}
                placeholder="All forms"
                options={formOptions}
              />
              <SelectInput
                value={filters.assigned_to_id}
                onChange={(v) => set("assigned_to_id", v)}
                placeholder="Any investigator"
                options={(staff.data ?? []).map((s) => ({
                  value: s.id,
                  label: s.full_name,
                }))}
              />
              <SelectInput
                value={filters.unassigned}
                onChange={(v) => set("unassigned", v)}
                placeholder="Assigned or not"
                options={[{ value: "yes", label: "Unassigned only" }]}
              />
              <SelectInput
                value={filters.priority}
                onChange={(v) => set("priority", v)}
                placeholder="Any priority"
                options={asOptions(PRIORITIES)}
              />
              <Field label="Received from">
                <TextInput
                  type="date"
                  value={filters.received_from}
                  onChange={(v) => set("received_from", v)}
                />
              </Field>
              <Field label="Received to">
                <TextInput
                  type="date"
                  value={filters.received_to}
                  onChange={(v) => set("received_to", v)}
                />
              </Field>
              <Checkbox
                checked={includeArchived}
                onChange={(next) => {
                  setIncludeArchived(next);
                  setPage(1);
                }}
                label="Include archived"
              />
            </div>
          )}
        </div>

        {selected.length > 0 && can("case.assign") && (
          <div className="bulk-bar">
            <span>
              <b>{selected.length}</b> case{selected.length > 1 ? "s" : ""}{" "}
              selected
            </span>
            <button className="primary" onClick={() => setDialog("bulk")}>
              <UserRoundCheck /> Assign investigator
            </button>
            {can("case.assign_office") && (
              <button className="secondary" onClick={() => setDialog("office")}>
                <Building2 /> Assign to office
              </button>
            )}
            <button className="secondary" onClick={() => setSelected([])}>
              Clear selection
            </button>
          </div>
        )}

        {query.isLoading ? (
          <Loading />
        ) : query.isError ? (
          <ErrorState
            message={errorMessage(query.error)}
            retry={() => query.refetch()}
          />
        ) : !items.length ? (
          <Empty
            title="No cases match these filters"
            detail="Adjust the filters, or import the daily file to create cases."
          />
        ) : (
          <>
            <div className="table-scroll">
              <table className="case-table">
                <thead>
                  <tr>
                    {can("case.assign") && (
                      <th className="tick">
                        <input
                          type="checkbox"
                          checked={allSelected}
                          aria-label="Select all on this page"
                          onChange={(e) =>
                            setSelected(
                              e.target.checked ? items.map((c) => c.id) : [],
                            )
                          }
                        />
                      </th>
                    )}
                    <th>Case reference</th>
                    <th>Customer / LA</th>
                    <th>Insurer</th>
                    <th>Status &amp; Verdict</th>
                    <th>Assigned desk</th>
                    <th>TAT &amp; Received</th>
                  </tr>
                </thead>
                <tbody>
                  {items.map((c) => (
                    <tr key={c.id}>
                      {can("case.assign") && (
                        <td className="tick">
                          <input
                            type="checkbox"
                            checked={selected.includes(c.id)}
                            aria-label={`Select ${c.case_number}`}
                            onChange={(e) =>
                              setSelected((list) =>
                                e.target.checked
                                  ? [...list, c.id]
                                  : list.filter((x) => x !== c.id),
                              )
                            }
                          />
                        </td>
                      )}
                      <td>
                        <Link to={`/cases/${c.id}`}>
                          <b>{c.case_number}</b>
                        </Link>
                        <small>{c.case_type_name}</small>
                      </td>
                      <td>
                        <b>{c.life_assured_name}</b>
                        <small>
                          {c.policy_number || c.krn_no || "No reference"}
                        </small>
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
                        <div className="desk-pair">
                          {c.assigned_to ? (
                            <div className="desk-line">
                              <span className="desk-role-tag">Field</span>
                              <span>{c.assigned_to.full_name}</span>
                              <Online online={c.assigned_to.is_online} label="" />
                            </div>
                          ) : (
                            <span className="muted">Unassigned</span>
                          )}
                          {c.office_staff ? (
                            <div className="desk-line">
                              <span className="desk-role-tag office">Office</span>
                              <span>{c.office_staff.full_name}</span>
                              <Online online={c.office_staff.is_online} label="" />
                            </div>
                          ) : c.status === "AWAITING_OFFICE_ASSIGNMENT" ? (
                            <span className="pill lock">Awaiting office</span>
                          ) : null}
                        </div>
                      </td>
                      <td>
                        <Status value={c.tat_state} />
                        <small>
                          {fmtDate(c.received_at)} · {c.aging_days}d aging
                        </small>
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

      <OfficeAssignDialog
        open={dialog === "office"}
        caseIds={selected}
        onClose={() => setDialog(null)}
        onDone={() => setSelected([])}
      />
    </>
  );
}

/* ------------------------------------------------------------------ */
function CreateCaseView({
  companies,
  caseTypes,
  onClose,
}: {
  companies: Company[];
  caseTypes: CaseType[];
  onClose: () => void;
}) {
  const client = useQueryClient();
  const toast = useToast();
  const [form, setForm] = useState({
    company_id: "",
    case_type_id: "",
    life_assured_name: "",
    policy_number: "",
    application_number: "",
    krn_no: "",
    contact_number: "",
    address: "",
    city: "",
    state: "",
    pin_code: "",
    priority: "NORMAL",
    received_at: new Date().toISOString().slice(0, 10),
  });

  const [errors, setErrors] = useState<Record<string, string>>({});

  const create = useMutation({
    mutationFn: () =>
      api
        .post("/cases", {
          ...form,
          received_at: form.received_at
            ? new Date(form.received_at).toISOString()
            : null,
          policy_number: form.policy_number || null,
          application_number: form.application_number || null,
          krn_no: form.krn_no || null,
          contact_number: form.contact_number || null,
          address: form.address || null,
          city: form.city || null,
          state: form.state || null,
          pin_code: form.pin_code || null,
        })
        .then((r) => r.data as { case_number: string }),
    onSuccess: (data) => {
      toast.success(`Case ${data.case_number} created.`);
      client.invalidateQueries({ queryKey: ["cases"] });
      onClose();
    },
    onError: (e) => toast.error(errorMessage(e)),
  });

  const set = (key: keyof typeof form, value: string) => {
    setForm((f) => ({ ...f, [key]: value }));
    setErrors((e) => (e[key] ? { ...e, [key]: "" } : e));
  };

  function submitCase() {
    const next: Record<string, string> = {};
    if (!form.company_id) next.company_id = "Select a company.";
    if (!form.case_type_id) next.case_type_id = "Select a case type.";
    if (form.life_assured_name.trim().length < 2)
      next.life_assured_name = "Enter at least 2 characters.";
    if (!isValidPhone(form.contact_number))
      next.contact_number = "Enter a valid 10-15 digit phone number.";
    if (!isValidPinCode(form.pin_code))
      next.pin_code = "PIN code must be 6 digits.";
    setErrors(next);
    if (Object.keys(next).length) {
      toast.error("Please fix the highlighted fields before creating the case.");
      return;
    }
    create.mutate();
  }

  return (
    <>
      <button type="button" className="back" onClick={onClose}>
        <ArrowLeft /> Back to cases
      </button>
      <PageHeader
        title="Create case manually"
        subtitle="Most cases arrive through the daily import; use this for one-off assignments."
        actions={
          <>
            <button type="button" className="secondary" onClick={onClose}>
              Cancel
            </button>
            <button
              type="button"
              className="primary"
              onClick={submitCase}
              disabled={create.isPending}
            >
              {create.isPending ? "Creating…" : "Create case"}
            </button>
          </>
        }
      />
      <Form onSubmit={submitCase}>
        <Card title="Case & Subject Information">
          <FormGrid>
            <Field label="Company" required error={errors.company_id}>
              <SelectInput
                value={form.company_id}
                onChange={(v) => set("company_id", v)}
                options={companies.map((c) => ({
                  value: c.id,
                  label: c.short_name,
                }))}
              />
            </Field>
            <Field label="Case type" required error={errors.case_type_id}>
              <SelectInput
                value={form.case_type_id}
                onChange={(v) => set("case_type_id", v)}
                options={caseTypes.map((t) => ({
                  value: t.id,
                  label: `${t.name} (${titleCase(t.category)})`,
                }))}
              />
            </Field>
            <Field label="Life assured name" required error={errors.life_assured_name} span={2}>
              <TextInput
                value={form.life_assured_name}
                onChange={(v) => set("life_assured_name", v)}
              />
            </Field>
            <Field label="Policy number">
              <TextInput
                value={form.policy_number}
                onChange={(v) => set("policy_number", v)}
              />
            </Field>
            <Field label="Application number">
              <TextInput
                value={form.application_number}
                onChange={(v) => set("application_number", v)}
              />
            </Field>
            <Field label="KRN">
              <TextInput value={form.krn_no} onChange={(v) => set("krn_no", v)} />
            </Field>
            <Field label="Contact number" error={errors.contact_number}>
              <TextInput
                value={form.contact_number}
                onChange={(v) => set("contact_number", v)}
                placeholder="10-digit mobile number"
              />
            </Field>
          </FormGrid>
        </Card>

        <Card title="Location, Priority & Receipt">
          <FormGrid>
            <Field label="Address" span={2}>
              <TextArea
                value={form.address}
                onChange={(v) => set("address", v)}
                rows={2}
              />
            </Field>
            <Field label="City">
              <TextInput value={form.city} onChange={(v) => set("city", v)} />
            </Field>
            <Field label="State">
              <TextInput value={form.state} onChange={(v) => set("state", v)} />
            </Field>
            <Field label="PIN code" error={errors.pin_code}>
              <TextInput
                value={form.pin_code}
                onChange={(v) => set("pin_code", v)}
                placeholder="6-digit PIN"
              />
            </Field>
            <Field label="Priority">
              <SelectInput
                value={form.priority}
                onChange={(v) => set("priority", v)}
                options={asOptions(PRIORITIES)}
                allowEmpty={false}
              />
            </Field>
            <Field label="Received date">
              <TextInput
                type="date"
                value={form.received_at}
                onChange={(v) => set("received_at", v)}
              />
            </Field>
          </FormGrid>
        </Card>
      </Form>
    </>
  );
}

function BulkAssignView({
  caseIds,
  onClose,
  onDone,
}: {
  caseIds: string[];
  onClose: () => void;
  onDone: () => void;
}) {
  const client = useQueryClient();
  const toast = useToast();
  const [assignee, setAssignee] = useState("");
  const [notes, setNotes] = useState("");

  const staff = useQuery({
    queryKey: ["assignable-staff", "FIELD_INVESTIGATION"],
    queryFn: () =>
      api
        .get<AssignableStaff[]>("/cases/assignable-staff", {
          params: { stage: "FIELD_INVESTIGATION" },
        })
        .then((r) => r.data),
  });

  const assign = useMutation({
    mutationFn: () =>
      api
        .post("/cases/bulk-assign", {
          case_ids: caseIds,
          assigned_to_id: assignee,
          notes: notes || null,
        })
        .then((r) => r.data as { message: string; detail?: string }),
    onSuccess: (data) => {
      toast.success(data.message);
      if (data.detail) toast.info(data.detail);
      client.invalidateQueries({ queryKey: ["cases"] });
      onDone();
      onClose();
    },
    onError: (e) => toast.error(errorMessage(e)),
  });

  return (
    <>
      <button type="button" className="back" onClick={onClose}>
        <ArrowLeft /> Back to cases
      </button>
      <PageHeader
        title={`Assign ${caseIds.length} case${caseIds.length > 1 ? "s" : ""}`}
        subtitle="Eligible investigators are sorted with online and lightest workload first."
        actions={
          <>
            <button type="button" className="secondary" onClick={onClose}>
              Cancel
            </button>
            <button
              type="button"
              className="primary"
              onClick={() => assign.mutate()}
              disabled={assign.isPending || !assignee}
            >
              {assign.isPending ? "Assigning…" : "Assign all"}
            </button>
          </>
        }
      />
      <Card title="Select Field Investigator">
        <Form onSubmit={() => assign.mutate()}>
          <FormGrid>
            <Field label="Investigator" required span={2}>
              <SelectInput
                value={assignee}
                onChange={setAssignee}
                placeholder="Select an investigator…"
                options={(staff.data ?? []).map((s) => ({
                  value: s.id,
                  label: `${s.full_name} — ${s.is_online ? "Active" : "Offline"}, ${s.active_cases} open`,
                }))}
              />
            </Field>
            <Field label="Notes" span={2}>
              <TextArea value={notes} onChange={setNotes} rows={3} />
            </Field>
          </FormGrid>
        </Form>
      </Card>
    </>
  );
}
