import { useQuery } from "@tanstack/react-query";
import {
  Activity,
  ArrowRight,
  BriefcaseBusiness,
  CheckCircle2,
  Clock3,
  FileClock,
  FileSpreadsheet,
  FilterX,
  MapPin,
  ShieldAlert,
  TrendingUp,
  UploadCloud,
  Users,
} from "lucide-react";
import { useState } from "react";
import { Link } from "react-router-dom";
import {
  Area,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ComposedChart,
  Legend,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { api, errorMessage, toParams } from "../api";
import {
  Card,
  ErrorState,
  Loading,
  Online,
  Status,
  fmtDate,
  fmtDateTime,
  num,
} from "../components";
import type { CaseType, Company, Dict, StaffStatus } from "../types";

const get = <T,>(path: string, params?: Record<string, unknown>) =>
  api.get<T>(path, { params }).then((r) => r.data);

const daysAgo = (n: number) =>
  new Date(Date.now() - n * 86400000).toISOString().slice(0, 10);
const today = () => new Date().toISOString().slice(0, 10);

const STATUS_COLORS = [
  "#3d52a8",
  "#4b63c2",
  "#f2b84b",
  "#5570d1",
  "#1e2b45",
  "#0f7b57",
  "#64748b",
  "#b03b34",
];

export default function Dashboard() {
  const [preset, setPreset] = useState<"7" | "30" | "90" | "all">("all");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [companyId, setCompanyId] = useState("");
  const [caseTypeId, setCaseTypeId] = useState("");
  const [category, setCategory] = useState("");
  const [bucket, setBucket] = useState<"day" | "week" | "month">("month");
  const [drillTab, setDrillTab] = useState<"recent" | "overdue" | "pending">(
    "recent",
  );

  const filterParams = toParams({
    company_id: companyId,
    case_type_id: caseTypeId,
    category,
    date_from: dateFrom,
    date_to: dateTo,
  });

  const applyPreset = (next: "7" | "30" | "90" | "all") => {
    setPreset(next);
    if (next === "all") {
      setDateFrom("");
      setDateTo("");
    } else {
      setDateFrom(daysAgo(Number(next)));
      setDateTo(today());
    }
  };

  const resetFilters = () => {
    setPreset("all");
    setDateFrom("");
    setDateTo("");
    setCompanyId("");
    setCaseTypeId("");
    setCategory("");
  };

  const hasFilters = Boolean(
    companyId || caseTypeId || category || dateFrom || dateTo,
  );

  const companiesMaster = useQuery({
    queryKey: ["companies", "all"],
    queryFn: () => get<Company[]>("/companies"),
  });
  const caseTypesMaster = useQuery({
    queryKey: ["case-types", "all"],
    queryFn: () => get<CaseType[]>("/case-types"),
  });

  const summary = useQuery({
    queryKey: ["dashboard", filterParams],
    queryFn: () => get<Dict>("/dashboard/summary", filterParams),
  });
  const statusDist = useQuery({
    queryKey: ["dash-status-dist", filterParams],
    queryFn: () => get<Dict[]>("/dashboard/status-distribution", filterParams),
  });
  const categoryDist = useQuery({
    queryKey: ["dash-category-dist", filterParams],
    queryFn: () => get<Dict[]>("/dashboard/category-distribution", filterParams),
  });
  const stateDist = useQuery({
    queryKey: ["dash-state-dist", filterParams],
    queryFn: () =>
      get<Dict[]>("/dashboard/state-distribution", {
        ...filterParams,
        limit: 8,
      }),
  });
  const outcome = useQuery({
    queryKey: ["outcomes", filterParams],
    queryFn: () => get<Dict[]>("/dashboard/outcome-distribution", filterParams),
  });
  const tatBreak = useQuery({
    queryKey: ["dash-tat-breakdown", filterParams],
    queryFn: () => get<Dict[]>("/dashboard/tat-breakdown", filterParams),
  });
  const trendDays = bucket === "day" ? 30 : bucket === "week" ? 90 : 180;
  const trend = useQuery({
    queryKey: ["dash-trend", bucket, trendDays, filterParams],
    queryFn: () =>
      get<Dict[]>("/dashboard/trend", {
        ...filterParams,
        bucket,
        days: trendDays,
      }),
  });
  const companies = useQuery({
    queryKey: ["dash-companies", filterParams],
    queryFn: () => get<Dict[]>("/dashboard/company-performance", filterParams),
  });
  const investigators = useQuery({
    queryKey: ["dash-investigators", filterParams],
    queryFn: () =>
      get<Dict[]>("/dashboard/investigator-performance", {
        ...filterParams,
        limit: 10,
      }),
  });
  const drillPath =
    drillTab === "overdue"
      ? "/dashboard/overdue-cases"
      : drillTab === "pending"
        ? "/dashboard/pending-assignments"
        : "/dashboard/recent-cases";
  const drillCases = useQuery({
    queryKey: ["dash-drill", drillTab, filterParams],
    queryFn: () => get<Dict[]>(drillPath, { ...filterParams, limit: 8 }),
  });
  const staff = useQuery({
    queryKey: ["dash-staff"],
    refetchInterval: 45000,
    queryFn: () => get<StaffStatus[]>("/dashboard/staff-status"),
  });

  if (summary.isLoading) return <Loading label="Loading analytics workspace…" />;
  if (summary.isError)
    return (
      <ErrorState
        message={errorMessage(summary.error)}
        retry={() => summary.refetch()}
      />
    );

  const s = summary.data || {};
  const totalCases = Number(s.total_assignment ?? 0);
  const completedCases = Number(s.completed ?? 0);
  const completionPct = totalCases
    ? Math.round((completedCases / totalCases) * 100)
    : 0;
  const inTat = Number(s.in_tat ?? 0);
  const outTat = Number(s.out_of_tat ?? 0);
  const tatTotal = inTat + outTat + Number(s.tat_about_to_breach ?? 0);
  const tatCompliancePct = tatTotal ? Math.round((inTat / tatTotal) * 100) : 100;

  const outcomes = (outcome.data || []).map((x, i) => ({
    name: String(x.label || x.outcome || ""),
    value: Number(x.value ?? x.count ?? 0),
    fill: ["#0f7b57", "#b03b34", "#f2b84b"][i % 3],
  }));

  const stages = (statusDist.data || []).slice(0, 7).map((x) => ({
    name: String(x.label || x.key),
    value: Number(x.value ?? 0),
    percent: Number(x.percent ?? 0),
  }));

  const states = (stateDist.data || []).map((x) => ({
    name: String(x.label || x.key),
    value: Number(x.value ?? 0),
  }));

  const chartTooltipStyle = {
    borderRadius: 10,
    border: "1px solid #dce4f0",
    boxShadow: "0 12px 28px rgba(15, 23, 42, 0.12)",
    fontSize: 12,
    background: "#ffffff",
  };

  return (
    <>
      <section className="dash-hero">
        <div className="dash-hero-main">
          <span className="dash-live-pill">
            <i /> Live Operations Hub
          </span>
          <h1>VIPL Investigation Command Center</h1>
          <p>
            Slice live caseloads by insurer, module, case type or date range, or click any
            insurer row below to cross-filter every chart instantly.
          </p>
          <div className="dash-hero-chips">
            <span className="dash-hero-chip">
              Field team: <b>{num(s.active_investigators)} Active</b>
            </span>
            <span className="dash-hero-chip">
              Office &amp; QC: <b>{num(s.active_back_office)} Active</b>
            </span>
            <span className="dash-hero-chip">
              SLA On-Time: <b>{tatCompliancePct}%</b>
            </span>
          </div>
        </div>
        <div className="dash-hero-side">
          <div className="dash-hero-metric">
            <div>
              <strong>{num(totalCases)}</strong>
              <small>Total cases tracked</small>
            </div>
            <div style={{ paddingLeft: 14, borderLeft: "1px solid rgba(255,255,255,0.14)" }}>
              <strong>{completionPct}%</strong>
              <small>Closure rate</small>
            </div>
          </div>
          <div className="dash-hero-actions">
            <Link className="dash-btn-ghost" to="/reports">
              <FileSpreadsheet size={16} /> Reports &amp; Exports
            </Link>
            <Link className="dash-btn-gold" to="/imports">
              <UploadCloud size={16} /> Import Daily Excel
            </Link>
          </div>
        </div>
      </section>

      {/* Power BI Slicer Strip */}
      <div className="pbi-slicers">
        <div className="pbi-slicer" style={{ minWidth: 210 }}>
          <label>Quick range</label>
          <div className="pbi-presets">
            {(
              [
                ["7", "7D"],
                ["30", "30D"],
                ["90", "90D"],
                ["all", "All Time"],
              ] as const
            ).map(([k, lbl]) => (
              <button
                key={k}
                type="button"
                className={preset === k ? "pbi-preset active" : "pbi-preset"}
                onClick={() => applyPreset(k)}
              >
                {lbl}
              </button>
            ))}
          </div>
        </div>
        <div className="pbi-slicer">
          <label>From date</label>
          <input
            type="date"
            value={dateFrom}
            onChange={(e) => {
              setPreset("all");
              setDateFrom(e.target.value);
            }}
          />
        </div>
        <div className="pbi-slicer">
          <label>To date</label>
          <input
            type="date"
            value={dateTo}
            onChange={(e) => {
              setPreset("all");
              setDateTo(e.target.value);
            }}
          />
        </div>
        <div className="pbi-slicer">
          <label>Module</label>
          <select
            value={category}
            onChange={(e) => setCategory(e.target.value)}
          >
            <option value="">All modules</option>
            <option value="INVESTIGATION">Investigation</option>
            <option value="DEATH_CLAIM">Death Claim</option>
          </select>
        </div>
        <div className="pbi-slicer">
          <label>Insurer / Company</label>
          <select
            value={companyId}
            onChange={(e) => setCompanyId(e.target.value)}
          >
            <option value="">All companies</option>
            {(companiesMaster.data ?? []).map((c) => (
              <option key={c.id} value={c.id}>
                {c.short_name}
              </option>
            ))}
          </select>
        </div>
        <div className="pbi-slicer">
          <label>Case type</label>
          <select
            value={caseTypeId}
            onChange={(e) => setCaseTypeId(e.target.value)}
          >
            <option value="">All case types</option>
            {(caseTypesMaster.data ?? [])
              .filter((ct) => !category || ct.category === category)
              .map((ct) => (
                <option key={ct.id} value={ct.id}>
                  {ct.name}
                </option>
              ))}
          </select>
        </div>
        {hasFilters && (
          <button
            type="button"
            className="secondary"
            onClick={resetFilters}
            style={{ height: 36 }}
          >
            <FilterX size={15} /> Reset
          </button>
        )}
      </div>

      {/* Executive KPI Ribbon */}
      <div className="pbi-kpis">
        <div className="pbi-kpi">
          <div className="pbi-kpi-top">
            <span>Total Assignments</span>
            <span className="dash-kpi-ico">
              <BriefcaseBusiness size={15} />
            </span>
          </div>
          <strong>{num(totalCases)}</strong>
          <small>
            {num(s.investigation_cases)} Investigation ·{" "}
            {num(s.death_claim_cases)} Death Claim
          </small>
        </div>
        <div className="pbi-kpi amber">
          <div className="pbi-kpi-top">
            <span>Field Work (WIP)</span>
            <span className="dash-kpi-ico">
              <Clock3 size={15} />
            </span>
          </div>
          <strong>{num(s.wip_cases)}</strong>
          <small>{num(s.unassigned)} awaiting assignment</small>
        </div>
        <div className="pbi-kpi purple">
          <div className="pbi-kpi-top">
            <span>Report Queue (RIP)</span>
            <span className="dash-kpi-ico">
              <FileClock size={15} />
            </span>
          </div>
          <strong>{num(s.rip_cases)}</strong>
          <small>Office prep &amp; quality review</small>
        </div>
        <div className="pbi-kpi green">
          <div className="pbi-kpi-top">
            <span>Completed</span>
            <span className="dash-kpi-ico">
              <CheckCircle2 size={15} />
            </span>
          </div>
          <strong>{num(completedCases)}</strong>
          <small>{completionPct}% completion rate</small>
        </div>
        <div className="pbi-kpi teal">
          <div className="pbi-kpi-top">
            <span>Positive Outcome</span>
            <span className="dash-kpi-ico">
              <TrendingUp size={15} />
            </span>
          </div>
          <strong>{String(s.positive_percent ?? 0)}%</strong>
          <small>
            {num(s.positive_cases)} Pos · {num(s.negative_cases)} Neg ·{" "}
            {num(s.suspicious_cases)} Susp
          </small>
        </div>
        <div className="pbi-kpi rose">
          <div className="pbi-kpi-top">
            <span>TAT Compliance</span>
            <span className="dash-kpi-ico">
              <ShieldAlert size={15} />
            </span>
          </div>
          <strong>{tatCompliancePct}%</strong>
          <small>
            Avg {s.average_tat_days != null ? `${s.average_tat_days}d` : "—"} ·{" "}
            {num(outTat)} out of TAT
          </small>
        </div>
      </div>

      {/* Multi-Visual Analytics Grid */}
      <div className="pbi-grid">
        {/* Stage Funnel / Bar */}
        <Card
          title="Workflow stage pipeline"
          className="pbi-col-4"
          action={<Link to="/cases">All cases</Link>}
        >
          {stages.length ? (
            <div style={{ width: "100%", height: 245 }}>
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={stages}
                  layout="vertical"
                  margin={{ left: 10, right: 16 }}
                >
                  <CartesianGrid strokeDasharray="3 3" stroke="#e8edf4" />
                  <XAxis type="number" allowDecimals={false} tick={{ fontSize: 11 }} />
                  <YAxis
                    type="category"
                    dataKey="name"
                    width={118}
                    tick={{ fontSize: 11 }}
                  />
                  <Tooltip contentStyle={chartTooltipStyle} />
                  <Bar dataKey="value" name="Cases" radius={[0, 7, 7, 0]} maxBarSize={24}>
                    {stages.map((_, i) => (
                      <Cell
                        key={i}
                        fill={STATUS_COLORS[i % STATUS_COLORS.length]}
                      />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
          ) : (
            <div className="mini-empty">No cases in selected slice</div>
          )}
        </Card>

        {/* Outcome Donut & Module Split */}
        <Card title="Outcome mix &amp; SLA health" className="pbi-col-4">
          {outcomes.length ? (
            <div className="chart-wrap">
              <ResponsiveContainer width="100%" height={190}>
                <PieChart>
                  <Pie
                    data={outcomes}
                    dataKey="value"
                    innerRadius={54}
                    outerRadius={82}
                    cornerRadius={6}
                    paddingAngle={4}
                  >
                    {outcomes.map((x, i) => (
                      <Cell key={i} fill={x.fill} />
                    ))}
                  </Pie>
                  <Tooltip contentStyle={chartTooltipStyle} />
                </PieChart>
              </ResponsiveContainer>
              <div className="chart-center">
                <strong>
                  {num(outcomes.reduce((a, x) => a + x.value, 0))}
                </strong>
                <span>decided</span>
              </div>
            </div>
          ) : (
            <div className="mini-empty">No outcomes recorded yet</div>
          )}
          <div className="legend">
            {outcomes.map((x) => (
              <span key={x.name}>
                <i style={{ background: x.fill }} />
                {x.name}
                <b>{x.value}</b>
              </span>
            ))}
          </div>
          <div style={{ marginTop: 12, display: "grid", gap: 6 }}>
            {(tatBreak.data || []).map((row) => (
              <div
                key={String(row.key)}
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  fontSize: 12,
                }}
              >
                <span>{String(row.label)}</span>
                <b>
                  {num(row.value)} ({String(row.percent ?? 0)}%)
                </b>
              </div>
            ))}
          </div>
        </Card>

        {/* Geographic State Distribution + Module Mix */}
        <Card
          title="Top states &amp; module split"
          className="pbi-col-4"
          action={<MapPin size={15} />}
        >
          <div style={{ display: "grid", gap: 8, marginBottom: 14 }}>
            {(categoryDist.data || []).map((cat) => (
              <div key={String(cat.key)}>
                <div
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    fontSize: 12,
                    marginBottom: 4,
                  }}
                >
                  <b>{String(cat.label)}</b>
                  <span>
                    {num(cat.value)} ({String(cat.percent ?? 0)}%)
                  </span>
                </div>
                <div className="pbi-meter">
                  <div
                    className="pbi-meter-fill"
                    style={{
                      width: `${Math.min(100, Number(cat.percent ?? 0))}%`,
                      background:
                        cat.key === "DEATH_CLAIM" ? "#f2b84b" : "#3d52a8",
                    }}
                  />
                </div>
              </div>
            ))}
          </div>
          {states.length ? (
            <div style={{ width: "100%", height: 155 }}>
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={states}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#edf1f6" vertical={false} />
                  <XAxis dataKey="name" tick={{ fontSize: 10, fill: "#64748b" }} />
                  <YAxis allowDecimals={false} tick={{ fontSize: 10, fill: "#64748b" }} />
                  <Tooltip contentStyle={chartTooltipStyle} />
                  <Bar
                    dataKey="value"
                    name="Cases"
                    fill="#4b63c2"
                    radius={[5, 5, 0, 0]}
                  />
                </BarChart>
              </ResponsiveContainer>
            </div>
          ) : (
            <div className="mini-empty">No regional data yet</div>
          )}
        </Card>

        {/* Volume & Outcome Trend */}
        <Card
          title="Case intake &amp; completion trend"
          className="pbi-col-8"
          action={
            <div className="segmented" role="group" aria-label="Trend bucket">
              {(["day", "week", "month"] as const).map((b) => (
                <button
                  key={b}
                  type="button"
                  className={bucket === b ? "active" : ""}
                  onClick={() => setBucket(b)}
                >
                  {b[0].toUpperCase() + b.slice(1)}
                </button>
              ))}
            </div>
          }
        >
          {(trend.data || []).length ? (
            <div style={{ width: "100%", height: 245 }}>
              <ResponsiveContainer width="100%" height="100%">
                <ComposedChart data={trend.data || []}>
                  <defs>
                    <linearGradient id="dashIntakeGrad" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#3d52a8" stopOpacity={0.22} />
                      <stop offset="95%" stopColor="#3d52a8" stopOpacity={0.01} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" stroke="#edf1f6" vertical={false} />
                  <XAxis dataKey="label" tick={{ fontSize: 11, fill: "#64748b" }} />
                  <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: "#64748b" }} />
                  <Tooltip contentStyle={chartTooltipStyle} />
                  <Legend wrapperStyle={{ fontSize: 12 }} />
                  <Area
                    type="monotone"
                    dataKey="total"
                    name="Received"
                    fill="url(#dashIntakeGrad)"
                    stroke="#3d52a8"
                    strokeWidth={2.4}
                    dot={{ r: 3, fill: "#3d52a8" }}
                  />
                  <Bar dataKey="positive" name="Positive" stackId="a" fill="#0f7b57" radius={[3, 3, 0, 0]} maxBarSize={24} />
                  <Bar dataKey="negative" name="Negative" stackId="a" fill="#b03b34" maxBarSize={24} />
                  <Bar dataKey="suspicious" name="Suspicious" stackId="a" fill="#f2b84b" maxBarSize={24} />
                  <Area
                    type="monotone"
                    dataKey="completed"
                    name="Completed"
                    fill="none"
                    stroke="#0f7b57"
                    strokeWidth={2}
                    strokeDasharray="4 3"
                    dot={{ r: 2.5 }}
                  />
                </ComposedChart>
              </ResponsiveContainer>
            </div>
          ) : (
            <div className="mini-empty">No trend data in selected range</div>
          )}
        </Card>

        {/* Live Team Availability */}
        <Card
          title="Live team availability"
          className="pbi-col-4"
          action={<Link to="/staff">Manage staff</Link>}
        >
          <div className="dash-split">
            <div className="dash-split-tile">
              <small>Field team</small>
              <strong>
                <Users size={14} style={{ marginRight: 5, verticalAlign: "-2px" }} />
                {num(s.active_investigators)} Active ·{" "}
                {num(s.inactive_investigators)} Inactive
              </strong>
            </div>
            <div className="dash-split-tile">
              <small>Office &amp; QC team</small>
              <strong>
                {num(s.active_back_office)} Active ·{" "}
                {num(s.inactive_back_office)} Inactive
              </strong>
            </div>
          </div>
          <div className="people">
            {(staff.data || []).slice(0, 5).map((x, i) => (
              <div className="person" key={String(x.id || i)}>
                <span className="avatar small">
                  {String(x.full_name || "?")
                    .split(" ")
                    .map((y) => y[0])
                    .slice(0, 2)
                    .join("")}
                </span>
                <span>
                  <b>{String(x.full_name || "Staff")}</b>
                  <small>
                    {String(x.staff_category || "Team").replace("_", " ")} ·{" "}
                    {x.is_online && x.active_since
                      ? `Active since ${fmtDateTime(x.active_since)}`
                      : !x.is_online && x.inactive_since
                        ? `Inactive since ${fmtDateTime(x.inactive_since)}`
                        : `${num(x.open_cases)} open`}
                  </small>
                </span>
                <Online
                  online={Boolean(x.is_online)}
                  label={x.is_online ? "Active" : "Inactive"}
                />
              </div>
            ))}
          </div>
        </Card>

        {/* Company Matrix — Clickable Cross-Filter */}
        <Card
          title="Insurer performance (click row to filter)"
          className="pbi-col-6"
          action={<Link to="/reports">Full report</Link>}
        >
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>Company</th>
                  <th>Total</th>
                  <th>WIP</th>
                  <th>RIP</th>
                  <th>Done</th>
                  <th>Rate</th>
                  <th>Pos / Neg / Susp</th>
                </tr>
              </thead>
              <tbody>
                {(companies.data || []).slice(0, 10).map((row) => {
                  const rowId = String(row.company_id);
                  const total = Number(row.total ?? 0);
                  const done = Number(row.completed ?? 0);
                  const pct = total ? Math.round((done / total) * 100) : 0;
                  const isPicked = companyId === rowId;
                  return (
                    <tr
                      key={rowId}
                      className={
                        isPicked ? "pbi-row-click selected" : "pbi-row-click"
                      }
                      onClick={() => setCompanyId(isPicked ? "" : rowId)}
                      title={
                        isPicked
                          ? "Click to clear company filter"
                          : "Click to filter dashboard by this insurer"
                      }
                    >
                      <td>
                        <div className="dash-co-cell">
                          <span className="dash-co-tag">
                            {String(row.company_code || row.company_name || "CO").slice(0, 5)}
                          </span>
                          <b>{String(row.company_name || row.company_code)}</b>
                        </div>
                      </td>
                      <td>{num(total)}</td>
                      <td>{num(row.wip)}</td>
                      <td>{num(row.rip)}</td>
                      <td>{num(done)}</td>
                      <td style={{ minWidth: 72 }}>
                        <small>{pct}%</small>
                        <div className="pbi-meter">
                          <div
                            className="pbi-meter-fill"
                            style={{ width: `${pct}%` }}
                          />
                        </div>
                      </td>
                      <td>
                        <small>
                          {num(row.positive)} / {num(row.negative)} /{" "}
                          {num(row.suspicious)}
                        </small>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </Card>

        {/* Team Throughput Table */}
        <Card
          title="Staff productivity matrix"
          className="pbi-col-6"
          action={<Link to="/staff">All staff</Link>}
        >
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>Staff</th>
                  <th>Assigned</th>
                  <th>WIP</th>
                  <th>RIP</th>
                  <th>Done</th>
                  <th>Rate</th>
                </tr>
              </thead>
              <tbody>
                {(investigators.data || []).slice(0, 10).map((row) => (
                  <tr key={String(row.staff_id)}>
                    <td>
                      <b>{String(row.full_name)}</b>
                    </td>
                    <td>{num(row.assigned)}</td>
                    <td>{num(row.in_progress)}</td>
                    <td>{num(row.report_in_progress)}</td>
                    <td>{num(row.completed)}</td>
                    <td>
                      <b>{String(row.completion_rate ?? 0)}%</b>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>

        {/* Actionable Cases Drilldown */}
        <Card
          title="Actionable cases"
          className="pbi-col-12"
          action={
            <div style={{ display: "flex", gap: 10, alignItems: "center" }}>
              <div className="segmented" role="group" aria-label="Case drilldown">
                {(
                  [
                    ["recent", "Recent"],
                    ["overdue", "Overdue"],
                    ["pending", "Unassigned"],
                  ] as const
                ).map(([k, lbl]) => (
                  <button
                    key={k}
                    type="button"
                    className={drillTab === k ? "active" : ""}
                    onClick={() => setDrillTab(k)}
                  >
                    {lbl}
                  </button>
                ))}
              </div>
              <Link to="/cases" className="text-link">
                Open cases <ArrowRight size={14} />
              </Link>
            </div>
          }
        >
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>Case</th>
                  <th>Life assured</th>
                  <th>Company</th>
                  <th>Assignee</th>
                  <th>Status</th>
                  <th>Received</th>
                  <th>TAT</th>
                </tr>
              </thead>
              <tbody>
                {(drillCases.data || []).map((c) => (
                  <tr key={String(c.id)}>
                    <td>
                      <Link to={`/cases/${String(c.id)}`}>
                        <b>{String(c.case_number)}</b>
                      </Link>
                      <small>{String(c.case_type_name || "")}</small>
                    </td>
                    <td>{String(c.life_assured_name || "—")}</td>
                    <td>{String(c.company_name || "—")}</td>
                    <td>{String(c.assigned_to || "Unassigned")}</td>
                    <td>
                      <Status
                        value={String(c.status)}
                        label={String(c.status_label || c.status)}
                      />
                    </td>
                    <td>{fmtDate(String(c.received_at))}</td>
                    <td>
                      <Status value={String(c.tat_state || "IN_TAT")} />
                    </td>
                  </tr>
                ))}
                {!drillCases.data?.length && (
                  <tr>
                    <td colSpan={7} style={{ textAlign: "center", padding: 24 }}>
                      <Activity size={16} style={{ verticalAlign: "-3px", marginRight: 6 }} />
                      No cases match this view.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </Card>
      </div>
    </>
  );
}
