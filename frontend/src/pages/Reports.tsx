import { useQuery } from "@tanstack/react-query";
import {
  AlertTriangle,
  BriefcaseBusiness,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  FilterX,
  ShieldCheck,
} from "lucide-react";
import { useState } from "react";
import { Link } from "react-router-dom";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { api, download, errorMessage, toParams } from "../api";
import { useAuth } from "../auth";
import {
  Card,
  Empty,
  ErrorState,
  Loading,
  Online,
  PageHeader,
  Status,
  fmtDateTime,
  num,
} from "../components";
import {
  PermissionDenied,
  Tabs,
  useToast,
} from "../ui";
import type {
  CaseType,
  Company,
  CompanyPerformance,
  DistributionItem,
  ImportReportRow,
  StaffPerformance,
} from "../types";

const daysAgo = (n: number) =>
  new Date(Date.now() - n * 86400000).toISOString().slice(0, 10);
const today = () => new Date().toISOString().slice(0, 10);

const STATUS_BAR_COLORS: Record<string, string> = {
  imported: "#64748b",
  unassigned: "#f2b84b",
  assigned: "#4b63c2",
  in_progress: "#3d52a8",
  documents_pending: "#b4690e",
  report_in_progress: "#5570d1",
  pending_approval: "#7c3aed",
  completed: "#0f7b57",
  verified: "#0f7b57",
  correction_required: "#d97706",
  rejected: "#b03b34",
  cancelled: "#94a3b8",
};

const VERDICT_PALETTE = [
  { key: "positive", label: "Positive", color: "#0f7b57" },
  { key: "negative", label: "Negative", color: "#b03b34" },
  { key: "suspicious", label: "Suspicious", color: "#f2b84b" },
] as const;

type Preset = "all" | "7" | "30" | "90";

export default function Reports() {
  const { can } = useAuth();
  const toast = useToast();
  const [tab, setTab] = useState("cases");
  const [preset, setPreset] = useState<Preset>("all");
  const [filters, setFilters] = useState({
    date_from: "",
    date_to: "",
    company_id: "",
    case_type_id: "",
    category: "",
  });

  const companies = useQuery({
    queryKey: ["companies", "all"],
    queryFn: () => api.get<Company[]>("/companies").then((r) => r.data),
  });
  const caseTypes = useQuery({
    queryKey: ["case-types", "all"],
    queryFn: () => api.get<CaseType[]>("/case-types").then((r) => r.data),
  });

  const params = toParams(filters);

  const statusQuery = useQuery({
    queryKey: ["report", "case-status", params],
    queryFn: () =>
      api.get<DistributionItem[]>("/reports/case-status", { params }).then((r) => r.data),
  });
  const companySummaryQuery = useQuery({
    queryKey: ["report", "company", params],
    queryFn: () =>
      api.get<CompanyPerformance[]>("/reports/company", { params }).then((r) => r.data),
  });

  if (!can("reports.view")) return <PermissionDenied what="reports" />;
  const canExport = can("reports.export");

  const set = (key: keyof typeof filters, value: string) => {
    setFilters((f) => ({ ...f, [key]: value }));
    if (key === "date_from" || key === "date_to") {
      setPreset("all");
    }
  };

  const applyPreset = (next: Preset) => {
    setPreset(next);
    if (next === "all") {
      setFilters((f) => ({ ...f, date_from: "", date_to: "" }));
    } else {
      setFilters((f) => ({
        ...f,
        date_from: daysAgo(Number(next)),
        date_to: today(),
      }));
    }
  };

  const clearFilters = () => {
    setPreset("all");
    setFilters({
      date_from: "",
      date_to: "",
      company_id: "",
      case_type_id: "",
      category: "",
    });
  };

  async function exportTo(path: string, name: string) {
    try {
      await download(path, name);
      toast.success("Export downloaded.");
    } catch (error) {
      toast.error(errorMessage(error));
    }
  }

  // Aggregate top KPI strip across scoped companies so numbers always agree.
  const companyRows = companySummaryQuery.data ?? [];
  const totalCases = companyRows.reduce((s, r) => s + r.total, 0);
  const completedCases = companyRows.reduce((s, r) => s + r.completed, 0);
  const activeCases = companyRows.reduce(
    (s, r) => s + r.unassigned + r.wip + r.rip,
    0,
  );
  const overdueCases = companyRows.reduce((s, r) => s + r.overdue, 0);
  const positiveCases = companyRows.reduce((s, r) => s + r.positive, 0);
  const negativeCases = companyRows.reduce((s, r) => s + r.negative, 0);
  const suspiciousCases = companyRows.reduce((s, r) => s + r.suspicious, 0);
  const completionRate = totalCases > 0 ? Math.round((completedCases / totalCases) * 100) : 0;

  const qs = new URLSearchParams(params as Record<string, string>).toString();

  return (
    <>
      <PageHeader
        eyebrow="Performance intelligence"
        title="Reports & Analytics"
        subtitle="Executive status breakdown, insurer scorecards, investigator productivity, and import audit."
        actions={
          canExport && (
            <>
              <button
                className="secondary"
                onClick={() =>
                  exportTo(`/reports/cases/export?${qs}&format=csv`, "case_report.csv")
                }
              >
                <Download /> CSV
              </button>
              <button
                className="primary"
                onClick={() =>
                  exportTo(`/reports/cases/export?${qs}&format=xlsx`, "case_report.xlsx")
                }
              >
                <FileSpreadsheet /> Export case Excel
              </button>
            </>
          )
        }
      />

      <div className="pbi-slicers">
        <div className="pbi-slicer">
          <label>Quick window</label>
          <div className="pbi-presets">
            {(
              [
                { id: "all", label: "All" },
                { id: "7", label: "7d" },
                { id: "30", label: "30d" },
                { id: "90", label: "90d" },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                className={preset === opt.id ? "pbi-preset active" : "pbi-preset"}
                onClick={() => applyPreset(opt.id)}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        <div className="pbi-slicer">
          <label>From</label>
          <input
            type="date"
            value={filters.date_from}
            onChange={(e) => set("date_from", e.target.value)}
          />
        </div>

        <div className="pbi-slicer">
          <label>To</label>
          <input
            type="date"
            value={filters.date_to}
            onChange={(e) => set("date_to", e.target.value)}
          />
        </div>

        <div className="pbi-slicer">
          <label>Company</label>
          <select
            value={filters.company_id}
            onChange={(e) => set("company_id", e.target.value)}
          >
            <option value="">All companies</option>
            {(companies.data ?? []).map((c) => (
              <option key={c.id} value={c.id}>
                {c.short_name}
              </option>
            ))}
          </select>
        </div>

        <div className="pbi-slicer">
          <label>Case type</label>
          <select
            value={filters.case_type_id}
            onChange={(e) => set("case_type_id", e.target.value)}
          >
            <option value="">All case types</option>
            {(caseTypes.data ?? []).map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </div>

        <div className="pbi-slicer">
          <label>Module</label>
          <select
            value={filters.category}
            onChange={(e) => set("category", e.target.value)}
          >
            <option value="">All modules</option>
            <option value="INVESTIGATION">Investigation</option>
            <option value="DEATH_CLAIM">Death Claim</option>
          </select>
        </div>

        <div className="pbi-slicer" style={{ flex: "0 0 auto" }}>
          <label>&nbsp;</label>
          <button
            type="button"
            className="secondary"
            style={{ height: 36 }}
            onClick={clearFilters}
          >
            <FilterX /> Reset
          </button>
        </div>
      </div>

      <div className="pbi-kpis">
        <div className="pbi-kpi">
          <div className="pbi-kpi-top">
            <span>Cases in Scope</span>
            <BriefcaseBusiness size={16} />
          </div>
          <strong>{num(totalCases)}</strong>
          <small>{num(activeCases)} open or in review</small>
        </div>

        <div className="pbi-kpi green">
          <div className="pbi-kpi-top">
            <span>Completed & Closure</span>
            <CheckCircle2 size={16} />
          </div>
          <strong>{completionRate}%</strong>
          <small>{num(completedCases)} verified / closed</small>
        </div>

        <div className="pbi-kpi purple">
          <div className="pbi-kpi-top">
            <span>Final Verdicts</span>
            <ShieldCheck size={16} />
          </div>
          <strong>{num(positiveCases + negativeCases + suspiciousCases)}</strong>
          <small>
            +{num(positiveCases)} Pos · {num(negativeCases)} Neg · {num(suspiciousCases)} Susp
          </small>
        </div>

        <div className="pbi-kpi rose">
          <div className="pbi-kpi-top">
            <span>SLA Overdue</span>
            <AlertTriangle size={16} />
          </div>
          <strong>{num(overdueCases)}</strong>
          <small>Across {num(companyRows.length)} active insurers</small>
        </div>
      </div>

      <Tabs
        tabs={[
          { key: "cases", label: "Case status & verdicts" },
          { key: "company", label: "Company performance" },
          { key: "investigator", label: "Investigator scorecard" },
          { key: "imports", label: "Import batches" },
        ]}
        active={tab}
        onChange={setTab}
      />

      {tab === "cases" && (
        <CaseStatusReport
          statusQuery={statusQuery}
          verdicts={{
            positive: positiveCases,
            negative: negativeCases,
            suspicious: suspiciousCases,
          }}
        />
      )}

      {tab === "company" && (
        <CompanyReport
          query={companySummaryQuery}
          canExport={canExport}
          onExport={() =>
            exportTo(`/reports/company/export?${qs}`, "company_report.xlsx")
          }
        />
      )}

      {tab === "investigator" && (
        <InvestigatorReport
          params={params}
          canExport={canExport}
          onExport={() =>
            exportTo(`/reports/investigator/export?${qs}`, "investigator_report.xlsx")
          }
        />
      )}

      {tab === "imports" && (
        <ImportReport
          canExport={canExport}
          onExport={() => exportTo("/reports/imports/export", "import_report.xlsx")}
        />
      )}
    </>
  );
}

/* ----------------------------------------------------------- Case status tab */
function CaseStatusReport({
  statusQuery,
  verdicts,
}: {
  statusQuery: ReturnType<typeof useQuery<DistributionItem[]>>;
  verdicts: { positive: number; negative: number; suspicious: number };
}) {
  if (statusQuery.isLoading) return <Loading />;
  if (statusQuery.isError)
    return (
      <ErrorState
        message={errorMessage(statusQuery.error)}
        retry={() => statusQuery.refetch()}
      />
    );

  const rows = statusQuery.data ?? [];
  if (!rows.length) return <Empty title="No cases in the selected range" />;

  const peak = Math.max(...rows.map((r) => r.value), 1);
  const verdictData = VERDICT_PALETTE.map((v) => ({
    name: v.label,
    value: verdicts[v.key],
    color: v.color,
  })).filter((v) => v.value > 0);
  const verdictTotal = verdictData.reduce((s, d) => s + d.value, 0);

  return (
    <div className="pbi-grid">
      <Card className="pbi-col-8" title="Case Volume by Lifecycle Stage">
        <div className="reports-chart-wrap" style={{ marginBottom: 18 }}>
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={rows} margin={{ top: 8, right: 16, left: -12, bottom: 20 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
              <XAxis
                dataKey="label"
                tick={{ fontSize: 11, fill: "#475569" }}
                interval={0}
                angle={-15}
                textAnchor="end"
                height={52}
              />
              <YAxis tick={{ fontSize: 11, fill: "#64748b" }} allowDecimals={false} />
              <Tooltip
                formatter={(val) => [`${num(val ?? 0)} cases`, "Count"]}
                contentStyle={{
                  borderRadius: 8,
                  border: "1px solid #cbd5e1",
                  fontSize: 12,
                }}
              />
              <Bar dataKey="value" radius={[6, 6, 0, 0]} maxBarSize={46}>
                {rows.map((item) => (
                  <Cell
                    key={item.key}
                    fill={STATUS_BAR_COLORS[item.key] ?? "#3d52a8"}
                  />
                ))}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </div>

        <div className="bar-report" aria-label="Case status breakdown">
          {rows.map((item) => {
            const width = item.value === 0 ? 0 : Math.max(4, Math.round((item.value / peak) * 100));
            return (
              <div className="bar-row" key={item.key}>
                <span className="bar-label" title={item.label}>
                  {item.label}
                </span>
                <div className="bar-track" role="presentation">
                  <div
                    className={`bar-fill tone-${item.key}`}
                    style={{ width: `${width}%` }}
                  />
                </div>
                <span className="bar-value">
                  <b>{num(item.value)}</b>
                  <small>{item.percent}%</small>
                </span>
              </div>
            );
          })}
        </div>
      </Card>

      <Card className="pbi-col-4" title="Investigation Verdict Mix">
        {verdictTotal === 0 ? (
          <Empty
            title="No finalised verdicts yet"
            detail="Verdict mix fills once investigations are approved."
          />
        ) : (
          <>
            <div className="reports-chart-wrap" style={{ height: 220 }}>
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie
                    data={verdictData}
                    dataKey="value"
                    nameKey="name"
                    innerRadius={56}
                    outerRadius={84}
                    paddingAngle={3}
                  >
                    {verdictData.map((entry) => (
                      <Cell key={entry.name} fill={entry.color} />
                    ))}
                  </Pie>
                  <Tooltip
                    formatter={(val) => [`${num(val ?? 0)} cases`, "Verdict"]}
                    contentStyle={{
                      borderRadius: 8,
                      border: "1px solid #cbd5e1",
                      fontSize: 12,
                    }}
                  />
                </PieChart>
              </ResponsiveContainer>
            </div>
            <div className="reports-verdict-list">
              {VERDICT_PALETTE.map((v) => {
                const count = verdicts[v.key];
                const pct = verdictTotal ? Math.round((count / verdictTotal) * 100) : 0;
                return (
                  <div className="reports-verdict-row" key={v.key}>
                    <span>
                      <i className="reports-dot" style={{ background: v.color }} />
                      {v.label}
                    </span>
                    <b>
                      {num(count)} <small className="muted">({pct}%)</small>
                    </b>
                  </div>
                );
              })}
            </div>
          </>
        )}
      </Card>
    </div>
  );
}

/* ----------------------------------------------------------- Company tab */
function CompanyReport({
  query,
  canExport,
  onExport,
}: {
  query: ReturnType<typeof useQuery<CompanyPerformance[]>>;
  canExport: boolean;
  onExport: () => void;
}) {
  const [search, setSearch] = useState("");
  if (query.isLoading) return <Loading />;
  if (query.isError)
    return <ErrorState message={errorMessage(query.error)} retry={() => query.refetch()} />;

  const allRows = query.data ?? [];
  if (!allRows.length) return <Empty title="No company data for this selection" />;

  const filtered = allRows.filter((row) => {
    const q = search.trim().toLowerCase();
    return (
      !q ||
      row.company_name.toLowerCase().includes(q) ||
      row.company_code.toLowerCase().includes(q)
    );
  });

  const chartRows = [...allRows]
    .sort((a, b) => b.total - a.total)
    .slice(0, 10)
    .map((r) => ({
      name: r.company_code || r.company_name.slice(0, 14),
      Completed: r.completed,
      InProgress: r.wip + r.rip,
      Unassigned: r.unassigned,
      Overdue: r.overdue,
    }));

  return (
    <div className="pbi-grid">
      <Card className="pbi-col-12" title="Top Insurers by Case Pipeline">
        <div className="reports-chart-wrap">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={chartRows} margin={{ top: 8, right: 16, left: -12, bottom: 4 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
              <XAxis dataKey="name" tick={{ fontSize: 11, fill: "#475569" }} />
              <YAxis tick={{ fontSize: 11, fill: "#64748b" }} allowDecimals={false} />
              <Tooltip
                contentStyle={{
                  borderRadius: 8,
                  border: "1px solid #cbd5e1",
                  fontSize: 12,
                }}
              />
              <Legend wrapperStyle={{ fontSize: 12 }} />
              <Bar dataKey="Completed" stackId="a" fill="#0f7b57" radius={[0, 0, 0, 0]} />
              <Bar dataKey="InProgress" name="WIP / RIP" stackId="a" fill="#4b63c2" />
              <Bar dataKey="Unassigned" stackId="a" fill="#f2b84b" />
              <Bar dataKey="Overdue" fill="#b03b34" radius={[4, 4, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </Card>

      <Card className="pbi-col-12">
        <div className="reports-toolbar">
          <input
            type="search"
            className="reports-search"
            placeholder="Filter insurer by name or code…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          {canExport && (
            <button className="secondary" onClick={onExport}>
              <Download /> Export company Excel
            </button>
          )}
        </div>

        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th>Insurer</th>
                <th>Total</th>
                <th>Unassigned</th>
                <th>WIP</th>
                <th>RIP</th>
                <th>Completed</th>
                <th>Overdue</th>
                <th>Verdicts (+ / − / ?)</th>
                <th>Closure Rate</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((row) => {
                const pct = row.total > 0 ? Math.round((row.completed / row.total) * 100) : 0;
                return (
                  <tr key={row.company_id}>
                    <td>
                      <Link className="link" to={`/cases?company_id=${row.company_id}`}>
                        <b>{row.company_name}</b>
                      </Link>{" "}
                      <span className="reports-pill brand">{row.company_code}</span>
                    </td>
                    <td>
                      <b>{num(row.total)}</b>
                    </td>
                    <td>{num(row.unassigned)}</td>
                    <td>{num(row.wip)}</td>
                    <td>{num(row.rip)}</td>
                    <td>{num(row.completed)}</td>
                    <td>
                      {row.overdue > 0 ? (
                        <span className="reports-pill bad">{num(row.overdue)}</span>
                      ) : (
                        "0"
                      )}
                    </td>
                    <td>
                      <span className="reports-pill ok">+{num(row.positive)}</span>{" "}
                      <span className="reports-pill bad">−{num(row.negative)}</span>{" "}
                      <span className="reports-pill warn">?{num(row.suspicious)}</span>
                    </td>
                    <td>
                      <div className="reports-meter-cell">
                        <div className="pbi-meter">
                          <div className="pbi-meter-fill" style={{ width: `${pct}%` }} />
                        </div>
                        <b>{pct}%</b>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
}

/* ----------------------------------------------------------- Investigator tab */
function InvestigatorReport({
  params,
  canExport,
  onExport,
}: {
  params: Record<string, unknown>;
  canExport: boolean;
  onExport: () => void;
}) {
  const [search, setSearch] = useState("");
  const [roleFilter, setRoleFilter] = useState("");
  const query = useQuery({
    queryKey: ["report", "investigator", params],
    queryFn: () =>
      api.get<StaffPerformance[]>("/reports/investigator", { params }).then((r) => r.data),
  });
  if (query.isLoading) return <Loading />;
  if (query.isError)
    return <ErrorState message={errorMessage(query.error)} retry={() => query.refetch()} />;

  const allRows = query.data ?? [];
  if (!allRows.length) return <Empty title="No investigator performance records" />;

  const filtered = allRows.filter((row) => {
    const q = search.trim().toLowerCase();
    const matchesText = !q || row.full_name.toLowerCase().includes(q);
    const matchesCat = !roleFilter || row.staff_category === roleFilter;
    return matchesText && matchesCat;
  });

  const chartRows = [...allRows]
    .sort((a, b) => b.assigned - a.assigned)
    .slice(0, 10)
    .map((r) => ({
      name: r.full_name.split(" ").slice(0, 2).join(" "),
      Completed: r.completed,
      Pending: r.pending,
      Overdue: r.overdue,
    }));

  return (
    <div className="pbi-grid">
      <Card className="pbi-col-12" title="Investigator Workload & Completion">
        <div className="reports-chart-wrap">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={chartRows} margin={{ top: 8, right: 16, left: -12, bottom: 4 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
              <XAxis dataKey="name" tick={{ fontSize: 11, fill: "#475569" }} />
              <YAxis tick={{ fontSize: 11, fill: "#64748b" }} allowDecimals={false} />
              <Tooltip
                contentStyle={{
                  borderRadius: 8,
                  border: "1px solid #cbd5e1",
                  fontSize: 12,
                }}
              />
              <Legend wrapperStyle={{ fontSize: 12 }} />
              <Bar dataKey="Completed" fill="#0f7b57" radius={[4, 4, 0, 0]} />
              <Bar dataKey="Pending" fill="#4b63c2" radius={[4, 4, 0, 0]} />
              <Bar dataKey="Overdue" fill="#b03b34" radius={[4, 4, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </Card>

      <Card className="pbi-col-12">
        <div className="reports-toolbar">
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <input
              type="search"
              className="reports-search"
              placeholder="Filter investigator by name…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
            <select
              className="reports-search"
              style={{ minWidth: 160 }}
              value={roleFilter}
              onChange={(e) => setRoleFilter(e.target.value)}
            >
              <option value="">All team types</option>
              <option value="FIELD">Field Staff</option>
              <option value="OFFICE">Office Staff</option>
              <option value="MANAGEMENT">Management</option>
            </select>
          </div>
          {canExport && (
            <button className="secondary" onClick={onExport}>
              <Download /> Export investigator Excel
            </button>
          )}
        </div>

        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th>Staff member</th>
                <th>Category</th>
                <th>Presence</th>
                <th>Assigned</th>
                <th>WIP</th>
                <th>RIP</th>
                <th>Completed</th>
                <th>Overdue</th>
                <th>Verdicts (+ / − / ?)</th>
                <th>Completion Rate</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((row) => {
                const rate = Math.min(100, Math.max(0, Math.round(row.completion_rate)));
                return (
                  <tr key={row.staff_id}>
                    <td>
                      <Link className="link" to={`/staff/${row.staff_id}`}>
                        <b>{row.full_name}</b>
                      </Link>
                    </td>
                    <td>{row.staff_category.replaceAll("_", " ")}</td>
                    <td>
                      <Online online={row.is_online} />
                    </td>
                    <td>{num(row.assigned)}</td>
                    <td>{num(row.in_progress)}</td>
                    <td>{num(row.report_in_progress)}</td>
                    <td>{num(row.completed)}</td>
                    <td>
                      {row.overdue > 0 ? (
                        <span className="reports-pill bad">{num(row.overdue)}</span>
                      ) : (
                        "0"
                      )}
                    </td>
                    <td>
                      <span className="reports-pill ok">+{num(row.positive)}</span>{" "}
                      <span className="reports-pill bad">−{num(row.negative)}</span>{" "}
                      <span className="reports-pill warn">?{num(row.suspicious)}</span>
                    </td>
                    <td>
                      <div className="reports-meter-cell">
                        <div className="pbi-meter">
                          <div className="pbi-meter-fill" style={{ width: `${rate}%` }} />
                        </div>
                        <b>{rate}%</b>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
}

/* ----------------------------------------------------------- Imports tab */
function ImportReport({
  canExport,
  onExport,
}: {
  canExport: boolean;
  onExport: () => void;
}) {
  const query = useQuery({
    queryKey: ["report", "imports"],
    queryFn: () => api.get<ImportReportRow[]>("/reports/imports").then((r) => r.data),
  });
  if (query.isLoading) return <Loading />;
  if (query.isError)
    return <ErrorState message={errorMessage(query.error)} retry={() => query.refetch()} />;

  const rows = query.data ?? [];
  if (!rows.length) return <Empty title="No imports logged yet" />;

  const totals = rows.reduce(
    (acc, r) => ({
      rows: acc.rows + r.total_rows,
      imported: acc.imported + r.imported_rows,
      duplicates: acc.duplicates + r.duplicate_rows,
      errors: acc.errors + r.error_rows,
    }),
    { rows: 0, imported: 0, duplicates: 0, errors: 0 },
  );

  return (
    <Card>
      <div className="summary-strip">
        <span>
          Total uploaded rows: <b>{num(totals.rows)}</b>
        </span>
        <span className="success">
          Successfully imported: <b>{num(totals.imported)}</b>
        </span>
        <span>
          Duplicate skipped: <b>{num(totals.duplicates)}</b>
        </span>
        <span className={totals.errors > 0 ? "danger" : ""}>
          Validation errors: <b>{num(totals.errors)}</b>
        </span>
      </div>

      <div className="reports-toolbar">
        <div className="muted" style={{ fontSize: 13 }}>
          Showing latest {num(rows.length)} Excel / CSV import batches
        </div>
        {canExport && (
          <button className="secondary" onClick={onExport}>
            <Download /> Export import history
          </button>
        )}
      </div>

      <div className="table-scroll">
        <table>
          <thead>
            <tr>
              <th>Batch</th>
              <th>File</th>
              <th>Uploaded by</th>
              <th>When</th>
              <th>Rows</th>
              <th>Imported</th>
              <th>Errors</th>
              <th>Duplicates</th>
              <th>Status</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.batch_number}>
                <td>
                  <b>{row.batch_number}</b>
                </td>
                <td>{row.filename}</td>
                <td>{row.uploaded_by || "—"}</td>
                <td>{fmtDateTime(row.created_at)}</td>
                <td>{num(row.total_rows)}</td>
                <td>
                  <span className="reports-pill ok">{num(row.imported_rows)}</span>
                </td>
                <td>
                  {row.error_rows > 0 ? (
                    <span className="reports-pill bad">{num(row.error_rows)}</span>
                  ) : (
                    "0"
                  )}
                </td>
                <td>{num(row.duplicate_rows)}</td>
                <td>
                  <Status value={row.status} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Card>
  );
}
