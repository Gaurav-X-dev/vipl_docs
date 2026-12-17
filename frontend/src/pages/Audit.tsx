import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, ChevronRight, Code2, FilterX, Search, ShieldCheck } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router-dom";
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
  fmtDateTime,
} from "../components";
import {
  Field,
  PermissionDenied,
  SelectInput,
  TextInput,
  useDebounced,
} from "../ui";
import { titleCase, type AuditLog, type Dict, type Page } from "../types";

const ACTIONS = [
  "LOGIN",
  "LOGIN_FAILED",
  "LOGOUT",
  "PASSWORD_CHANGED",
  "CASE_CREATED",
  "CASE_IMPORTED",
  "CASE_UPDATED",
  "CASE_ASSIGNED",
  "CASE_REASSIGNED",
  "CASE_SUBMITTED_TO_OFFICE",
  "CASE_OFFICE_ASSIGNED",
  "CASE_OFFICE_REASSIGNED",
  "CASE_STATUS_CHANGED",
  "CASE_DELETED",
  "LOCKED_FIELD_EDITED",
  "FIELD_UNLOCKED",
  "FIELD_RELOCKED",
  "FORM_UPDATED",
  "FORM_SUBMITTED",
  "DOCUMENT_UPLOADED",
  "DOCUMENT_DELETED",
  "DOCUMENT_GENERATED",
  "IMPORT_CREATED",
  "IMPORT_COMMITTED",
  "IMPORT_ROLLED_BACK",
  "STAFF_CREATED",
  "STAFF_UPDATED",
  "STAFF_ENABLED",
  "STAFF_DISABLED",
  "ROLE_CHANGED",
  "PERMISSION_CHANGED",
  "SETTINGS_CHANGED",
  "COMPANY_CHANGED",
  "TEMPLATE_CHANGED",
  "EXPORT_RUN",
  "DATA_PURGED",
];

const EMPTY_FILTERS = {
  action: "",
  module: "",
  date_from: "",
  date_to: "",
  search: "",
};

function entityRoute(row: Pick<AuditLog, "entity_type" | "entity_id">): string | null {
  if (!row.entity_id || !row.entity_type) return null;
  if (row.entity_type === "Case") return `/cases/${row.entity_id}`;
  if (row.entity_type === "Employee") return `/staff/${row.entity_id}`;
  return null;
}

function prettyEntityType(value?: string): string {
  if (!value) return "";
  const map: Record<string, string> = {
    Case: "Case",
    Employee: "Staff Member",
    User: "User Account",
    Role: "Role",
    CaseDocument: "Document",
    ImportBatch: "Import Batch",
    SystemSetting: "Settings",
  };
  return map[value] ?? value.replace(/([a-z])([A-Z])/g, "$1 $2");
}

function formatDiffValue(val: unknown): string {
  if (val === null || val === undefined || val === "") return "—";
  if (typeof val === "boolean") return val ? "Yes" : "No";
  if (Array.isArray(val)) {
    if (!val.length) return "None";
    return val.map((item) => (typeof item === "string" ? item : JSON.stringify(item))).join(", ");
  }
  if (typeof val === "object") return JSON.stringify(val);
  return String(val);
}

interface DiffEntry {
  key: string;
  before: string;
  after: string;
  changed: boolean;
}

function buildDiffRows(oldVal?: Dict, newVal?: Dict): DiffEntry[] {
  const oldObj = oldVal ?? {};
  const newObj = newVal ?? {};
  const keys = Array.from(new Set([...Object.keys(oldObj), ...Object.keys(newObj)]));
  return keys.map((key) => {
    const before = formatDiffValue(oldObj[key]);
    const after = formatDiffValue(newObj[key]);
    return { key, before, after, changed: before !== after };
  });
}

export default function Audit() {
  return <AuditPanel />;
}

export function AuditPanel({ embedded = false }: { embedded?: boolean } = {}) {
  const { can } = useAuth();
  const [filters, setFilters] = useState(EMPTY_FILTERS);
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<AuditLog | null>(null);
  const [showRawJson, setShowRawJson] = useState(false);
  const debouncedSearch = useDebounced(filters.search);

  const modules = useQuery({
    queryKey: ["audit", "modules"],
    queryFn: () => api.get<string[]>("/audit-logs/modules").then((r) => r.data),
    enabled: can("audit.view"),
  });

  const query = useQuery({
    queryKey: ["audit", filters.action, filters.module, filters.date_from, filters.date_to, debouncedSearch, page],
    enabled: can("audit.view"),
    queryFn: () =>
      api
        .get<Page<AuditLog>>("/audit-logs", {
          params: toParams({
            action: filters.action,
            module: filters.module,
            date_from: filters.date_from,
            date_to: filters.date_to,
            search: debouncedSearch,
            page,
            page_size: 30,
          }),
        })
        .then((r) => r.data),
  });

  if (!can("audit.view")) return <PermissionDenied what="audit logs" />;

  const set = (key: keyof typeof filters, value: string) => {
    setFilters((f) => ({ ...f, [key]: value }));
    setPage(1);
  };

  const activeFilterCount = Object.values(filters).filter(Boolean).length;
  const diffRows = selected ? buildDiffRows(selected.old_values, selected.new_values) : [];
  const selectedLink = selected ? entityRoute(selected) : null;

  if (selected) {
    return (
      <>
        <button
          type="button"
          className="back"
          onClick={() => {
            setSelected(null);
            setShowRawJson(false);
          }}
        >
          <ArrowLeft /> Back to audit log
        </button>
        <PageHeader
          title={titleCase(selected.action)}
          subtitle={`${selected.actor_label || "System"} · ${fmtDateTime(selected.created_at)}`}
        />
        <Card title="Audit Record Summary">
          <div className="audit-detail">
            <dl className="details">
              <div>
                <dt>Module</dt>
                <dd>{titleCase(selected.module)}</dd>
              </div>
              <div>
                <dt>Record</dt>
                <dd>
                  {selectedLink ? (
                    <Link
                      className="table-link"
                      to={selectedLink}
                      onClick={() => setSelected(null)}
                    >
                      {selected.entity_label || prettyEntityType(selected.entity_type)}
                    </Link>
                  ) : (
                    selected.entity_label || "—"
                  )}
                  {selected.entity_type ? ` (${prettyEntityType(selected.entity_type)})` : ""}
                </dd>
              </div>
              <div>
                <dt>Recorded at</dt>
                <dd>{fmtDateTime(selected.created_at)}</dd>
              </div>
              <div>
                <dt>IP address</dt>
                <dd>{selected.ip_address || "—"}</dd>
              </div>
            </dl>
            {selected.remarks && (
              <p className="audit-remark">{selected.remarks}</p>
            )}
          </div>
        </Card>

        <Card
          title="Recorded Changes"
          action={
            diffRows.length > 0 && (
              <button
                type="button"
                className="text-link audit-json-toggle"
                onClick={() => setShowRawJson((v) => !v)}
              >
                <Code2 /> {showRawJson ? "Show field table" : "Show raw JSON"}
              </button>
            )
          }
        >
          {diffRows.length > 0 ? (
            !showRawJson ? (
              <div className="table-scroll">
                <table className="diff-table">
                  <thead>
                    <tr>
                      <th>Field</th>
                      <th>Before</th>
                      <th>After</th>
                    </tr>
                  </thead>
                  <tbody>
                    {diffRows.map((entry) => (
                      <tr
                        key={entry.key}
                        className={entry.changed ? "diff-row-changed" : undefined}
                      >
                        <th>{titleCase(entry.key)}</th>
                        <td className="diff-old">{entry.before}</td>
                        <td className="diff-new">{entry.after}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="diff-grid">
                <div>
                  <h4>Before</h4>
                  <pre>
                    {selected.old_values
                      ? JSON.stringify(selected.old_values, null, 2)
                      : "—"}
                  </pre>
                </div>
                <div>
                  <h4>After</h4>
                  <pre>
                    {selected.new_values
                      ? JSON.stringify(selected.new_values, null, 2)
                      : "—"}
                  </pre>
                </div>
              </div>
            )
          ) : (
            <p className="audit-empty-diff">No field-level changes captured for this event.</p>
          )}
          <p className="audit-footnote" style={{ marginTop: 14 }}>
            <ShieldCheck /> Passwords, tokens and session secrets are stripped
            before an entry is written.
          </p>
        </Card>
      </>
    );
  }

  return (
    <>
      {!embedded && (
        <PageHeader
          title="Audit log"
          subtitle="Compliance trail for logins, case assignments, submissions, staff updates and role changes."
          actions={
            query.data ? (
              <span className="pill-meta">{query.data.meta.total} entries</span>
            ) : undefined
          }
        />
      )}

      <Card>
        <div className="filters">
          <div className="search">
            <Search />
            <input
              placeholder="Search case, person, module or remark…"
              value={filters.search}
              onChange={(e) => set("search", e.target.value)}
            />
          </div>
          <Field label="Action">
            <SelectInput
              value={filters.action}
              onChange={(v) => set("action", v)}
              placeholder="All actions"
              options={ACTIONS.map((a) => ({ value: a, label: titleCase(a) }))}
            />
          </Field>
          <Field label="Module">
            <SelectInput
              value={filters.module}
              onChange={(v) => set("module", v)}
              placeholder="All modules"
              options={(modules.data ?? []).map((m) => ({
                value: m,
                label: titleCase(m),
              }))}
            />
          </Field>
          <Field label="From">
            <TextInput
              type="date"
              value={filters.date_from}
              onChange={(v) => set("date_from", v)}
            />
          </Field>
          <Field label="To">
            <TextInput
              type="date"
              value={filters.date_to}
              onChange={(v) => set("date_to", v)}
            />
          </Field>
          {activeFilterCount > 0 && (
            <button
              type="button"
              className="secondary"
              onClick={() => {
                setFilters(EMPTY_FILTERS);
                setPage(1);
              }}
            >
              <FilterX /> Clear ({activeFilterCount})
            </button>
          )}
        </div>

        {query.isLoading ? (
          <Loading />
        ) : query.isError ? (
          <ErrorState
            message={errorMessage(query.error)}
            retry={() => query.refetch()}
          />
        ) : !query.data?.items.length ? (
          <Empty
            title="No audit entries"
            detail="Nothing matches these filters. Clear filters to view all audit events."
          />
        ) : (
          <>
            <div className="table-scroll">
              <table>
                <thead>
                  <tr>
                    <th>When</th>
                    <th>Actor</th>
                    <th>Action</th>
                    <th>Module</th>
                    <th>Record</th>
                    <th>Remarks</th>
                    <th aria-label="Details" />
                  </tr>
                </thead>
                <tbody>
                  {query.data.items.map((row) => {
                    const link = entityRoute(row);
                    return (
                      <tr key={row.id}>
                        <td>{fmtDateTime(row.created_at)}</td>
                        <td>
                          <b>{row.actor_label || "System"}</b>
                          {row.ip_address && <small>{row.ip_address}</small>}
                        </td>
                        <td>
                          <Status value={row.action} label={titleCase(row.action)} />
                        </td>
                        <td>{titleCase(row.module)}</td>
                        <td>
                          {link ? (
                            <Link className="table-link" to={link}>
                              {row.entity_label || prettyEntityType(row.entity_type)}
                            </Link>
                          ) : (
                            row.entity_label || prettyEntityType(row.entity_type) || "—"
                          )}
                          {row.entity_type && row.entity_label && (
                            <small>{prettyEntityType(row.entity_type)}</small>
                          )}
                        </td>
                        <td className="wrap">{row.remarks || "—"}</td>
                        <td>
                          <button
                            className="icon-button"
                            title="View change detail"
                            onClick={() => {
                              setSelected(row);
                              setShowRawJson(false);
                            }}
                          >
                            <ChevronRight />
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <Pagination
              page={query.data.meta.page}
              totalPages={query.data.meta.total_pages}
              onPage={setPage}
            />
          </>
        )}
      </Card>
    </>
  );
}
