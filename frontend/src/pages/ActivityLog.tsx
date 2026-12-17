import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import {
  ArrowLeft,
  ChevronRight,
  ExternalLink,
  FilterX,
  Globe,
  Laptop,
  MapPin,
  Search,
} from "lucide-react";
import { api, errorMessage, toParams } from "../api";
import { useAuth } from "../auth";
import {
  clearStoredGeo,
  getStoredGeo,
  requestBrowserGeo,
  type GeoSnapshot,
} from "../geo";
import {
  Card,
  Empty,
  ErrorState,
  Loading,
  PageHeader,
  Pagination,
  Status,
  fmtDateTime,
  num,
} from "../components";
import { Field, SelectInput, Tabs, TextInput, useDebounced, useToast } from "../ui";
import { AuditPanel } from "./Audit";
import type { ActivityActionOption, ActivityRow, Page, StaffStatus } from "../types";

export default function ActivityLog() {
  const { can, user } = useAuth();
  const toast = useToast();
  const canSeeAll = can("activity.view_all");
  const canAudit = can("audit.view");

  const [tab, setTab] = useState<"activity" | "audit">("activity");
  const [selected, setSelected] = useState<ActivityRow | null>(null);
  const [geo, setGeo] = useState<GeoSnapshot | null>(() => getStoredGeo());
  const [geoBusy, setGeoBusy] = useState(false);

  const [filters, setFilters] = useState({
    user_id: "",
    action: "",
    module: "",
    date_from: "",
    date_to: "",
    search: "",
  });
  const [page, setPage] = useState(1);
  const debounced = useDebounced(filters.search);

  const staff = useQuery({
    queryKey: ["staff", "status", "activity"],
    queryFn: () =>
      api
        .get<StaffStatus[]>("/staff/status", { params: { only_assignable: false } })
        .then((r) => r.data),
    enabled: canSeeAll && can("staff.view"),
  });

  const actions = useQuery({
    queryKey: ["activity", "actions"],
    queryFn: () =>
      api.get<ActivityActionOption[]>("/activity/actions").then((r) => r.data),
  });

  const modules = useQuery({
    queryKey: ["activity", "modules"],
    queryFn: () => api.get<string[]>("/activity/modules").then((r) => r.data),
  });

  const params = toParams({
    user_id: filters.user_id || undefined,
    action: filters.action || undefined,
    module: filters.module || undefined,
    date_from: filters.date_from || undefined,
    date_to: filters.date_to || undefined,
    search: debounced || undefined,
    page,
    page_size: 40,
  });

  const query = useQuery({
    queryKey: ["activity", "list", params],
    enabled: tab === "activity",
    queryFn: () =>
      api.get<Page<ActivityRow>>("/activity", { params }).then((r) => r.data),
  });

  const set = (key: keyof typeof filters, value: string) => {
    setFilters((f) => ({ ...f, [key]: value }));
    setPage(1);
  };

  async function enableGps() {
    setGeoBusy(true);
    try {
      const snap = await requestBrowserGeo();
      setGeo(snap);
      toast.success(
        `GPS enabled (${snap.lat.toFixed(5)}, ${snap.lon.toFixed(5)}) — new actions will tag this location.`,
      );
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setGeoBusy(false);
    }
  }

  function disableGps() {
    clearStoredGeo();
    setGeo(null);
    toast.info("Browser GPS paused. IP and device telemetry remains active.");
  }

  if (selected) {
    const hasGps =
      selected.geo_latitude != null && selected.geo_longitude != null;
    const mapHref = hasGps
      ? `https://www.google.com/maps?q=${selected.geo_latitude},${selected.geo_longitude}`
      : null;

    return (
      <>
        <button type="button" className="back" onClick={() => setSelected(null)}>
          <ArrowLeft /> Back to activity log
        </button>
        <PageHeader
          title={selected.summary || selected.activity_type.replaceAll("_", " ")}
          subtitle={`${selected.user_label ?? "User"} · ${fmtDateTime(selected.created_at)}`}
        />
        <div className="detail-grid">
          <Card title="Action & Context">
            <dl className="details">
              <div>
                <dt>User</dt>
                <dd>{selected.user_label ?? "—"}</dd>
              </div>
              <div>
                <dt>Action type</dt>
                <dd>{selected.activity_type.replaceAll("_", " ")}</dd>
              </div>
              <div>
                <dt>Module</dt>
                <dd>{selected.module}</dd>
              </div>
              <div>
                <dt>Timestamp</dt>
                <dd>{fmtDateTime(selected.created_at)}</dd>
              </div>
              {selected.case_id && (
                <div>
                  <dt>Linked case</dt>
                  <dd>
                    <Link className="table-link" to={`/cases/${selected.case_id}`}>
                      Open case dossier
                    </Link>
                  </dd>
                </div>
              )}
              {selected.entity_label && (
                <div>
                  <dt>Entity</dt>
                  <dd>{selected.entity_label}</dd>
                </div>
              )}
              {selected.detail && (
                <div style={{ gridColumn: "1 / -1" }}>
                  <dt>Details</dt>
                  <dd>{selected.detail}</dd>
                </div>
              )}
            </dl>
          </Card>

          <Card title="Device, IP & Location Telemetry">
            <dl className="details">
              <div>
                <dt>IP Address</dt>
                <dd>{selected.ip_address || "—"}</dd>
              </div>
              <div>
                <dt>Device / Browser</dt>
                <dd>{selected.device_label || "Web session"}</dd>
              </div>
              <div>
                <dt>Resolved Location</dt>
                <dd>{selected.location_label || (selected.ip_address ? `Network (${selected.ip_address})` : "—")}</dd>
              </div>
              <div>
                <dt>GPS Coordinates</dt>
                <dd>
                  {hasGps ? (
                    <a
                      href={mapHref!}
                      target="_blank"
                      rel="noreferrer"
                      className="table-link"
                    >
                      {selected.geo_latitude?.toFixed(5)}, {selected.geo_longitude?.toFixed(5)}{" "}
                      <ExternalLink size={12} style={{ verticalAlign: "-1px" }} />
                    </a>
                  ) : (
                    "Browser GPS not attached"
                  )}
                </dd>
              </div>
              <div style={{ gridColumn: "1 / -1" }}>
                <dt>Endpoint / Page</dt>
                <dd>{selected.page || "—"}</dd>
              </div>
            </dl>
          </Card>
        </div>
      </>
    );
  }

  const active = Object.values(filters).filter(Boolean).length;
  const rows = query.data?.items ?? [];

  return (
    <>
      <PageHeader
        eyebrow="Security & telemetry"
        title={canSeeAll ? "Activity & Audit Logs" : "My activity"}
        subtitle={
          canSeeAll
            ? "User actions, IP addresses, device info, browser GPS location and compliance diffs."
            : `Everything you have done in the application, ${user?.full_name}.`
        }
        actions={
          tab === "activity" && (
            geo ? (
              <button type="button" className="secondary" onClick={disableGps}>
                <MapPin size={15} style={{ color: "#34d399" }} />
                GPS Active ({geo.lat.toFixed(3)}, {geo.lon.toFixed(3)})
              </button>
            ) : (
              <button
                type="button"
                className="primary"
                onClick={enableGps}
                disabled={geoBusy}
              >
                <MapPin size={15} />
                {geoBusy ? "Locating…" : "Enable GPS location"}
              </button>
            )
          )
        }
      />

      {tab === "activity" && (
        <div className="pbi-kpis" style={{ marginBottom: 14 }}>
          <div className="pbi-kpi">
            <div className="pbi-kpi-top">
              <span>Total tracked events</span>
            </div>
            <strong>{num(query.data?.meta.total ?? rows.length)}</strong>
            <small>Logins, case edits, form saves &amp; exports</small>
          </div>
          <div className={`pbi-kpi ${geo ? "green" : "amber"}`}>
            <div className="pbi-kpi-top">
              <span>Location mode</span>
            </div>
            <strong>{geo ? "Browser GPS" : "IP & Device"}</strong>
            <small>
              {geo
                ? `${geo.lat.toFixed(4)}, ${geo.lon.toFixed(4)} attached`
                : "Auto network IP; enable GPS for pin coords"}
            </small>
          </div>
          <div className="pbi-kpi purple">
            <div className="pbi-kpi-top">
              <span>Visible rows</span>
            </div>
            <strong>{num(rows.length)}</strong>
            <small>Click any row to inspect device &amp; map link</small>
          </div>
        </div>
      )}

      {canAudit && (
        <Tabs
          tabs={[
            { key: "activity", label: "User Activity & Location" },
            { key: "audit", label: "Audit Trail (Before / After)" },
          ]}
          active={tab}
          onChange={(next) => setTab(next as "activity" | "audit")}
        />
      )}

      {tab === "audit" ? (
        <AuditPanel embedded />
      ) : (
        <>
          <div className="banner info" style={{ marginBottom: 16 }}>
            <Globe size={18} />
            <div>
              <b>IP, Device &amp; Location Capture</b>
              <span>
                Every action records Device, Endpoint, and Network IP automatically (localhost shows{" "}
                <code>127.0.0.1</code> locally and real client IPs in live hosting).{" "}
                {geo
                  ? `Live browser GPS is active (${geo.lat.toFixed(5)}, ${geo.lon.toFixed(5)}).`
                  : "Click Enable GPS location above if you want exact GPS coordinates attached to every activity."}
              </span>
            </div>
          </div>

          <Card>
            <div className="filters">
              <div className="search">
                <Search />
                <input
                  placeholder="Search user, action, IP, device, location or case…"
                  value={filters.search}
                  onChange={(e) => set("search", e.target.value)}
                />
              </div>
              {canSeeAll && (
                <SelectInput
                  value={filters.user_id}
                  onChange={(v) => set("user_id", v)}
                  placeholder="Everyone"
                  options={(staff.data ?? []).map((s) => ({
                    value: s.id,
                    label: s.full_name,
                  }))}
                />
              )}
              <SelectInput
                value={filters.module}
                onChange={(v) => set("module", v)}
                placeholder="All modules"
                options={(modules.data ?? []).map((m) => ({ value: m, label: m }))}
              />
              <SelectInput
                value={filters.action}
                onChange={(v) => set("action", v)}
                placeholder="All actions"
                options={(actions.data ?? []).map((a) => ({
                  value: a.value,
                  label: a.label,
                }))}
              />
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
              {active > 0 && (
                <button
                  className="secondary"
                  onClick={() => {
                    setFilters({
                      user_id: "",
                      action: "",
                      module: "",
                      date_from: "",
                      date_to: "",
                      search: "",
                    });
                    setPage(1);
                  }}
                >
                  <FilterX /> Clear ({active})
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
            ) : !rows.length ? (
              <Empty
                title="No activity matches these filters"
                detail="Widen the date range, or clear the filters to see everything."
              />
            ) : (
              <>
                <div className="table-scroll">
                  <table>
                    <thead>
                      <tr>
                        <th>When</th>
                        <th>User</th>
                        <th>Activity</th>
                        <th>Module</th>
                        <th>Device &amp; IP</th>
                        <th>Location</th>
                        <th aria-label="Open" />
                      </tr>
                    </thead>
                    <tbody>
                      {rows.map((row) => {
                        const hasGps =
                          row.geo_latitude != null && row.geo_longitude != null;
                        return (
                          <tr
                            key={row.id}
                            className="clickable-row"
                            onClick={() => setSelected(row)}
                          >
                            <td className="nowrap">{fmtDateTime(row.created_at)}</td>
                            <td>
                              <b>{row.user_label ?? "Unknown user"}</b>
                            </td>
                            <td className="wrap">
                              {row.case_id ? (
                                <Link
                                  to={`/cases/${row.case_id}`}
                                  className="table-link"
                                  onClick={(e) => e.stopPropagation()}
                                >
                                  <b>{row.summary ?? row.activity_type}</b>
                                </Link>
                              ) : (
                                <b>{row.summary ?? row.activity_type}</b>
                              )}
                              {row.detail && <small>{row.detail}</small>}
                            </td>
                            <td>
                              <Status value={row.module} label={row.module} />
                            </td>
                            <td>
                              <span style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
                                <Laptop size={13} style={{ color: "var(--ink-3)" }} />
                                {row.device_label || "Web session"}
                              </span>
                              <small>{row.ip_address || "No IP recorded"}</small>
                            </td>
                            <td>
                              {hasGps ? (
                                <a
                                  href={`https://www.google.com/maps?q=${row.geo_latitude},${row.geo_longitude}`}
                                  target="_blank"
                                  rel="noreferrer"
                                  className="table-link"
                                  onClick={(e) => e.stopPropagation()}
                                >
                                  <MapPin size={12} style={{ verticalAlign: "-1px" }} />{" "}
                                  {row.geo_latitude?.toFixed(4)}, {row.geo_longitude?.toFixed(4)}
                                </a>
                              ) : (
                                <span className="muted">
                                  {row.location_label ||
                                    (row.ip_address ? `Network (${row.ip_address})` : "—")}
                                </span>
                              )}
                            </td>
                            <td>
                              <ChevronRight className="muted" />
                            </td>
                          </tr>
                        );
                      })}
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
          {query.data && (
            <p className="muted" style={{ fontSize: 12, marginTop: -8 }}>
              Showing {num(rows.length)} of {num(query.data.meta.total)} tracked events
            </p>
          )}
        </>
      )}
    </>
  );
}
