import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Link,
  NavLink,
  Outlet,
  useLocation,
  useNavigate,
} from "react-router-dom";
import {
  Activity,
  Bell,
  ChevronRight,
  ClipboardList,
  FileInput,
  Gauge,
  HeartPulse,
  Inbox,
  LogOut,
  Menu,
  Plus,
  Search,
  Settings,
  ShieldCheck,
  UploadCloud,
  Users,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import { api } from "./api";
import { playNotificationChime, setSoundEnabled, soundEnabled } from "./notify";
import { useAuth } from "./auth";
import { Online, StaffAvatar, Status, fmtDateTime, num } from "./components";
import { useDebounced } from "./ui";
import type {
  CaseItem,
  NavCategory,
  Notification,
  Page,
  Sidebar,
  Staff,
} from "./types";

type NavItem = {
  label: string;
  to: string;
  icon: typeof Gauge;
  permission?: string;
};

/**
 * Fixed menu entries. The Investigation and Death Claim branches are *not*
 * here — they are generated from the companies that actually have cases, so
 * a new client appears in the menu the moment their first import lands.
 */
const STATIC_GROUPS: { label: string; items: NavItem[] }[] = [
  {
    label: "Organization",
    items: [
      { label: "Staff & HR", to: "/staff", icon: Users, permission: "staff.view" },
      {
        label: "Activity & Audit",
        to: "/activity",
        icon: Activity,
        permission: "activity.view_self",
      },
      { label: "Reports", to: "/reports", icon: Gauge, permission: "reports.view" },
      {
        label: "Administration",
        to: "/admin",
        icon: Settings,
        permission: "users.manage",
      },
    ],
  },
];

const CATEGORY_ICONS: Record<string, typeof Gauge> = {
  "shield-check": ShieldCheck,
  "heart-pulse": HeartPulse,
};

function resolveBreadcrumb(
  pathname: string,
  search: string,
  categories: NavCategory[],
): { group: string; title: string } {
  const sp = new URLSearchParams(search);
  const companyId = sp.get("company_id") || "";
  const bucket = sp.get("bucket") || "";

  if (pathname === "/") return { group: "Workspace", title: "Dashboard" };
  if (pathname.startsWith("/my-cases")) return { group: "Workspace", title: "My Cases" };
  if (pathname.startsWith("/imports")) return { group: "Workspace", title: "Import Cases" };
  if (pathname === "/staff") return { group: "Organization", title: "Staff & HR" };
  if (pathname.startsWith("/staff/")) return { group: "Organization", title: "Staff Profile" };
  if (pathname.startsWith("/activity")) return { group: "Organization", title: "Activity & Audit" };
  if (pathname.startsWith("/hr")) return { group: "Organization", title: "HR Records" };
  if (pathname.startsWith("/reports")) return { group: "Organization", title: "Reports & Analytics" };
  if (pathname.startsWith("/audit")) return { group: "Organization", title: "Activity & Audit" };
  if (pathname.startsWith("/admin")) return { group: "Organization", title: "Administration" };

  if (pathname === "/investigation" || pathname === "/death-claim") {
    const targetCat = pathname === "/death-claim" ? "DEATH_CLAIM" : "INVESTIGATION";
    const branch = categories.find((c) => c.category === targetCat);
    const group = branch?.label || (targetCat === "DEATH_CLAIM" ? "Death Claim" : "Investigation");
    const co = companyId
      ? branch?.companies.find((c) => c.id === companyId)?.short_name
      : "";
    const bLabel = bucket && bucket !== "all"
      ? branch?.buckets.find((b) => b.key === bucket)?.label
      : "";
    if (co && bLabel) return { group, title: `${co} · ${bLabel}` };
    if (co) return { group, title: co };
    if (bLabel) return { group, title: bLabel };
    return { group, title: "All Cases" };
  }

  if (pathname.startsWith("/cases/") || pathname.startsWith("/investigations/") || pathname.startsWith("/death-claims/")) {
    return { group: "Cases", title: "Case Dossier" };
  }
  if (pathname.startsWith("/cases")) {
    const q = sp.get("search");
    return q ? { group: "Cases", title: `Search: ${q}` } : { group: "Workspace", title: "All Cases" };
  }
  return { group: "VIPL", title: "Workspace" };
}

export function AppLayout() {
  const { user, logout, can } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [open, setOpen] = useState(false);
  const [now, setNow] = useState(new Date());

  useEffect(() => {
    setOpen(false);
  }, [location]);

  useEffect(() => {
    // Minutes only, so a quarter-minute tick is enough to stay accurate
    // without re-rendering the header once a second all day.
    const id = setInterval(() => setNow(new Date()), 15000);
    return () => clearInterval(id);
  }, []);

  const nav = useQuery({
    queryKey: ["navigation", "sidebar"],
    queryFn: () => api.get<Sidebar>("/navigation/sidebar").then((r) => r.data),
    // Counts move as cases move; a minute is fresh enough for a menu.
    refetchInterval: 60000,
    staleTime: 30000,
  });

  const groups = STATIC_GROUPS.map((group) => ({
    ...group,
    items: group.items.filter(
      (item) =>
        !item.permission ||
        can(item.permission) ||
        (item.to === "/activity" && (can("activity.view_all") || can("audit.view"))) ||
        (item.to === "/admin" && (can("roles.manage") || can("settings.manage"))),
    ),
  })).filter((group) => group.items.length > 0);

  const desk = nav.data?.my_desk;
  const myOpen = (desk?.field_open ?? 0) + (desk?.office_open ?? 0);

  return (
    <div className="shell">
      <aside className={open ? "sidebar open" : "sidebar"}>
        <div className="brand">
          <Link to="/" className="brand-logo-wrap" aria-label="VIPL Home">
            <img
              src="/vipl-logo-sidebar.png"
              alt="VIPL — Investigating the Best"
              className="brand-logo"
            />
          </Link>
          <button
            className="mobile-close"
            onClick={() => setOpen(false)}
            aria-label="Close menu"
          >
            <X />
          </button>
        </div>

        <nav>
          <div className="nav-group">
            <small>Workspace</small>
            {can("dashboard.view") && (
              <NavLink to="/" end className={({ isActive }) => (isActive ? "active" : "")}>
                <Gauge />
                <span>Dashboard</span>
              </NavLink>
            )}
            {can("case.view") && (
              <>
                <NavLink
                  to="/my-cases"
                  className={({ isActive }) => (isActive ? "active" : "")}
                >
                  <Inbox />
                  <span>My Cases</span>
                  {myOpen > 0 && <em className="nav-count">{myOpen}</em>}
                </NavLink>
                <NavLink
                  to="/cases"
                  end
                  className={({ isActive }) => (isActive ? "active" : "")}
                >
                  <ClipboardList />
                  <span>All Cases</span>
                </NavLink>
              </>
            )}
            {can("import.view") && (
              <NavLink
                to="/imports"
                className={({ isActive }) => (isActive ? "active" : "")}
              >
                <FileInput />
                <span>Import Cases</span>
              </NavLink>
            )}
          </div>

          {(nav.data?.categories ?? []).map((category) => (
            <CategoryBranch key={category.category} category={category} />
          ))}

          {groups.map((group) => (
            <div className="nav-group" key={group.label}>
              <small>{group.label}</small>
              {group.items.map(({ label, to, icon: Icon }) => (
                <NavLink
                  key={label}
                  to={to}
                  className={({ isActive }) => (isActive ? "active" : "")}
                >
                  <Icon />
                  <span>{label}</span>
                </NavLink>
              ))}
            </div>
          ))}
        </nav>

        <div className="sidebar-foot">
          <div className="security">
            <ShieldCheck />
            <span>
              <b>Secure session</b>
              <small>Activity monitored and audit logged</small>
            </span>
          </div>
        </div>
      </aside>

      <div className="workspace">
        <header className="topbar">
          <button className="menu" onClick={() => setOpen(true)} aria-label="Open menu">
            <Menu />
          </button>

          <TopbarContext
            now={now}
            crumb={resolveBreadcrumb(
              location.pathname,
              location.search,
              nav.data?.categories ?? [],
            )}
          />

          <GlobalSearchBar categories={nav.data?.categories ?? []} />

          <div className="topbar-right">
            {can("case.view") && (
              <Link
                to="/my-cases"
                className="top-pill desk"
                title={
                  desk?.correction_required
                    ? `${myOpen} open on your desk (${desk.correction_required} needing correction)`
                    : `${myOpen} cases open on your desk`
                }
              >
                <Inbox size={14} />
                <span>My Desk</span>
                <b>{num(myOpen)}</b>
                {(desk?.correction_required ?? 0) > 0 && (
                  <em className="top-pill-warn">{desk!.correction_required}</em>
                )}
              </Link>
            )}

            {can("import.create") && (
              <Link to="/imports" className="top-pill amber top-hide-md" title="Import daily Excel sheet">
                <UploadCloud size={14} />
                <span>Import</span>
              </Link>
            )}

            {can("case.create") && (
              <Link to="/cases?new=1" className="top-pill brand top-hide-sm" title="Create new case">
                <Plus size={14} />
                <span>New case</span>
              </Link>
            )}

            <NotificationBell />

            <button
              type="button"
              className="user-menu"
              title={user?.employee_id ? "Open my profile" : undefined}
              onClick={() => {
                if (user?.employee_id) navigate(`/staff/${user.employee_id}`);
              }}
            >
              <span className="top-avatar-wrap">
                <StaffAvatar
                  employeeId={user?.employee_id}
                  name={user?.full_name || "User"}
                  hasPhoto={user?.has_profile_photo}
                  photoVersion={user?.profile_photo_name}
                />
                <i className="top-avatar-dot" aria-hidden="true" />
              </span>
              <span>
                <b>{user?.full_name}</b>
                <small>
                  {user?.is_super_admin ? "Super Admin" : user?.roles?.[0]?.name || "No role"}
                </small>
              </span>
            </button>

            <button
              className="icon-button"
              title="Sign out"
              aria-label="Sign out"
              onClick={async () => {
                await logout();
                navigate("/login");
              }}
            >
              <LogOut />
            </button>
          </div>
        </header>
        <main>
          <Outlet />
        </main>
      </div>
      {open && <div className="backdrop" onClick={() => setOpen(false)} />}
    </div>
  );
}

/**
 * One dynamic branch: Investigation or Death Claim, then the client list.
 *
 * Deliberately just names and counts. The status filters live on the case
 * list where they belong — a menu that also carries eight status rows per
 * company becomes a wall of text nobody reads, and the people using this all
 * day navigate by client first.
 */
function CategoryBranch({ category }: { category: NavCategory }) {
  const location = useLocation();
  const { can } = useAuth();
  const base = `/${category.slug}`;
  const onBranch = location.pathname.startsWith(base);
  const [expanded, setExpanded] = useState(onBranch);

  useEffect(() => {
    if (onBranch) setExpanded(true);
  }, [onBranch]);

  const Icon = CATEGORY_ICONS[category.icon] ?? ShieldCheck;
  const search = new URLSearchParams(location.search);
  const activeCompany = search.get("company_id");
  const activeCaseType = search.get("case_type_id");

  // These links are told apart by their query string, and NavLink matches on
  // pathname only — it would mark every form in the branch as active at once.
  // So the current one is worked out here and plain Links carry the class.
  //
  // One flat list of every form, named the way the agency names them. Nesting
  // them under company headings made the menu ragged — some companies had
  // children, most did not — and buried the forms people actually click.
  const forms = category.companies.flatMap((company) =>
    company.forms.map((form) => ({ ...form, company })),
  );

  return (
    <div className="nav-group nav-tree">
      <button
        className={expanded ? "nav-branch open" : "nav-branch"}
        onClick={() => setExpanded((v) => !v)}
        aria-expanded={expanded}
      >
        <Icon />
        <span>{category.label}</span>
        {category.total > 0 && <em className="nav-count">{category.total}</em>}
        <ChevronRight className="chevron" />
      </button>

      {expanded && (
        <div className="nav-children">
          <Link
            to={base}
            className={
              onBranch && !activeCompany ? "nav-leaf active" : "nav-leaf"
            }
          >
            <span>All {category.label.toLowerCase()} cases</span>
            {category.total > 0 && <em>{category.total}</em>}
          </Link>

          {/* Each queue imports its own sheet: the two arrive from different
              desks in different layouts, and mixing them was how rows ended
              up filed under the wrong kind of case. */}
          {can("import.create") && (
            <Link
              to={`/imports/${category.slug}`}
              className={
                location.pathname === `/imports/${category.slug}`
                  ? "nav-leaf active"
                  : "nav-leaf"
              }
            >
              <span>Import {category.label.toLowerCase()} cases</span>
            </Link>
          )}

          {forms.map((form) => {
            const active =
              activeCompany === form.company.id &&
              activeCaseType === form.case_type_id;
            return (
              <Link
                key={`${form.company.id}:${form.case_type_id}`}
                to={`${base}?company_id=${form.company.id}&case_type_id=${form.case_type_id}`}
                className={active ? "nav-form active" : "nav-form"}
                title={`${form.name} — ${form.company.name}`}
                aria-current={active ? "page" : undefined}
              >
                <span>
                  <b>{form.name}</b>
                  <small>{form.company.short_name}</small>
                </span>
                {form.count > 0 && <em>{form.count}</em>}
              </Link>
            );
          })}
        </div>
      )}
    </div>
  );
}

function TopbarContext({
  now,
  crumb,
}: {
  now: Date;
  crumb: { group: string; title: string };
}) {
  return (
    <div className="topbar-context">
      <div className="topbar-crumb" title={`${crumb.group} › ${crumb.title}`}>
        <span>{crumb.group}</span>
        <ChevronRight size={13} />
        <b>{crumb.title}</b>
      </div>
      <div className="live-time-inline">
        <i className="top-pulse-dot" aria-hidden="true" />
        <b>
          {now.toLocaleTimeString("en-IN", {
            hour: "2-digit",
            minute: "2-digit",
          })}
        </b>
        <span>
          ·{" "}
          {now.toLocaleDateString("en-IN", {
            weekday: "short",
            day: "2-digit",
            month: "short",
          })}
        </span>
      </div>
    </div>
  );
}

const QUICK_NAV_ITEMS: Array<{
  label: string;
  subtitle: string;
  to: string;
  keywords: string;
  permission?: string;
}> = [
  {
    label: "Dashboard",
    subtitle: "Operations analytics & overview",
    to: "/",
    keywords: "dashboard analytics overview home charts kpi",
    permission: "dashboard.view",
  },
  {
    label: "My Cases",
    subtitle: "Assigned field & office desk queue",
    to: "/my-cases",
    keywords: "my cases desk queue assigned tasks",
    permission: "case.view",
  },
  {
    label: "All Cases",
    subtitle: "Search & filter all case files",
    to: "/cases",
    keywords: "all cases list search investigations claims",
    permission: "case.view",
  },
  {
    label: "New Case",
    subtitle: "Create a manual case entry",
    to: "/cases?new=1",
    keywords: "new case create add manual",
    permission: "case.create",
  },
  {
    label: "Import Cases",
    subtitle: "Upload daily client Excel sheets",
    to: "/imports",
    keywords: "import excel csv upload master sheet",
    permission: "import.view",
  },
  {
    label: "Staff & HR",
    subtitle: "Team directory, presence & profiles",
    to: "/staff",
    keywords: "staff team employees investigators directory users people",
    permission: "staff.view",
  },
  {
    label: "Add Staff Member",
    subtitle: "Create employee profile & login",
    to: "/staff?new=1",
    keywords: "add staff create employee new user",
    permission: "staff.create",
  },
  {
    label: "HR Records",
    subtitle: "Departments, designations & leave",
    to: "/hr",
    keywords: "hr records departments designations leave holidays",
    permission: "hr.view",
  },
  {
    label: "Activity & Audit Logs",
    subtitle: "User activity, IP, GPS location & audit diffs",
    to: "/activity",
    keywords: "activity audit log location ip device history",
    permission: "activity.view_self",
  },
  {
    label: "Reports & Analytics",
    subtitle: "Status, insurer & team performance exports",
    to: "/reports",
    keywords: "reports analytics export excel company tat",
    permission: "reports.view",
  },
  {
    label: "Administration",
    subtitle: "System users, roles & settings",
    to: "/admin",
    keywords: "admin administration users roles permissions settings",
    permission: "users.manage",
  },
];

function GlobalSearchBar({ categories }: { categories: NavCategory[] }) {
  const { can } = useAuth();
  const navigate = useNavigate();
  const [term, setTerm] = useState("");
  const [open, setOpen] = useState(false);
  const [activeIdx, setActiveIdx] = useState(-1);
  const debounced = useDebounced(term.trim(), 200);
  const wrapRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const canCases = can("case.view");
  const canStaff = can("staff.view");

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        inputRef.current?.focus();
        setOpen(true);
      } else if (e.key === "Escape") {
        setOpen(false);
        setActiveIdx(-1);
        inputRef.current?.blur();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener("mousedown", onDocClick);
    return () => document.removeEventListener("mousedown", onDocClick);
  }, []);

  const casesQuery = useQuery({
    queryKey: ["top-search", "cases", debounced],
    enabled: canCases && debounced.length >= 2,
    staleTime: 15000,
    queryFn: () =>
      api
        .get<Page<CaseItem>>("/cases", {
          params: { search: debounced, page_size: 5 },
        })
        .then((r) => r.data),
  });

  const staffQuery = useQuery({
    queryKey: ["top-search", "staff", debounced],
    enabled: canStaff && debounced.length >= 2,
    staleTime: 20000,
    queryFn: () =>
      api
        .get<Page<Staff>>("/staff", {
          params: { search: debounced, page_size: 4 },
        })
        .then((r) => r.data),
  });

  const qLower = term.trim().toLowerCase();
  const pageHits =
    qLower.length >= 2
      ? QUICK_NAV_ITEMS.filter(
          (item) =>
            (!item.permission ||
              can(item.permission) ||
              (item.to === "/activity" && (can("activity.view_all") || can("audit.view"))) ||
              (item.to === "/admin" && (can("roles.manage") || can("settings.manage")))) &&
            (item.label.toLowerCase().includes(qLower) ||
              item.subtitle.toLowerCase().includes(qLower) ||
              item.keywords.includes(qLower)),
        ).slice(0, 4)
      : [];

  const queueHits =
    qLower.length >= 2
      ? categories
          .filter((cat) => can(cat.permission))
          .flatMap((cat) => [
            ...(cat.label.toLowerCase().includes(qLower)
              ? [
                  {
                    id: `cat-${cat.category}`,
                    label: cat.label,
                    sub: `${num(cat.total)} total cases`,
                    to: `/${cat.slug}`,
                  },
                ]
              : []),
            ...cat.companies
              .filter(
                (co) =>
                  co.name.toLowerCase().includes(qLower) ||
                  co.short_name.toLowerCase().includes(qLower) ||
                  co.code.toLowerCase().includes(qLower),
              )
              .map((co) => ({
                id: `co-${cat.category}-${co.id}`,
                label: `${co.short_name} — ${cat.label}`,
                sub: `${co.name} · ${num(co.count)} cases`,
                to: `/${cat.slug}?company_id=${co.id}`,
              })),
          ])
          .slice(0, 4)
      : [];

  const caseHits = casesQuery.data?.items ?? [];
  const staffHits = staffQuery.data?.items ?? [];

  const allTargets = [
    ...pageHits.map((p) => p.to),
    ...queueHits.map((q) => q.to),
    ...caseHits.map((c) => `/cases/${c.id}`),
    ...staffHits.map((s) => `/staff/${s.id}`),
  ];

  const showDropdown = open && term.trim().length >= 2;
  const searching = casesQuery.isFetching || staffQuery.isFetching;
  const hasAny =
    pageHits.length > 0 ||
    queueHits.length > 0 ||
    caseHits.length > 0 ||
    staffHits.length > 0;

  function goTo(path: string) {
    setOpen(false);
    setActiveIdx(-1);
    navigate(path);
  }

  function goToCaseSearch(query: string) {
    const clean = query.trim();
    if (!clean) return;
    goTo(`/cases?search=${encodeURIComponent(clean)}`);
  }

  let cursor = 0;

  return (
    <div className="top-search-wrap" ref={wrapRef}>
      <form
        className={showDropdown ? "top-search open" : "top-search"}
        onSubmit={(e) => {
          e.preventDefault();
          if (activeIdx >= 0 && allTargets[activeIdx]) {
            goTo(allTargets[activeIdx]);
            return;
          }
          if (caseHits.length === 1 && !pageHits.length && !staffHits.length && !queueHits.length) {
            goTo(`/cases/${caseHits[0].id}`);
          } else if (
            !caseHits.length &&
            (pageHits.length || queueHits.length || staffHits.length)
          ) {
            goTo(allTargets[0]);
          } else {
            goToCaseSearch(term);
          }
        }}
      >
        <Search size={15} className="top-search-ico" />
        <input
          ref={inputRef}
          type="search"
          aria-label="Global workspace search"
          placeholder="Search cases, insurers, staff or pages…"
          value={term}
          onFocus={() => setOpen(true)}
          onChange={(e) => {
            setTerm(e.target.value);
            setActiveIdx(-1);
            setOpen(true);
          }}
          onKeyDown={(e) => {
            if (!showDropdown || !allTargets.length) return;
            if (e.key === "ArrowDown") {
              e.preventDefault();
              setActiveIdx((i) => (i + 1) % allTargets.length);
            } else if (e.key === "ArrowUp") {
              e.preventDefault();
              setActiveIdx((i) => (i <= 0 ? allTargets.length - 1 : i - 1));
            }
          }}
        />
        {term ? (
          <button
            type="button"
            className="top-search-clear"
            aria-label="Clear search"
            onClick={() => {
              setTerm("");
              setActiveIdx(-1);
              inputRef.current?.focus();
            }}
          >
            <X size={13} />
          </button>
        ) : (
          <kbd className="top-search-kbd">Ctrl K</kbd>
        )}
      </form>

      {showDropdown && (
        <div className="top-search-popover" role="listbox" aria-label="Search suggestions">
          {!hasAny && searching ? (
            <div className="top-search-empty">Searching live records…</div>
          ) : !hasAny ? (
            <div className="top-search-empty">
              No direct matches for “{debounced}” — press Enter to filter Cases table.
            </div>
          ) : (
            <>
              {pageHits.length > 0 && (
                <div className="top-search-group">
                  <div className="top-search-head">
                    <span>Pages &amp; Modules</span>
                    <small>{pageHits.length} quick jump</small>
                  </div>
                  {pageHits.map((item) => {
                    const idx = cursor++;
                    return (
                      <button
                        key={item.to + item.label}
                        type="button"
                        className={
                          idx === activeIdx
                            ? "top-search-item selected"
                            : "top-search-item"
                        }
                        onClick={() => goTo(item.to)}
                      >
                        <div className="top-search-item-main">
                          <b>{item.label}</b>
                          <small>{item.subtitle}</small>
                        </div>
                        <ChevronRight size={14} className="muted" />
                      </button>
                    );
                  })}
                </div>
              )}

              {queueHits.length > 0 && (
                <div className="top-search-group">
                  <div className="top-search-head">
                    <span>Insurers &amp; Queues</span>
                    <small>{queueHits.length} matching</small>
                  </div>
                  {queueHits.map((q) => {
                    const idx = cursor++;
                    return (
                      <button
                        key={q.id}
                        type="button"
                        className={
                          idx === activeIdx
                            ? "top-search-item selected"
                            : "top-search-item"
                        }
                        onClick={() => goTo(q.to)}
                      >
                        <div className="top-search-item-main">
                          <b>{q.label}</b>
                          <small>{q.sub}</small>
                        </div>
                        <ChevronRight size={14} className="muted" />
                      </button>
                    );
                  })}
                </div>
              )}

              {caseHits.length > 0 && (
                <div className="top-search-group">
                  <div className="top-search-head">
                    <span>Cases</span>
                    <small>{num(casesQuery.data?.meta.total ?? caseHits.length)} found</small>
                  </div>
                  {caseHits.map((c) => {
                    const idx = cursor++;
                    return (
                      <button
                        key={c.id}
                        type="button"
                        className={
                          idx === activeIdx
                            ? "top-search-item selected"
                            : "top-search-item"
                        }
                        onClick={() => goTo(`/cases/${c.id}`)}
                      >
                        <div className="top-search-item-main">
                          <b>
                            {c.case_number} · {c.life_assured_name}
                          </b>
                          <small>
                            {c.company_code}
                            {c.policy_number ? ` · Policy ${c.policy_number}` : ""}
                            {c.krn_no ? ` · KRN ${c.krn_no}` : ""}
                          </small>
                        </div>
                        <Status value={c.status} label={c.status_label} />
                      </button>
                    );
                  })}
                </div>
              )}

              {staffHits.length > 0 && (
                <div className="top-search-group">
                  <div className="top-search-head">
                    <span>Staff</span>
                    <small>{staffHits.length} matching</small>
                  </div>
                  {staffHits.map((s) => {
                    const idx = cursor++;
                    return (
                      <button
                        key={s.id}
                        type="button"
                        className={
                          idx === activeIdx
                            ? "top-search-item selected"
                            : "top-search-item"
                        }
                        onClick={() => goTo(`/staff/${s.id}`)}
                      >
                        <div className="top-search-staff">
                          <StaffAvatar
                            employeeId={s.id}
                            name={s.full_name}
                            hasPhoto={s.has_profile_photo}
                            size="sm"
                          />
                          <div className="top-search-item-main">
                            <b>{s.full_name}</b>
                            <small>
                              {s.employee_code} · {s.staff_category.replaceAll("_", " ")}
                            </small>
                          </div>
                        </div>
                        <Online online={s.is_online} />
                      </button>
                    );
                  })}
                </div>
              )}
            </>
          )}

          {canCases && (
            <button
              type="button"
              className="top-search-foot"
              onClick={() => goToCaseSearch(term)}
            >
              <Search size={13} />
              <span>Filter All Cases by “{term.trim()}”</span>
              <ChevronRight size={14} />
            </button>
          )}
        </div>
      )}
    </div>
  );
}

function NotificationBell() {
  const client = useQueryClient();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  const [sound, setSound] = useState(soundEnabled);

  const count = useQuery({
    queryKey: ["notifications", "count"],
    queryFn: () =>
      api.get<{ unread: number; total: number }>("/notifications/count").then((r) => r.data),
    // A case moving through the workflow should be audible within seconds,
    // not at the next minute boundary.
    refetchInterval: 20000,
    refetchIntervalInBackground: true,
  });

  const list = useQuery({
    queryKey: ["notifications", "list"],
    enabled: open,
    queryFn: () =>
      api.get<Notification[]>("/notifications", { params: { limit: 20 } }).then((r) => r.data),
  });

  const markRead = useMutation({
    mutationFn: () => api.post("/notifications/read", {}),
    onSuccess: () => {
      client.invalidateQueries({ queryKey: ["notifications"] });
    },
  });

  useEffect(() => {
    if (!open) return;
    const onClick = (event: MouseEvent) => {
      if (ref.current && !ref.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener("mousedown", onClick);
    return () => document.removeEventListener("mousedown", onClick);
  }, [open]);

  const unread = count.data?.unread ?? 0;

  // Ring only when the number actually grows. The first reading after a
  // sign-in establishes the baseline, so a backlog of unread items does not
  // announce itself the moment the app opens.
  const known = useRef<number | null>(null);
  useEffect(() => {
    if (count.data === undefined) return;
    const previous = known.current;
    known.current = unread;
    if (previous !== null && unread > previous) playNotificationChime();
  }, [unread, count.data]);

  return (
    <div className="notification-wrap" ref={ref}>
      <button
        className="icon-button"
        aria-label={`Notifications${unread ? `, ${unread} unread` : ""}`}
        onClick={() => setOpen((v) => !v)}
      >
        <Bell />
        {unread > 0 && <span className="badge-count">{unread}</span>}
      </button>
      {open && (
        <div className="notification-panel">
          <header>
            <b>Notifications</b>
            <button
              className="text-link"
              onClick={() => {
                const next = !sound;
                setSound(next);
                setSoundEnabled(next);
                if (next) playNotificationChime();
              }}
              aria-pressed={sound}
              aria-label={
                sound ? "Turn notification sound off" : "Turn notification sound on"
              }
              title={sound ? "Sound is on" : "Sound is off"}
            >
              {sound ? <Volume2 /> : <VolumeX />}
            </button>
            {unread > 0 && (
              <button
                className="text-link"
                onClick={() => markRead.mutate()}
                disabled={markRead.isPending}
              >
                Mark all read
              </button>
            )}
          </header>
          <div className="notification-list">
            {list.isLoading ? (
              <p className="muted">Loading…</p>
            ) : !list.data?.length ? (
              <p className="muted">Nothing new right now.</p>
            ) : (
              list.data.map((n) => (
                <button
                  key={n.id}
                  className={n.is_read ? "notification" : "notification unread"}
                  onClick={() => {
                    setOpen(false);
                    if (n.link) navigate(n.link);
                  }}
                >
                  <b>{n.title}</b>
                  {n.body && <span>{n.body}</span>}
                  <small>{fmtDateTime(n.created_at)}</small>
                </button>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
}
