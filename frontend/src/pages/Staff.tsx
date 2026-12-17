import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, Building2, Camera, FileBadge2, Search, UserPlus } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { api, errorMessage } from "../api";
import { useAuth } from "../auth";
import { compressImageFile, formatFileSize } from "../imageCompress";
import { isValidEmail, isValidIdProofNumber, isValidPhone } from "../validation";
import {
  Card,
  Empty,
  ErrorState,
  Loading,
  Online,
  PageHeader,
  Pagination,
  StaffAvatar,
  Status,
} from "../components";
import {
  Field,
  Form,
  FormGrid,
  PermissionDenied,
  SelectInput,
  TextInput,
  useDebounced,
  useToast,
} from "../ui";
import {
  STAFF_CATEGORIES,
  asOptions,
  type Department,
  type Designation,
  type Page,
  type Role,
  type Staff,
  type StaffSummaryCounts,
} from "../types";
import { fmtDateTime } from "../components";

type StaffForm = {
  employee_code: string;
  first_name: string;
  last_name: string;
  email: string;
  mobile: string;
  password: string;
  staff_category: string;
  department_id: string;
  designation_id: string;
  city: string;
  state: string;
  joining_date: string;
  role_id: string;
  id_proof_type: string;
  id_proof_number: string;
};

const empty: StaffForm = {
  employee_code: "",
  first_name: "",
  last_name: "",
  email: "",
  mobile: "",
  password: "",
  staff_category: "FIELD",
  department_id: "",
  designation_id: "",
  city: "",
  state: "",
  joining_date: new Date().toISOString().slice(0, 10),
  role_id: "",
  id_proof_type: "",
  id_proof_number: "",
};

const ID_PROOF_TYPES = [
  "Aadhaar Card",
  "PAN Card",
  "Voter ID",
  "Driving Licence",
  "Passport",
  "Other",
];

export default function StaffPage() {
  const { can } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();
  const client = useQueryClient();
  const toast = useToast();
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState("");
  const [activeState, setActiveState] = useState("");
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState<StaffForm>(empty);
  const [photoFile, setPhotoFile] = useState<File | null>(null);
  const [photoPreview, setPhotoPreview] = useState<string | null>(null);
  const [idProofFile, setIdProofFile] = useState<File | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const photoInputRef = useRef<HTMLInputElement>(null);
  const idProofInputRef = useRef<HTMLInputElement>(null);
  const debounced = useDebounced(search);

  const canView = can("staff.view");
  const canCreate = can("staff.create");
  const canDisable = can("staff.disable");

  useEffect(() => {
    if (canCreate && searchParams.get("new") === "1") {
      setForm(empty);
      setPhotoFile(null);
      setPhotoPreview(null);
      setIdProofFile(null);
      setErrors({});
      setOpen(true);
      setSearchParams({}, { replace: true });
    }
  }, [canCreate, searchParams, setSearchParams]);

  useEffect(() => {
    if (!photoFile) {
      setPhotoPreview(null);
      return;
    }
    const url = URL.createObjectURL(photoFile);
    setPhotoPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [photoFile]);

  const departments = useQuery({
    queryKey: ["hr", "departments"],
    queryFn: () => api.get<Department[]>("/hr/departments").then((r) => r.data),
    enabled: canCreate,
  });
  const designations = useQuery({
    queryKey: ["hr", "designations"],
    queryFn: () =>
      api.get<Designation[]>("/hr/designations").then((r) => r.data),
    enabled: canCreate,
  });
  const roles = useQuery({
    queryKey: ["roles"],
    queryFn: () => api.get<Role[]>("/roles").then((r) => r.data),
    enabled: canCreate && can("roles.manage"),
  });

  const summary = useQuery({
    queryKey: ["staff-summary"],
    enabled: canView,
    refetchInterval: 45000,
    queryFn: () =>
      api.get<StaffSummaryCounts>("/staff/summary").then((r) => r.data),
  });

  const query = useQuery({
    queryKey: ["staff", debounced, category, activeState, page],
    enabled: canView,
    refetchInterval: 45000,
    queryFn: () =>
      api
        .get<Page<Staff>>("/staff", {
          params: {
            search: debounced || undefined,
            staff_category: category || undefined,
            active_state: activeState || undefined,
            page,
            page_size: 24,
          },
        })
        .then((r) => r.data),
  });

  const toggleStatus = useMutation({
    mutationFn: ({
      employeeId,
      action,
    }: {
      employeeId: string;
      action: "disable" | "enable";
    }) => api.post(`/staff/${employeeId}/${action}`).then((r) => r.data),
    onSuccess: (data: { message: string }) => {
      toast.success(data.message);
      client.invalidateQueries({ queryKey: ["staff"] });
      client.invalidateQueries({ queryKey: ["staff-summary"] });
    },
    onError: (e) => toast.error(errorMessage(e)),
  });

  const create = useMutation({
    mutationFn: async () => {
      const created = await api
        .post<{ id: string; message: string }>("/staff", {
          employee_code: form.employee_code,
          first_name: form.first_name,
          last_name: form.last_name || null,
          email: form.email,
          mobile: form.mobile || null,
          password: form.password || null,
          staff_category: form.staff_category,
          department_id: form.department_id || null,
          designation_id: form.designation_id || null,
          city: form.city || null,
          state: form.state || null,
          joining_date: form.joining_date || null,
          id_proof_type: form.id_proof_type || null,
          id_proof_number: form.id_proof_number || null,
          role_ids: form.role_id ? [form.role_id] : [],
          login_enabled: true,
        })
        .then((r) => r.data);

      const uploadErrors: string[] = [];
      if (photoFile) {
        try {
          const fd = new FormData();
          fd.append("file", photoFile);
          await api.post(`/staff/${created.id}/profile-photo`, fd, {
            headers: { "Content-Type": "multipart/form-data" },
          });
        } catch (err) {
          uploadErrors.push(`Photo: ${errorMessage(err)}`);
        }
      }
      if (idProofFile) {
        try {
          const fd = new FormData();
          fd.append("file", idProofFile);
          if (form.id_proof_type) fd.append("id_proof_type", form.id_proof_type);
          if (form.id_proof_number) fd.append("id_proof_number", form.id_proof_number);
          await api.post(`/staff/${created.id}/id-proof`, fd, {
            headers: { "Content-Type": "multipart/form-data" },
          });
        } catch (err) {
          uploadErrors.push(`ID proof: ${errorMessage(err)}`);
        }
      }
      return { ...created, uploadErrors };
    },
    onSuccess: (data) => {
      toast.success(data.message);
      for (const warn of data.uploadErrors) toast.error(warn);
      client.invalidateQueries({ queryKey: ["staff"] });
      client.invalidateQueries({ queryKey: ["staff-summary"] });
      client.invalidateQueries({ queryKey: ["users"] });
      setPhotoFile(null);
      setIdProofFile(null);
      setOpen(false);
    },
    onError: (e) => toast.error(errorMessage(e)),
  });

  if (!canView) return <PermissionDenied what="staff records" />;

  const set = <K extends keyof StaffForm>(key: K, value: StaffForm[K]) => {
    setForm((f) => ({ ...f, [key]: value }));
    setErrors((e) => (e[key] ? { ...e, [key]: "" } : e));
  };

  function submit() {
    const next: Record<string, string> = {};
    const code = form.employee_code.trim();
    if (!code) next.employee_code = "Employee code is required.";
    else if (!/^[A-Z0-9_-]{2,24}$/i.test(code))
      next.employee_code = "Use 2-24 letters, numbers, - or _.";
    if (form.first_name.trim().length < 2)
      next.first_name = "First name must be at least 2 characters.";
    if (!form.email.trim()) next.email = "Email is required.";
    else if (!isValidEmail(form.email)) next.email = "Enter a valid email address.";
    if (!isValidPhone(form.mobile))
      next.mobile = "Enter a valid 10-15 digit phone number.";
    if (form.password && form.password.length < 8)
      next.password = "Must be at least 8 characters, or leave blank.";
    const idErr = isValidIdProofNumber(form.id_proof_type, form.id_proof_number);
    if (idErr) next.id_proof_number = idErr;
    setErrors(next);
    if (Object.keys(next).length) {
      toast.error("Please fix the highlighted fields before creating staff.");
      return;
    }
    create.mutate();
  }

  const items = query.data?.items ?? [];

  if (open) {
    return (
      <>
        <button type="button" className="back" onClick={() => setOpen(false)}>
          <ArrowLeft /> Back to staff
        </button>
        <PageHeader
          title="Add staff member"
          subtitle="Creates the login account and the HR employee record together."
          actions={
            <>
              <button type="button" className="secondary" onClick={() => setOpen(false)}>
                Cancel
              </button>
              <button
                type="button"
                className="primary"
                onClick={submit}
                disabled={create.isPending}
              >
                {create.isPending ? "Creating…" : "Create staff"}
              </button>
            </>
          }
        />

        <Form onSubmit={submit}>
          <Card title="Account & Identity">
            <FormGrid>
              <Field label="Employee code" required error={errors.employee_code}>
                <TextInput
                  name="staff_employee_code"
                  autoComplete="off"
                  value={form.employee_code}
                  onChange={(v) => set("employee_code", v.toUpperCase())}
                  placeholder="EMP1008"
                />
              </Field>
              <Field label="Category">
                <SelectInput
                  value={form.staff_category}
                  onChange={(v) => set("staff_category", v)}
                  options={asOptions(STAFF_CATEGORIES)}
                  allowEmpty={false}
                />
              </Field>
              <Field label="First name" required error={errors.first_name}>
                <TextInput
                  name="staff_first_name"
                  autoComplete="given-name"
                  value={form.first_name}
                  onChange={(v) => set("first_name", v)}
                />
              </Field>
              <Field label="Last name">
                <TextInput
                  name="staff_last_name"
                  autoComplete="family-name"
                  value={form.last_name}
                  onChange={(v) => set("last_name", v)}
                />
              </Field>
              <Field label="Email" required error={errors.email}>
                <TextInput
                  type="email"
                  name="staff_email"
                  autoComplete="off"
                  value={form.email}
                  onChange={(v) => set("email", v)}
                />
              </Field>
              <Field label="Mobile" error={errors.mobile}>
                <TextInput
                  name="staff_mobile"
                  autoComplete="off"
                  placeholder="10-digit phone number"
                  value={form.mobile}
                  onChange={(v) => set("mobile", v)}
                />
              </Field>
              <Field
                label="Password"
                error={errors.password}
                hint="Leave blank to generate a temporary password."
              >
                <TextInput
                  type="password"
                  name="staff_password"
                  autoComplete="new-password"
                  value={form.password}
                  onChange={(v) => set("password", v)}
                />
              </Field>
              <Field label="Role">
                <SelectInput
                  value={form.role_id}
                  onChange={(v) => set("role_id", v)}
                  placeholder="No role yet"
                  options={(roles.data ?? []).map((r) => ({
                    value: r.id,
                    label: r.name,
                  }))}
                />
              </Field>
            </FormGrid>
          </Card>

          <Card title="Employment, Location & ID Proof">
            <FormGrid>
              <Field label="Department">
                <SelectInput
                  value={form.department_id}
                  onChange={(v) => set("department_id", v)}
                  placeholder="Unassigned"
                  options={(departments.data ?? []).map((d) => ({
                    value: d.id,
                    label: d.name,
                  }))}
                />
              </Field>
              <Field label="Designation">
                <SelectInput
                  value={form.designation_id}
                  onChange={(v) => set("designation_id", v)}
                  placeholder="Unassigned"
                  options={(designations.data ?? []).map((d) => ({
                    value: d.id,
                    label: d.name,
                  }))}
                />
              </Field>
              <Field label="Base city">
                <TextInput value={form.city} onChange={(v) => set("city", v)} />
              </Field>
              <Field label="State">
                <TextInput value={form.state} onChange={(v) => set("state", v)} />
              </Field>
              <Field label="Joining date">
                <TextInput
                  type="date"
                  value={form.joining_date}
                  onChange={(v) => set("joining_date", v)}
                />
              </Field>
              <Field label="ID proof type">
                <SelectInput
                  value={form.id_proof_type}
                  onChange={(v) => set("id_proof_type", v)}
                  placeholder="Select ID type"
                  options={ID_PROOF_TYPES.map((t) => ({ value: t, label: t }))}
                />
              </Field>
              <Field label="ID proof number" error={errors.id_proof_number} span={2}>
                <TextInput
                  value={form.id_proof_number}
                  onChange={(v) => set("id_proof_number", v)}
                  placeholder="e.g. ABCDE1234F"
                />
              </Field>
            </FormGrid>
          </Card>

          <Card title="Photo & KYC Document Uploads">
            <FormGrid>
              <Field label="Profile photo (optional)">
                <div className="staff-photo-uploader">
                  <span className={`avatar ${photoPreview ? "has-photo" : ""}`}>
                    {photoPreview ? (
                      <img src={photoPreview} alt="Preview" className="staff-photo-thumb" />
                    ) : (
                      (form.first_name[0] || "S").toUpperCase()
                    )}
                  </span>
                  <div>
                    <strong>
                      {photoFile
                        ? `${photoFile.name} (${formatFileSize(photoFile.size)})`
                        : "Upload staff photo"}
                    </strong>
                    <small>Auto-compressed cleanly for top bar &amp; directory.</small>
                  </div>
                  <input
                    ref={photoInputRef}
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    style={{ display: "none" }}
                    onChange={async (e) => {
                      const picked = e.target.files?.[0];
                      if (picked) {
                        const res = await compressImageFile(picked, { maxDimension: 512, quality: 0.8 });
                        setPhotoFile(res.file);
                      } else {
                        setPhotoFile(null);
                      }
                    }}
                  />
                  <button
                    type="button"
                    className="secondary small"
                    onClick={() => photoInputRef.current?.click()}
                  >
                    <Camera /> {photoFile ? "Change" : "Choose photo"}
                  </button>
                </div>
              </Field>
              <Field label="ID proof document / photo (optional)">
                <div className="staff-photo-uploader">
                  <FileBadge2 size={24} style={{ color: "var(--muted)" }} />
                  <div>
                    <strong>
                      {idProofFile
                        ? `${idProofFile.name} (${formatFileSize(idProofFile.size)})`
                        : "Attach ID proof"}
                    </strong>
                    <small>Aadhaar, PAN or ID scan (images auto-compressed cleanly).</small>
                  </div>
                  <input
                    ref={idProofInputRef}
                    type="file"
                    accept="image/png,image/jpeg,image/webp,.pdf"
                    style={{ display: "none" }}
                    onChange={async (e) => {
                      const picked = e.target.files?.[0];
                      if (picked) {
                        const res = await compressImageFile(picked, { maxDimension: 1400, quality: 0.8 });
                        setIdProofFile(res.file);
                      } else {
                        setIdProofFile(null);
                      }
                    }}
                  />
                  <button
                    type="button"
                    className="secondary small"
                    onClick={() => idProofInputRef.current?.click()}
                  >
                    {idProofFile ? "Change" : "Choose file"}
                  </button>
                </div>
              </Field>
            </FormGrid>
          </Card>

          <div className="sticky-save">
            <span>Review details above, then create the account and HR profile.</span>
            <div className="actions">
              <button type="button" className="secondary" onClick={() => setOpen(false)}>
                Cancel
              </button>
              <button type="submit" className="primary" disabled={create.isPending}>
                {create.isPending ? "Creating…" : "Create staff"}
              </button>
            </div>
          </div>
        </Form>
      </>
    );
  }

  return (
    <>
      <PageHeader
        eyebrow="Team & presence"
        title="Staff management"
        subtitle="Team access, availability, workload and HR controls in one place."
        actions={
          <div className="actions">
            {can("hr.view") && (
              <Link to="/hr" className="secondary">
                <Building2 /> HR Records
              </Link>
            )}
            {canCreate && (
              <button
                className="primary"
                onClick={() => {
                  setForm(empty);
                  setPhotoFile(null);
                  setIdProofFile(null);
                  setErrors({});
                  setOpen(true);
                }}
              >
                <UserPlus /> Add staff
              </button>
            )}
          </div>
        }
      />

      <div className="pbi-kpis">
        <button
          type="button"
          className={`pbi-kpi green pbi-kpi-btn ${activeState === "ACTIVE" ? "kpi-selected" : ""}`}
          onClick={() => {
            setActiveState((s) => (s === "ACTIVE" ? "" : "ACTIVE"));
            setPage(1);
          }}
        >
          <div className="pbi-kpi-top">
            <span>Active (Online)</span>
          </div>
          <strong>{summary.data?.active_online ?? items.filter((x) => x.is_online).length}</strong>
          <small>
            Field {summary.data?.field_active ?? 0} · Office {summary.data?.office_active ?? 0}
          </small>
        </button>

        <button
          type="button"
          className={`pbi-kpi amber pbi-kpi-btn ${activeState === "INACTIVE" ? "kpi-selected" : ""}`}
          onClick={() => {
            setActiveState((s) => (s === "INACTIVE" ? "" : "INACTIVE"));
            setPage(1);
          }}
        >
          <div className="pbi-kpi-top">
            <span>Inactive (Offline)</span>
          </div>
          <strong>
            {summary.data?.inactive_offline ??
              items.filter((x) => x.is_active && !x.is_online).length}
          </strong>
          <small>Enabled accounts currently offline</small>
        </button>

        <button
          type="button"
          className={`pbi-kpi pbi-kpi-btn ${activeState === "" ? "kpi-selected" : ""}`}
          onClick={() => {
            setActiveState("");
            setPage(1);
          }}
        >
          <div className="pbi-kpi-top">
            <span>Total staff</span>
          </div>
          <strong>{summary.data?.total_staff ?? query.data?.meta.total ?? items.length}</strong>
          <small>
            {summary.data?.disabled_accounts
              ? `${summary.data.disabled_accounts} disabled account(s)`
              : "All accounts active"}
          </small>
        </button>

        <div className="pbi-kpi purple">
          <div className="pbi-kpi-top">
            <span>Page workload</span>
          </div>
          <strong>{items.reduce((a, x) => a + x.open_cases, 0)}</strong>
          <small>{items.reduce((a, x) => a + x.overdue_cases, 0)} overdue across page</small>
        </div>
      </div>

      <Card>
        <div className="filters">
          <div className="search">
            <Search />
            <input
              placeholder="Search employee, email or code…"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
            />
          </div>
          <SelectInput
            value={category}
            onChange={(v) => {
              setCategory(v);
              setPage(1);
            }}
            placeholder="All categories"
            options={asOptions(STAFF_CATEGORIES)}
          />
          <SelectInput
            value={activeState}
            onChange={(v) => {
              setActiveState(v);
              setPage(1);
            }}
            placeholder="All active states"
            options={[
              { value: "ACTIVE", label: "Active (Online)" },
              { value: "INACTIVE", label: "Inactive (Offline)" },
              { value: "DISABLED", label: "Account Disabled" },
            ]}
          />
        </div>

        {query.isLoading ? (
          <Loading />
        ) : query.isError ? (
          <ErrorState
            message={errorMessage(query.error)}
            retry={() => query.refetch()}
          />
        ) : !items.length ? (
          <Empty
            title="No staff found"
            detail="Adjust the filters, or add your first team member."
          />
        ) : (
          <>
            <div className="staff-grid">
              {items.map((s) => {
                const stateKey = s.active_state || (s.is_online ? "ACTIVE" : "INACTIVE");
                const stateLabel =
                  stateKey === "DISABLED"
                    ? "Disabled"
                    : s.is_online
                      ? "Active"
                      : "Inactive";
                const stateClass =
                  stateKey === "DISABLED"
                    ? "staff-card state-disabled"
                    : s.is_online
                      ? "staff-card state-active"
                      : "staff-card state-inactive";
                return (
                  <article className={stateClass} key={s.id}>
                    <div className="staff-top">
                      <StaffAvatar
                        employeeId={s.id}
                        name={s.full_name}
                        hasPhoto={s.has_profile_photo}
                        photoVersion={s.profile_photo_name}
                      />
                      <Online online={s.is_online} label={stateLabel} />
                    </div>
                    <h3>{s.full_name}</h3>
                    <p>{s.designation || s.staff_category.replace("_", " ")}</p>
                    <span className="employee-code">{s.employee_code}</span>
                    <div className="presence-meta">
                      {stateKey === "ACTIVE" && s.active_since ? (
                        <span>Active since {fmtDateTime(s.active_since)}</span>
                      ) : stateKey === "INACTIVE" && s.inactive_since ? (
                        <span>Inactive since {fmtDateTime(s.inactive_since)}</span>
                      ) : stateKey === "DISABLED" && s.account_status_changed_at ? (
                        <span>Disabled on {fmtDateTime(s.account_status_changed_at)}</span>
                      ) : s.last_activity_at ? (
                        <span>Last seen {fmtDateTime(s.last_activity_at)}</span>
                      ) : (
                        <span>Never signed in yet</span>
                      )}
                    </div>
                    <div className="staff-stats">
                      <span>
                        <b>{s.open_cases}</b>Open
                      </span>
                      <span>
                        <b>{s.completed_cases}</b>Completed
                      </span>
                      <span>
                        <b>{s.overdue_cases}</b>Overdue
                      </span>
                    </div>
                    <div className="staff-foot">
                      <Status value={stateKey} label={stateLabel} />
                      <div className="actions">
                        {canDisable && (
                          <button
                            type="button"
                            className="secondary small"
                            disabled={toggleStatus.isPending}
                            onClick={() =>
                              toggleStatus.mutate({
                                employeeId: s.id,
                                action: s.is_active ? "disable" : "enable",
                              })
                            }
                          >
                            {s.is_active ? "Disable" : "Enable"}
                          </button>
                        )}
                        <Link className="text-link" to={`/staff/${s.id}?tab=presence`}>
                          History
                        </Link>
                        <Link className="text-link" to={`/staff/${s.id}`}>
                          Profile
                        </Link>
                      </div>
                    </div>
                  </article>
                );
              })}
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
    </>
  );
}
