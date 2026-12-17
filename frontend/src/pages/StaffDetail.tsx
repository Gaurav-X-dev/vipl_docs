import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowLeft,
  Camera,
  Download,
  FileBadge2,
  KeyRound,
  Pencil,
  Power,
  ShieldCheck,
  Upload,
} from "lucide-react";
import { useRef, useState } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import { api, errorMessage } from "../api";
import { useAuth } from "../auth";
import { compressImageFile, formatFileSize } from "../imageCompress";
import {
  isValidEmail,
  isValidIdProofNumber,
  isValidIfsc,
  isValidPhone,
  isValidPinCode,
} from "../validation";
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
  fmtDate,
  fmtDateTime,
  useProtectedBlobUrl,
} from "../components";
import {
  Checkbox,
  ConfirmDialog,
  Field,
  Form,
  FormGrid,
  SelectInput,
  Tabs,
  TextArea,
  TextInput,
  useToast,
} from "../ui";
import {
  EMPLOYMENT_STATUSES,
  GENDERS,
  STAFF_CATEGORIES,
  asOptions,
  titleCase,
} from "../types";
import type {
  CaseItem,
  Department,
  Designation,
  Page,
  Role,
  StaffActiveHistory,
  StaffDetail as StaffDetailType,
  StaffPerformance,
} from "../types";

type SessionRow = {
  id: string;
  ip_address?: string;
  device_label?: string;
  started_at: string;
  last_seen_at: string;
  ended_at?: string;
  is_active: boolean;
};

type LoginAttemptRow = {
  id: string;
  email: string;
  successful: boolean;
  failure_reason?: string;
  ip_address?: string;
  created_at: string;
};

const ID_PROOF_OPTIONS = [
  "Aadhaar Card",
  "PAN Card",
  "Voter ID",
  "Driving Licence",
  "Passport",
  "Other",
].map((t) => ({ value: t, label: t }));

type ProfileForm = {
  first_name: string;
  last_name: string;
  gender: string;
  date_of_birth: string;
  email: string;
  mobile: string;
  alternate_mobile: string;
  staff_category: string;
  employment_status: string;
  department_id: string;
  designation_id: string;
  joining_date: string;
  address_line1: string;
  address_line2: string;
  city: string;
  state: string;
  pin_code: string;
  base_city: string;
  base_state: string;
  id_proof_type: string;
  id_proof_number: string;
  bank_account_name: string;
  bank_name: string;
  bank_account_number: string;
  bank_ifsc: string;
  notes: string;
  role_ids: string[];
};

const EMPTY_PROFILE: ProfileForm = {
  first_name: "",
  last_name: "",
  gender: "UNDISCLOSED",
  date_of_birth: "",
  email: "",
  mobile: "",
  alternate_mobile: "",
  staff_category: "FIELD",
  employment_status: "ACTIVE",
  department_id: "",
  designation_id: "",
  joining_date: "",
  address_line1: "",
  address_line2: "",
  city: "",
  state: "",
  pin_code: "",
  base_city: "",
  base_state: "",
  id_proof_type: "",
  id_proof_number: "",
  bank_account_name: "",
  bank_name: "",
  bank_account_number: "",
  bank_ifsc: "",
  notes: "",
  role_ids: [],
};

export default function StaffDetail() {
  const { id = "" } = useParams();
  const [searchParams, setSearchParams] = useSearchParams();
  const { user, can, refreshUser } = useAuth();
  const client = useQueryClient();
  const toast = useToast();
  const [tab, setTab] = useState(searchParams.get("tab") || "overview");
  const [page, setPage] = useState(1);
  const [confirm, setConfirm] = useState<"disable" | "enable" | "reset" | null>(
    null,
  );
  const [photoNonce, setPhotoNonce] = useState("1");
  const photoInputRef = useRef<HTMLInputElement>(null);
  const [idProofOpen, setIdProofOpen] = useState(false);
  const [idProofType, setIdProofType] = useState("");
  const [idProofNumber, setIdProofNumber] = useState("");
  const [idProofFile, setIdProofFile] = useState<File | null>(null);
  const idProofFileRef = useRef<HTMLInputElement>(null);
  const [editOpen, setEditOpen] = useState(false);
  const [editForm, setEditForm] = useState<ProfileForm>(EMPTY_PROFILE);
  const [editErrors, setEditErrors] = useState<Record<string, string>>({});
  const canEditPerm = can("staff.edit");

  const selectTab = (next: string) => {
    setTab(next);
    if (next === "overview") setSearchParams({});
    else setSearchParams({ tab: next });
  };

  const detail = useQuery({
    queryKey: ["staff", id],
    refetchInterval: 45000,
    queryFn: () =>
      api.get<StaffDetailType>(`/staff/${id}`).then((r) => r.data),
  });

  const activeHistory = useQuery({
    queryKey: ["staff", id, "active-history"],
    enabled: tab === "presence" || tab === "overview",
    refetchInterval: 45000,
    queryFn: () =>
      api
        .get<StaffActiveHistory>(`/staff/${id}/active-history`)
        .then((r) => r.data),
  });

  const cases = useQuery({
    queryKey: ["staff", id, "cases", page],
    enabled: tab === "cases",
    queryFn: () =>
      api
        .get<Page<CaseItem>>(`/staff/${id}/cases`, {
          params: { page, page_size: 15 },
        })
        .then((r) => r.data),
  });

  const performance = useQuery({
    queryKey: ["staff", id, "performance"],
    enabled: tab === "performance",
    queryFn: () =>
      api
        .get<StaffPerformance>(`/staff/${id}/performance`)
        .then((r) => r.data),
  });

  const sessions = useQuery({
    queryKey: ["staff", id, "activity"],
    enabled: tab === "activity",
    queryFn: () =>
      api.get<SessionRow[]>(`/staff/${id}/activity`).then((r) => r.data),
  });

  const attempts = useQuery({
    queryKey: ["staff", id, "attempts"],
    enabled: tab === "activity",
    queryFn: () =>
      api
        .get<LoginAttemptRow[]>(`/staff/${id}/login-attempts`)
        .then((r) => r.data),
  });

  const toggle = useMutation({
    mutationFn: (action: "disable" | "enable") =>
      api.post(`/staff/${id}/${action}`).then((r) => r.data),
    onSuccess: () => {
      toast.success("Account updated.");
      client.invalidateQueries({ queryKey: ["staff"] });
      setConfirm(null);
    },
    onError: (e) => {
      toast.error(errorMessage(e));
      setConfirm(null);
    },
  });

  const reset = useMutation({
    mutationFn: () =>
      api
        .post(`/staff/${id}/reset-password`, {
          user_id: detail.data?.user_id,
          require_change_on_login: true,
        })
        .then((r) => r.data as { message: string; detail?: string }),
    onSuccess: (data) => {
      toast.success(data.detail || data.message);
      setConfirm(null);
    },
    onError: (e) => {
      toast.error(errorMessage(e));
      setConfirm(null);
    },
  });

  const departments = useQuery({
    queryKey: ["hr", "departments"],
    enabled: canEditPerm && editOpen,
    queryFn: () => api.get<Department[]>("/hr/departments").then((r) => r.data),
  });
  const designations = useQuery({
    queryKey: ["hr", "designations"],
    enabled: canEditPerm && editOpen,
    queryFn: () => api.get<Designation[]>("/hr/designations").then((r) => r.data),
  });
  const rolesQuery = useQuery({
    queryKey: ["roles"],
    enabled: canEditPerm && editOpen && can("roles.manage"),
    queryFn: () => api.get<Role[]>("/roles").then((r) => r.data),
  });

  const uploadPhoto = useMutation({
    mutationFn: async (file: File) => {
      const { file: ready, compressedBytes } = await compressImageFile(file, {
        maxDimension: 512,
        quality: 0.8,
      });
      const fd = new FormData();
      fd.append("file", ready);
      const res = await api
        .post<{ message: string }>(`/staff/${id}/profile-photo`, fd, {
          headers: { "Content-Type": "multipart/form-data" },
        })
        .then((r) => r.data);
      return { ...res, compressedBytes };
    },
    onSuccess: async (data) => {
      toast.success(`${data.message} (${formatFileSize(data.compressedBytes)})`);
      setPhotoNonce(String(Date.now()));
      client.invalidateQueries({ queryKey: ["staff"] });
      client.invalidateQueries({ queryKey: ["users"] });
      if (user?.employee_id === id) {
        await refreshUser();
      }
    },
    onError: (e) => toast.error(errorMessage(e)),
  });

  const uploadIdProof = useMutation({
    mutationFn: async () => {
      if (!idProofFile) throw new Error("Choose an ID proof image or PDF file.");
      const { file: ready, compressedBytes } = await compressImageFile(idProofFile, {
        maxDimension: 1400,
        quality: 0.8,
      });
      const fd = new FormData();
      fd.append("file", ready);
      if (idProofType.trim()) fd.append("id_proof_type", idProofType.trim());
      if (idProofNumber.trim()) fd.append("id_proof_number", idProofNumber.trim());
      const res = await api
        .post<{ message: string }>(`/staff/${id}/id-proof`, fd, {
          headers: { "Content-Type": "multipart/form-data" },
        })
        .then((r) => r.data);
      return { ...res, compressedBytes };
    },
    onSuccess: (data) => {
      toast.success(`${data.message} (${formatFileSize(data.compressedBytes)})`);
      setPhotoNonce(String(Date.now()));
      setIdProofFile(null);
      setIdProofOpen(false);
      client.invalidateQueries({ queryKey: ["staff"] });
    },
    onError: (e) => toast.error(errorMessage(e)),
  });

  const saveProfile = useMutation({
    mutationFn: async () => {
      const s = detail.data;
      const isSuperAdmin = Boolean(s?.roles.includes("Super Admin"));
      const body: Record<string, unknown> = {
        first_name: editForm.first_name.trim(),
        last_name: editForm.last_name.trim() || null,
        gender: editForm.gender,
        date_of_birth: editForm.date_of_birth || null,
        email: editForm.email.trim(),
        mobile: editForm.mobile.trim() || null,
        alternate_mobile: editForm.alternate_mobile.trim() || null,
        staff_category: editForm.staff_category,
        employment_status: editForm.employment_status,
        department_id: editForm.department_id || null,
        designation_id: editForm.designation_id || null,
        joining_date: editForm.joining_date || null,
        address_line1: editForm.address_line1.trim() || null,
        address_line2: editForm.address_line2.trim() || null,
        city: editForm.city.trim() || null,
        state: editForm.state.trim() || null,
        pin_code: editForm.pin_code.trim() || null,
        base_city: editForm.base_city.trim() || null,
        base_state: editForm.base_state.trim() || null,
        id_proof_type: editForm.id_proof_type.trim() || null,
        id_proof_number: editForm.id_proof_number.trim() || null,
        bank_account_name: editForm.bank_account_name.trim() || null,
        bank_name: editForm.bank_name.trim() || null,
        bank_account_number: editForm.bank_account_number.trim() || null,
        bank_ifsc: editForm.bank_ifsc.trim().toUpperCase() || null,
        notes: editForm.notes.trim() || null,
      };
      if (!isSuperAdmin && can("roles.manage")) {
        body.role_ids = editForm.role_ids;
      }
      return api.patch<{ message: string }>(`/staff/${id}`, body).then((r) => r.data);
    },
    onSuccess: async (data) => {
      toast.success(data.message);
      setEditOpen(false);
      client.invalidateQueries({ queryKey: ["staff"] });
      client.invalidateQueries({ queryKey: ["users"] });
      if (user?.employee_id === id) {
        await refreshUser();
      }
    },
    onError: (e) => toast.error(errorMessage(e)),
  });

  const idProofIsImage =
    Boolean(detail.data?.has_id_proof) &&
    !/\.pdf$/i.test(detail.data?.id_proof_filename || "");
  const idProofPreviewUrl = useProtectedBlobUrl(
    idProofIsImage ? `/staff/${id}/id-proof` : null,
    `${detail.data?.id_proof_filename || "0"}-${photoNonce}`,
  );

  async function downloadIdProof() {
    try {
      const res = await api.get(`/staff/${id}/id-proof`, { responseType: "blob" });
      const url = URL.createObjectURL(res.data as Blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = detail.data?.id_proof_filename || "id-proof";
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (e) {
      toast.error(errorMessage(e));
    }
  }

  if (detail.isLoading) return <Loading />;
  if (detail.isError || !detail.data)
    return <ErrorState message={errorMessage(detail.error)} />;

  const s = detail.data;
  const canEdit = can("staff.edit");
  const canDisable = can("staff.disable");

  function openEditModal() {
    const fallbackFirst = s.full_name.trim().split(/\s+/)[0] || "";
    const fallbackLast = s.full_name.trim().split(/\s+/).slice(1).join(" ");
    setEditForm({
      first_name: s.first_name || fallbackFirst,
      last_name: s.last_name ?? fallbackLast,
      gender: s.gender || "UNDISCLOSED",
      date_of_birth: s.date_of_birth ? String(s.date_of_birth).slice(0, 10) : "",
      email: s.email || "",
      mobile: s.mobile || "",
      alternate_mobile: s.alternate_mobile || "",
      staff_category: s.staff_category || "FIELD",
      employment_status: s.employment_status || "ACTIVE",
      department_id: s.department_id || "",
      designation_id: s.designation_id || "",
      joining_date: s.joining_date ? String(s.joining_date).slice(0, 10) : "",
      address_line1: s.address_line1 || "",
      address_line2: s.address_line2 || "",
      city: s.city || "",
      state: s.state || "",
      pin_code: s.pin_code || "",
      base_city: s.base_city || "",
      base_state: s.base_state || "",
      id_proof_type: s.id_proof_type || "",
      id_proof_number: s.id_proof_number || "",
      bank_account_name: s.bank_account_name || "",
      bank_name: s.bank_name || "",
      bank_account_number: s.bank_account_number || "",
      bank_ifsc: s.bank_ifsc || "",
      notes: s.notes || "",
      role_ids: s.role_ids || [],
    });
    setEditErrors({});
    setEditOpen(true);
  }

  const setField = <K extends keyof ProfileForm>(key: K, val: ProfileForm[K]) => {
    setEditForm((prev) => ({ ...prev, [key]: val }));
    setEditErrors((e) => (e[key] ? { ...e, [key]: "" } : e));
  };

  function submitProfileEdit() {
    const next: Record<string, string> = {};
    if (editForm.first_name.trim().length < 2)
      next.first_name = "First name must be at least 2 characters.";
    if (!editForm.email.trim()) next.email = "Email is required.";
    else if (!isValidEmail(editForm.email)) next.email = "Enter a valid email address.";
    if (!isValidPhone(editForm.mobile))
      next.mobile = "Enter a valid 10-15 digit phone number.";
    if (!isValidPhone(editForm.alternate_mobile))
      next.alternate_mobile = "Enter a valid 10-15 digit alternate phone number.";
    if (!isValidPinCode(editForm.pin_code))
      next.pin_code = "PIN code must be 6 digits.";
    if (!isValidIfsc(editForm.bank_ifsc))
      next.bank_ifsc = "IFSC must be 11 characters (e.g. HDFC0001234).";
    const idErr = isValidIdProofNumber(editForm.id_proof_type, editForm.id_proof_number);
    if (idErr) next.id_proof_number = idErr;
    setEditErrors(next);
    if (Object.keys(next).length) {
      toast.error("Please fix the highlighted profile fields before saving.");
      return;
    }
    saveProfile.mutate();
  }

  if (editOpen) {
    return (
      <>
        <button type="button" className="back" onClick={() => setEditOpen(false)}>
          <ArrowLeft /> Back to {s.full_name}
        </button>
        <PageHeader
          title={`Edit ${s.full_name}`}
          subtitle="Update personal, contact, employment, ID proof and bank payout details."
          actions={
            <>
              <button type="button" className="secondary" onClick={() => setEditOpen(false)}>
                Cancel
              </button>
              <button
                type="button"
                className="primary"
                disabled={saveProfile.isPending}
                onClick={submitProfileEdit}
              >
                {saveProfile.isPending ? "Saving…" : "Save changes"}
              </button>
            </>
          }
        />

        <Form onSubmit={submitProfileEdit}>
          <Card title="Personal & Contact Information">
            <FormGrid>
              <Field label="First name" required error={editErrors.first_name}>
                <TextInput value={editForm.first_name} onChange={(v) => setField("first_name", v)} />
              </Field>
              <Field label="Last name">
                <TextInput value={editForm.last_name} onChange={(v) => setField("last_name", v)} />
              </Field>
              <Field label="Email" required error={editErrors.email}>
                <TextInput type="email" value={editForm.email} onChange={(v) => setField("email", v)} />
              </Field>
              <Field label="Mobile" error={editErrors.mobile}>
                <TextInput value={editForm.mobile} onChange={(v) => setField("mobile", v)} />
              </Field>
              <Field label="Alternate mobile" error={editErrors.alternate_mobile}>
                <TextInput
                  value={editForm.alternate_mobile}
                  onChange={(v) => setField("alternate_mobile", v)}
                />
              </Field>
              <Field label="Gender">
                <SelectInput
                  value={editForm.gender}
                  onChange={(v) => setField("gender", v)}
                  allowEmpty={false}
                  options={asOptions(GENDERS)}
                />
              </Field>
              <Field label="Date of birth">
                <TextInput
                  type="date"
                  value={editForm.date_of_birth}
                  onChange={(v) => setField("date_of_birth", v)}
                />
              </Field>
            </FormGrid>
          </Card>

          <Card title="Employment & Office Setup">
            <FormGrid>
              <Field label="Joining date">
                <TextInput
                  type="date"
                  value={editForm.joining_date}
                  onChange={(v) => setField("joining_date", v)}
                />
              </Field>
              <Field label="Staff category">
                <SelectInput
                  value={editForm.staff_category}
                  onChange={(v) => setField("staff_category", v)}
                  allowEmpty={false}
                  options={asOptions(STAFF_CATEGORIES)}
                />
              </Field>
              <Field label="Employment status">
                <SelectInput
                  value={editForm.employment_status}
                  onChange={(v) => setField("employment_status", v)}
                  allowEmpty={false}
                  options={asOptions(EMPLOYMENT_STATUSES)}
                />
              </Field>
              <Field label="Department">
                <SelectInput
                  value={editForm.department_id}
                  onChange={(v) => setField("department_id", v)}
                  placeholder="Unassigned"
                  options={(departments.data ?? []).map((d) => ({ value: d.id, label: d.name }))}
                />
              </Field>
              <Field label="Designation">
                <SelectInput
                  value={editForm.designation_id}
                  onChange={(v) => setField("designation_id", v)}
                  placeholder="Unassigned"
                  options={(designations.data ?? []).map((d) => ({ value: d.id, label: d.name }))}
                />
              </Field>
            </FormGrid>
          </Card>

          <Card title="Location & Address">
            <FormGrid>
              <Field label="Address line 1">
                <TextInput
                  value={editForm.address_line1}
                  onChange={(v) => setField("address_line1", v)}
                />
              </Field>
              <Field label="Address line 2">
                <TextInput
                  value={editForm.address_line2}
                  onChange={(v) => setField("address_line2", v)}
                />
              </Field>
              <Field label="City">
                <TextInput value={editForm.city} onChange={(v) => setField("city", v)} />
              </Field>
              <Field label="State">
                <TextInput value={editForm.state} onChange={(v) => setField("state", v)} />
              </Field>
              <Field label="PIN code" error={editErrors.pin_code}>
                <TextInput value={editForm.pin_code} onChange={(v) => setField("pin_code", v)} />
              </Field>
              <Field label="Base location city">
                <TextInput value={editForm.base_city} onChange={(v) => setField("base_city", v)} />
              </Field>
              <Field label="Base location state">
                <TextInput value={editForm.base_state} onChange={(v) => setField("base_state", v)} />
              </Field>
            </FormGrid>
          </Card>

          <Card title="Identity & Bank Details">
            <FormGrid>
              <Field label="ID proof type">
                <SelectInput
                  value={editForm.id_proof_type}
                  onChange={(v) => setField("id_proof_type", v)}
                  placeholder="Select type"
                  options={ID_PROOF_OPTIONS}
                />
              </Field>
              <Field label="ID proof number" error={editErrors.id_proof_number}>
                <TextInput
                  value={editForm.id_proof_number}
                  onChange={(v) => setField("id_proof_number", v)}
                />
              </Field>
              <Field label="Bank account holder">
                <TextInput
                  value={editForm.bank_account_name}
                  onChange={(v) => setField("bank_account_name", v)}
                />
              </Field>
              <Field label="Bank name">
                <TextInput value={editForm.bank_name} onChange={(v) => setField("bank_name", v)} />
              </Field>
              <Field label="Bank account number">
                <TextInput
                  value={editForm.bank_account_number}
                  onChange={(v) => setField("bank_account_number", v)}
                />
              </Field>
              <Field label="IFSC code" error={editErrors.bank_ifsc}>
                <TextInput
                  value={editForm.bank_ifsc}
                  onChange={(v) => setField("bank_ifsc", v.toUpperCase())}
                />
              </Field>
              <Field label="Notes" span={2}>
                <TextArea rows={2} value={editForm.notes} onChange={(v) => setField("notes", v)} />
              </Field>
            </FormGrid>
          </Card>

          {!s.roles.includes("Super Admin") && can("roles.manage") && (rolesQuery.data ?? []).length > 0 && (
            <Card title="Assigned Roles">
              <div className="checkbox-list">
                {(rolesQuery.data ?? []).map((role) => (
                  <Checkbox
                    key={role.id}
                    checked={editForm.role_ids.includes(role.id)}
                    onChange={(checked) =>
                      setField(
                        "role_ids",
                        checked
                          ? [...editForm.role_ids, role.id]
                          : editForm.role_ids.filter((r) => r !== role.id),
                      )
                    }
                    label={role.name}
                  />
                ))}
              </div>
            </Card>
          )}

          <div className="sticky-save">
            <span>Every profile edit is recorded in the audit log.</span>
            <div className="actions">
              <button type="button" className="secondary" onClick={() => setEditOpen(false)}>
                Cancel
              </button>
              <button
                type="submit"
                className="primary"
                disabled={saveProfile.isPending}
              >
                {saveProfile.isPending ? "Saving…" : "Save changes"}
              </button>
            </div>
          </div>
        </Form>
      </>
    );
  }

  if (idProofOpen) {
    return (
      <>
        <button type="button" className="back" onClick={() => setIdProofOpen(false)}>
          <ArrowLeft /> Back to {s.full_name}
        </button>
        <PageHeader
          title={`Upload ID proof — ${s.full_name}`}
          subtitle="Attach Aadhaar, PAN, Voter ID or official verification document."
          actions={
            <>
              <button type="button" className="secondary" onClick={() => setIdProofOpen(false)}>
                Cancel
              </button>
              <button
                type="button"
                className="primary"
                disabled={uploadIdProof.isPending || !idProofFile}
                onClick={() => uploadIdProof.mutate()}
              >
                {uploadIdProof.isPending ? "Uploading…" : "Save ID proof"}
              </button>
            </>
          }
        />
        <Card>
          <Form onSubmit={() => uploadIdProof.mutate()}>
            <FormGrid>
              <Field label="ID proof type">
                <SelectInput
                  value={idProofType}
                  onChange={setIdProofType}
                  placeholder="Select type"
                  options={ID_PROOF_OPTIONS}
                />
              </Field>
              <Field label="ID number">
                <TextInput
                  value={idProofNumber}
                  onChange={setIdProofNumber}
                  placeholder="Document number"
                />
              </Field>
              <Field label="Document / photo file" required span={2}>
                <div className="staff-photo-uploader">
                  <FileBadge2 size={24} style={{ color: "var(--muted)" }} />
                  <div>
                    <strong>
                      {idProofFile
                        ? `${idProofFile.name} (${formatFileSize(idProofFile.size)})`
                        : "Choose JPG, PNG, WebP or PDF"}
                    </strong>
                    <small>Images are automatically compressed cleanly for fast storage.</small>
                  </div>
                  <input
                    ref={idProofFileRef}
                    type="file"
                    accept="image/png,image/jpeg,image/webp,.pdf"
                    style={{ display: "none" }}
                    onChange={async (e) => {
                      const picked = e.target.files?.[0];
                      if (picked) {
                        const res = await compressImageFile(picked, {
                          maxDimension: 1400,
                          quality: 0.8,
                        });
                        setIdProofFile(res.file);
                      } else {
                        setIdProofFile(null);
                      }
                    }}
                  />
                  <button
                    type="button"
                    className="secondary small"
                    onClick={() => idProofFileRef.current?.click()}
                  >
                    Choose file
                  </button>
                </div>
              </Field>
            </FormGrid>
          </Form>
        </Card>
      </>
    );
  }

  return (
    <>
      <Link to="/staff" className="back">
        <ArrowLeft /> Back to staff
      </Link>
      <PageHeader
        title={s.full_name}
        subtitle={`${s.employee_code} · ${s.designation || titleCase(s.staff_category)}`}
        actions={
          <>
            {canEdit && (
              <button type="button" className="secondary" onClick={openEditModal}>
                <Pencil /> Edit details
              </button>
            )}
            {canEdit && (
              <button
                className="secondary"
                onClick={() => setConfirm("reset")}
                disabled={!s.user_id}
              >
                <KeyRound /> Reset password
              </button>
            )}
            {canDisable && (
              <button
                className={s.is_active ? "danger" : "primary"}
                onClick={() => setConfirm(s.is_active ? "disable" : "enable")}
              >
                <Power /> {s.is_active ? "Disable account" : "Enable account"}
              </button>
            )}
          </>
        }
      />

      <div className="case-hero">
        <div>
          <StaffAvatar
            employeeId={s.id}
            name={s.full_name}
            hasPhoto={s.has_profile_photo}
            photoVersion={`${s.profile_photo_name || "0"}-${photoNonce}`}
            size="lg"
          />
          <span>
            <b>{s.email || "No email"}</b>
            <small>{s.mobile || "No mobile"}</small>
          </span>
        </div>
        <div>
          <Online
            online={s.is_online}
            label={
              !s.is_active ? "Disabled" : s.is_online ? "Active" : "Inactive"
            }
          />
          <small>
            {s.is_online && s.active_since
              ? `Since ${fmtDateTime(s.active_since)}`
              : !s.is_online && s.inactive_since
                ? `Since ${fmtDateTime(s.inactive_since)}`
                : "No recent pulse"}
          </small>
        </div>
        <div>
          <span>Open cases</span>
          <b>{s.open_cases}</b>
        </div>
        <div>
          <span>Completed</span>
          <b>{s.completed_cases}</b>
        </div>
        <div>
          <span>Overdue</span>
          <b className={s.overdue_cases ? "danger-text" : ""}>
            {s.overdue_cases}
          </b>
        </div>
      </div>

      <Tabs
        tabs={[
          { key: "overview", label: "Overview" },
          { key: "presence", label: "Active / Inactive history" },
          { key: "cases", label: "Cases" },
          { key: "performance", label: "Performance" },
          { key: "activity", label: "Login activity" },
        ]}
        active={tab}
        onChange={selectTab}
      />

      {tab === "overview" && (
        <div className="detail-grid">
          <Card title="Employment">
            <dl className="details">
              {[
                ["Employee code", s.employee_code],
                ["Department", s.department],
                ["Designation", s.designation],
                ["Category", titleCase(s.staff_category)],
                ["Employment status", titleCase(s.employment_status)],
                ["Reporting manager", s.reporting_manager],
                ["Joining date", fmtDate(s.joining_date)],
                ["Exit date", s.exit_date ? fmtDate(s.exit_date) : null],
              ].map(([k, v]) => (
                <div key={String(k)}>
                  <dt>{k}</dt>
                  <dd>{v || "—"}</dd>
                </div>
              ))}
            </dl>
          </Card>
          <Card title="Contact & location">
            <dl className="details">
              {[
                ["Email", s.email],
                ["Mobile", s.mobile],
                ["Alternate mobile", s.alternate_mobile],
                ["Address", [s.address_line1, s.address_line2].filter(Boolean).join(", ")],
                ["City / State", [s.city, s.state].filter(Boolean).join(", ")],
                ["PIN code", s.pin_code],
                ["Base location", [s.base_city, s.base_state].filter(Boolean).join(", ")],
              ].map(([k, v]) => (
                <div key={String(k)}>
                  <dt>{k}</dt>
                  <dd>{v || "—"}</dd>
                </div>
              ))}
            </dl>
          </Card>
          <Card title="Access & live presence">
            <dl className="details">
              <div>
                <dt>Account status</dt>
                <dd>
                  <Status
                    value={s.is_active ? "ACTIVE" : "DISABLED"}
                    label={s.is_active ? "Account Active" : "Disabled"}
                  />
                </dd>
              </div>
              <div>
                <dt>Live presence</dt>
                <dd>
                  <Online
                    online={s.is_online}
                    label={s.is_online ? "Active now" : "Inactive"}
                  />
                </dd>
              </div>
              <div>
                <dt>Active since</dt>
                <dd>{fmtDateTime(s.active_since ?? undefined)}</dd>
              </div>
              <div>
                <dt>Inactive since</dt>
                <dd>{fmtDateTime(s.inactive_since ?? undefined)}</dd>
              </div>
              <div>
                <dt>Active today</dt>
                <dd>{activeHistory.data?.active_display_today || "0m"}</dd>
              </div>
              <div>
                <dt>Roles</dt>
                <dd>{s.roles.join(", ") || "No role assigned"}</dd>
              </div>
              <div>
                <dt>Login enabled</dt>
                <dd>{s.login_enabled ? "Yes" : "No"}</dd>
              </div>
              <div>
                <dt>Last login</dt>
                <dd>{fmtDateTime(s.last_login_at)}</dd>
              </div>
              <div>
                <dt>Last activity</dt>
                <dd>{fmtDateTime(s.last_activity_at)}</dd>
              </div>
              <div>
                <dt>Last logout</dt>
                <dd>{fmtDateTime(s.last_logout_at)}</dd>
              </div>
              <div>
                <dt>Last login IP</dt>
                <dd>{s.last_login_ip || "—"}</dd>
              </div>
            </dl>
          </Card>
          <Card
            title="Photo & ID proof"
            className="wide"
            action={
              canEdit && (
                <div className="actions">
                  <input
                    ref={photoInputRef}
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    style={{ display: "none" }}
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) uploadPhoto.mutate(f);
                      e.target.value = "";
                    }}
                  />
                  <button
                    type="button"
                    className="secondary small"
                    disabled={uploadPhoto.isPending}
                    onClick={() => photoInputRef.current?.click()}
                  >
                    <Camera />{" "}
                    {uploadPhoto.isPending
                      ? "Uploading…"
                      : s.has_profile_photo
                        ? "Change photo"
                        : "Upload photo"}
                  </button>
                  <button
                    type="button"
                    className="secondary small"
                    onClick={() => {
                      setIdProofType(s.id_proof_type || "");
                      setIdProofNumber(s.id_proof_number || "");
                      setIdProofFile(null);
                      setIdProofOpen(true);
                    }}
                  >
                    <Upload /> {s.has_id_proof ? "Replace ID proof" : "Upload ID proof"}
                  </button>
                </div>
              )
            }
          >
            <div className="id-proof-card">
              <div style={{ display: "flex", alignItems: "center", gap: 14 }}>
                <StaffAvatar
                  employeeId={s.id}
                  name={s.full_name}
                  hasPhoto={s.has_profile_photo}
                  photoVersion={`${s.profile_photo_name || "0"}-${photoNonce}`}
                  size="lg"
                />
                <div>
                  <b>
                    {s.has_profile_photo
                      ? `Profile photo (${formatFileSize(s.profile_photo_size_bytes) || "compressed"})`
                      : "No profile photo yet"}
                  </b>
                  <small style={{ display: "block", color: "var(--muted)", marginTop: 2 }}>
                    ID type: {s.id_proof_type || "—"} · Number: {s.id_proof_number || "—"}
                    {s.has_id_proof && s.id_proof_size_bytes
                      ? ` · File: ${formatFileSize(s.id_proof_size_bytes)}`
                      : ""}
                  </small>
                  {s.has_id_proof && (
                    <button
                      type="button"
                      className="text-link"
                      style={{ marginTop: 6, display: "inline-flex", alignItems: "center", gap: 4 }}
                      onClick={downloadIdProof}
                    >
                      <Download size={13} /> Download {s.id_proof_filename || "ID proof"}
                    </button>
                  )}
                </div>
              </div>
              {idProofPreviewUrl ? (
                <img
                  src={idProofPreviewUrl}
                  alt="Staff ID proof"
                  className="id-proof-preview"
                />
              ) : (
                !s.has_id_proof && (
                  <span style={{ fontSize: 12.5, color: "var(--muted)", display: "inline-flex", alignItems: "center", gap: 6 }}>
                    <FileBadge2 size={16} /> No ID document uploaded yet
                  </span>
                )
              )}
            </div>
          </Card>
          <Card title="Bank & KYC details">
            <dl className="details">
              {[
                ["ID proof type", s.id_proof_type],
                ["ID number", s.id_proof_number],
                ["Account holder", s.bank_account_name],
                ["Bank name", s.bank_name],
                ["Account number", s.bank_account_number],
                ["IFSC code", s.bank_ifsc],
              ].map(([k, v]) => (
                <div key={String(k)}>
                  <dt>{k}</dt>
                  <dd>{v || "—"}</dd>
                </div>
              ))}
            </dl>
          </Card>
          {s.notes && (
            <Card title="Notes" className="wide">
              <p className="wrap">{s.notes}</p>
            </Card>
          )}
        </div>
      )}

      {tab === "presence" && (
        <>
          <div className="kpi-grid compact">
            <Card className="kpi green">
              <div>
                <span>Current state</span>
                <strong>
                  {!s.is_active
                    ? "Disabled"
                    : s.is_online
                      ? "Active"
                      : "Inactive"}
                </strong>
                <small>
                  {s.is_online && s.active_since
                    ? `Active since ${fmtDateTime(s.active_since)}`
                    : s.inactive_since
                      ? `Inactive since ${fmtDateTime(s.inactive_since)}`
                      : "No activity recorded yet"}
                </small>
              </div>
            </Card>
            <Card className="kpi navy">
              <div>
                <span>Active today</span>
                <strong>{activeHistory.data?.active_display_today || "0m"}</strong>
                <small>Cumulative active duration today</small>
              </div>
            </Card>
            <Card className="kpi amber">
              <div>
                <span>Last heartbeat</span>
                <strong>{fmtDateTime(s.last_activity_at)}</strong>
                <small>Last login {fmtDateTime(s.last_login_at)}</small>
              </div>
            </Card>
            <Card className="kpi">
              <div>
                <span>Recorded changes</span>
                <strong>{activeHistory.data?.total_transitions ?? 0}</strong>
                <small>Active / Inactive &amp; account toggles</small>
              </div>
            </Card>
          </div>
          <Card title="When Active &amp; When Inactive timeline">
            {activeHistory.isLoading ? (
              <Loading />
            ) : activeHistory.isError ? (
              <ErrorState
                message={errorMessage(activeHistory.error)}
                retry={() => activeHistory.refetch()}
              />
            ) : !activeHistory.data?.events.length ? (
              <Empty
                title="No active/inactive history yet"
                detail="Transitions will appear as soon as this staff member signs in, goes idle, signs out, or is enabled/disabled."
              />
            ) : (
              <div className="table-scroll">
                <table>
                  <thead>
                    <tr>
                      <th>State</th>
                      <th>Changed at</th>
                      <th>Ended at</th>
                      <th>Duration</th>
                      <th>Reason / Detail</th>
                      <th>IP</th>
                    </tr>
                  </thead>
                  <tbody>
                    {activeHistory.data.events.map((ev) => (
                      <tr key={ev.id}>
                        <td>
                          <Status value={ev.state} label={ev.state.replace("_", " ")} />
                        </td>
                        <td>{fmtDateTime(ev.occurred_at)}</td>
                        <td>
                          {ev.is_current ? (
                            <b>Now (ongoing)</b>
                          ) : (
                            fmtDateTime(ev.ended_at ?? undefined)
                          )}
                        </td>
                        <td>{ev.duration_display || "—"}</td>
                        <td>
                          <div>{ev.summary}</div>
                          {ev.detail && <small>{ev.detail}</small>}
                        </td>
                        <td>{ev.ip_address || "—"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
        </>
      )}

      {tab === "cases" && (
        <Card title="Assigned cases">
          {cases.isLoading ? (
            <Loading />
          ) : cases.isError ? (
            <ErrorState message={errorMessage(cases.error)} />
          ) : !cases.data?.items.length ? (
            <Empty title="No cases assigned" />
          ) : (
            <>
              <div className="table-scroll">
                <table className="case-table">
                  <thead>
                    <tr>
                      <th>Case</th>
                      <th>Life assured</th>
                      <th>Company</th>
                      <th>Status</th>
                      <th>TAT</th>
                      <th>Received</th>
                    </tr>
                  </thead>
                  <tbody>
                    {cases.data.items.map((c) => (
                      <tr key={c.id}>
                        <td>
                          <Link to={`/cases/${c.id}`}>
                            <b>{c.case_number}</b>
                          </Link>
                          <small>{c.case_type_name}</small>
                        </td>
                        <td>{c.life_assured_name}</td>
                        <td>
                          <span className="company-chip">{c.company_code}</span>
                        </td>
                        <td>
                          <Status value={c.status} label={c.status_label} />
                        </td>
                        <td>
                          <Status value={c.tat_state} />
                        </td>
                        <td>{fmtDate(c.received_at)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <Pagination
                page={cases.data.meta.page}
                totalPages={cases.data.meta.total_pages}
                onPage={setPage}
              />
            </>
          )}
        </Card>
      )}

      {tab === "performance" && (
        <Card title="Performance">
          {performance.isLoading ? (
            <Loading />
          ) : performance.isError ? (
            <ErrorState message={errorMessage(performance.error)} />
          ) : performance.data ? (
            <div className="kpi-grid compact">
              {[
                ["Assigned", performance.data.assigned],
                ["Work in progress", performance.data.in_progress],
                ["Report in progress", performance.data.report_in_progress],
                ["Pending", performance.data.pending],
                ["Completed", performance.data.completed],
                ["Overdue", performance.data.overdue],
                ["Positive", performance.data.positive],
                ["Negative", performance.data.negative],
                ["Suspicious", performance.data.suspicious],
                ["Completion rate", `${performance.data.completion_rate}%`],
              ].map(([label, value]) => (
                <Card className="kpi" key={String(label)}>
                  <div>
                    <span>{label}</span>
                    <strong>{value}</strong>
                  </div>
                </Card>
              ))}
            </div>
          ) : (
            <Empty title="No performance data" />
          )}
        </Card>
      )}

      {tab === "activity" && (
        <>
          <Card title="Sessions">
            {sessions.isLoading ? (
              <Loading />
            ) : !sessions.data?.length ? (
              <Empty title="No sessions recorded" />
            ) : (
              <div className="table-scroll">
                <table>
                  <thead>
                    <tr>
                      <th>Started</th>
                      <th>Last seen</th>
                      <th>Ended</th>
                      <th>Device</th>
                      <th>IP</th>
                      <th>State</th>
                    </tr>
                  </thead>
                  <tbody>
                    {sessions.data.map((row) => (
                      <tr key={row.id}>
                        <td>{fmtDateTime(row.started_at)}</td>
                        <td>{fmtDateTime(row.last_seen_at)}</td>
                        <td>{fmtDateTime(row.ended_at)}</td>
                        <td>{row.device_label || "—"}</td>
                        <td>{row.ip_address || "—"}</td>
                        <td>
                          <Status value={row.is_active ? "ACTIVE" : "ENDED"} />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
          <Card title="Login attempts">
            {attempts.isLoading ? (
              <Loading />
            ) : !attempts.data?.length ? (
              <Empty title="No login attempts recorded" />
            ) : (
              <div className="table-scroll">
                <table>
                  <thead>
                    <tr>
                      <th>When</th>
                      <th>Result</th>
                      <th>Reason</th>
                      <th>IP</th>
                    </tr>
                  </thead>
                  <tbody>
                    {attempts.data.map((row) => (
                      <tr key={row.id}>
                        <td>{fmtDateTime(row.created_at)}</td>
                        <td>
                          <Status
                            value={row.successful ? "SUCCESS" : "FAILED"}
                          />
                        </td>
                        <td>{row.failure_reason || "—"}</td>
                        <td>{row.ip_address || "—"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
          <p className="audit-footnote">
            <ShieldCheck /> The green online indicator is driven by the activity
            heartbeat, not by a sticky flag set at login.
          </p>
        </>
      )}

      <ConfirmDialog
        open={confirm === "disable"}
        title="Disable this account?"
        message={`${s.full_name} will be signed out and will not be able to log in. Their case history is retained.`}
        confirmLabel="Disable account"
        danger
        busy={toggle.isPending}
        onConfirm={() => toggle.mutate("disable")}
        onClose={() => setConfirm(null)}
      />
      <ConfirmDialog
        open={confirm === "enable"}
        title="Enable this account?"
        message={`${s.full_name} will be able to sign in again.`}
        confirmLabel="Enable account"
        busy={toggle.isPending}
        onConfirm={() => toggle.mutate("enable")}
        onClose={() => setConfirm(null)}
      />
      <ConfirmDialog
        open={confirm === "reset"}
        title="Reset password?"
        message="A temporary password is generated and shown once. All of this user's sessions are ended immediately."
        confirmLabel="Reset password"
        busy={reset.isPending}
        onConfirm={() => reset.mutate()}
        onClose={() => setConfirm(null)}
      />
    </>
  );
}
