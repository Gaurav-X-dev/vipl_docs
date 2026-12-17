import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowLeft,
  Camera,
  Pencil,
  Plus,
  Save,
  Search,
  ShieldCheck,
  Trash2,
  UserCog,
  UserPlus,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { api, errorMessage } from "../api";
import { useAuth } from "../auth";
import { compressImageFile, formatFileSize } from "../imageCompress";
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
  fmtDateTime,
} from "../components";
import {
  Checkbox,
  ConfirmDialog,
  Field,
  Form,
  FormGrid,
  PermissionDenied,
  Tabs,
  TextArea,
  TextInput,
  useToast,
} from "../ui";
import {
  titleCase,
  type AdminUser,
  type AppSetting,
  type Page,
  type Permission,
  type Role,
} from "../types";

export default function Admin() {
  const { can } = useAuth();
  const tabs = [
    can("users.manage") && { key: "users", label: "Users" },
    can("roles.manage") && { key: "roles", label: "Roles & permissions" },
    can("settings.manage") && { key: "settings", label: "Settings" },
  ].filter(Boolean) as { key: string; label: string }[];

  const [tab, setTab] = useState(tabs[0]?.key ?? "");

  if (!tabs.length) return <PermissionDenied what="administration" />;

  return (
    <>
      <PageHeader
        eyebrow="System control"
        title="Administration"
        subtitle="User accounts, the role-permission matrix, and application settings."
      />
      <Tabs tabs={tabs} active={tab} onChange={setTab} />
      {tab === "users" && <UsersTab />}
      {tab === "roles" && <RolesTab />}
      {tab === "settings" && <SettingsTab />}
    </>
  );
}

/* -------------------------------------------------------------- Users */
function UsersTab() {
  const { user, can, refreshUser } = useAuth();
  const client = useQueryClient();
  const toast = useToast();
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [editing, setEditing] = useState<AdminUser | null>(null);
  const [selectedRoles, setSelectedRoles] = useState<string[]>([]);
  const [photoTarget, setPhotoTarget] = useState<string | null>(null);
  const [photoVersion, setPhotoVersion] = useState("1");
  const photoInputRef = useRef<HTMLInputElement>(null);

  const roles = useQuery({
    queryKey: ["roles"],
    queryFn: () => api.get<Role[]>("/roles").then((r) => r.data),
  });

  const query = useQuery({
    queryKey: ["users", search, page],
    queryFn: () =>
      api
        .get<Page<AdminUser>>("/users", {
          params: { search: search || undefined, page, page_size: 25 },
        })
        .then((r) => r.data),
  });

  const save = useMutation({
    mutationFn: () =>
      api.put(`/users/${editing?.id}/roles`, { role_ids: selectedRoles }),
    onSuccess: () => {
      toast.success("Roles updated.");
      client.invalidateQueries({ queryKey: ["users"] });
      client.invalidateQueries({ queryKey: ["roles"] });
      setEditing(null);
    },
    onError: (e) => toast.error(errorMessage(e)),
  });

  const uploadPhoto = useMutation({
    mutationFn: async ({ employeeId, file }: { employeeId: string; file: File }) => {
      const { file: ready, compressedBytes } = await compressImageFile(file, {
        maxDimension: 512,
        quality: 0.8,
      });
      const form = new FormData();
      form.append("file", ready);
      const res = await api
        .post<{ message: string }>(`/staff/${employeeId}/profile-photo`, form, {
          headers: { "Content-Type": "multipart/form-data" },
        })
        .then((r) => r.data);
      return { ...res, employeeId, compressedBytes };
    },
    onSuccess: async (data) => {
      toast.success(`${data.message} (${formatFileSize(data.compressedBytes)})`);
      setPhotoVersion(String(Date.now()));
      client.invalidateQueries({ queryKey: ["users"] });
      client.invalidateQueries({ queryKey: ["staff"] });
      if (user?.employee_id && data.employeeId === user.employee_id) {
        await refreshUser();
      }
    },
    onError: (e) => toast.error(errorMessage(e)),
  });

  function openEdit(user: AdminUser) {
    const ids = (roles.data ?? [])
      .filter((r) => user.roles.includes(r.name))
      .map((r) => r.id);
    setSelectedRoles(ids);
    setEditing(user);
  }

  if (editing) {
    return (
      <>
        <button type="button" className="back" onClick={() => setEditing(null)}>
          <ArrowLeft /> Back to system users
        </button>
        <PageHeader
          title={`Roles for ${editing.full_name}`}
          subtitle="Permissions are the union of every assigned role."
          actions={
            <>
              <button type="button" className="secondary" onClick={() => setEditing(null)}>
                Cancel
              </button>
              <button
                type="button"
                className="primary"
                onClick={() => save.mutate()}
                disabled={save.isPending}
              >
                {save.isPending ? "Saving…" : "Save roles"}
              </button>
            </>
          }
        />
        <Card title="Select assigned roles">
          <div className="checkbox-list">
            {(roles.data ?? []).map((role) => (
              <Checkbox
                key={role.id}
                checked={selectedRoles.includes(role.id)}
                onChange={(checked) =>
                  setSelectedRoles((list) =>
                    checked
                      ? [...list, role.id]
                      : list.filter((id) => id !== role.id),
                  )
                }
                label={`${role.name} — ${role.description}`}
              />
            ))}
          </div>
        </Card>
      </>
    );
  }

  return (
    <>
      <input
        ref={photoInputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp"
        style={{ display: "none" }}
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file && photoTarget) {
            uploadPhoto.mutate({ employeeId: photoTarget, file });
          }
          e.target.value = "";
        }}
      />
      <Card
        title="System users"
        action={
          can("staff.create") && (
            <Link to="/staff?new=1" className="primary">
              <UserPlus /> Add staff &amp; login
            </Link>
          )
        }
      >
        <div className="filters">
          <div className="search">
            <Search />
            <input
              placeholder="Search name or email…"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
            />
          </div>
        </div>
        {query.isLoading ? (
          <Loading />
        ) : query.isError ? (
          <ErrorState message={errorMessage(query.error)} />
        ) : !query.data?.items.length ? (
          <Empty title="No users found" />
        ) : (
          <>
            <div className="table-scroll">
              <table>
                <thead>
                  <tr>
                    <th>User</th>
                    <th>Category</th>
                    <th>Roles</th>
                    <th>Availability</th>
                    <th>Last login</th>
                    <th>Account</th>
                    <th aria-label="Actions" />
                  </tr>
                </thead>
                <tbody>
                  {query.data.items.map((u) => (
                    <tr key={u.id}>
                      <td>
                        <div className="user-person-cell">
                          <StaffAvatar
                            employeeId={u.employee_id}
                            name={u.full_name}
                            hasPhoto={u.has_profile_photo}
                            photoVersion={photoVersion}
                            size="sm"
                          />
                          <div>
                            {u.employee_id ? (
                              <Link className="table-link" to={`/staff/${u.employee_id}`}>
                                {u.full_name}
                              </Link>
                            ) : (
                              <b>{u.full_name}</b>
                            )}
                            <small>{u.email}</small>
                          </div>
                        </div>
                      </td>
                      <td>{titleCase(u.staff_category)}</td>
                      <td className="wrap">
                        {u.is_super_admin ? (
                          <span className="inline-ok">
                            <ShieldCheck /> Super Admin
                          </span>
                        ) : (
                          u.roles.join(", ") || "—"
                        )}
                      </td>
                      <td>
                        <Online online={u.is_online} />
                      </td>
                      <td>{fmtDateTime(u.last_login_at)}</td>
                      <td>
                        <Status
                          value={
                            u.is_active && u.login_enabled
                              ? "ACTIVE"
                              : "INACTIVE"
                          }
                        />
                      </td>
                      <td>
                        <div className="row-actions">
                          {u.employee_id && can("staff.edit") && (
                            <button
                              type="button"
                              className="icon-button"
                              title="Upload profile photo"
                              onClick={() => {
                                setPhotoTarget(u.employee_id!);
                                photoInputRef.current?.click();
                              }}
                            >
                              <Camera />
                            </button>
                          )}
                          {!u.is_super_admin && (
                            <button
                              type="button"
                              className="icon-button"
                              title="Change roles"
                              onClick={() => openEdit(u)}
                            >
                              <UserCog />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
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

/* -------------------------------------------------------------- Roles */
type RoleFormState = {
  id?: string;
  isSystem?: boolean;
  code: string;
  name: string;
  description: string;
  is_active: boolean;
  permission_codes: string[];
};

const EMPTY_ROLE_FORM: RoleFormState = {
  code: "",
  name: "",
  description: "",
  is_active: true,
  permission_codes: [],
};

function slugRoleCode(name: string): string {
  return name
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 48);
}

function RolesTab() {
  const client = useQueryClient();
  const toast = useToast();
  const [editing, setEditing] = useState<Role | null>(null);
  const [granted, setGranted] = useState<string[]>([]);
  const [roleModal, setRoleModal] = useState<RoleFormState | null>(null);
  const [codeEdited, setCodeEdited] = useState(false);
  const [deleting, setDeleting] = useState<Role | null>(null);

  const roles = useQuery({
    queryKey: ["roles"],
    queryFn: () => api.get<Role[]>("/roles").then((r) => r.data),
  });
  const permissions = useQuery({
    queryKey: ["permissions"],
    queryFn: () => api.get<Permission[]>("/permissions").then((r) => r.data),
  });

  const grouped = useMemo(() => {
    const map = new Map<string, Permission[]>();
    for (const p of permissions.data ?? []) {
      map.set(p.module, [...(map.get(p.module) ?? []), p]);
    }
    return [...map.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  }, [permissions.data]);

  const save = useMutation({
    mutationFn: () =>
      api.put(`/roles/${editing?.id}/permissions`, {
        permission_codes: granted,
      }),
    onSuccess: () => {
      toast.success("Permissions updated.");
      client.invalidateQueries({ queryKey: ["roles"] });
      setEditing(null);
    },
    onError: (e) => toast.error(errorMessage(e)),
  });

  const saveRole = useMutation({
    mutationFn: async (state: RoleFormState) => {
      const payload = {
        code: state.code.trim().toUpperCase(),
        name: state.name.trim(),
        description: state.description.trim(),
        is_active: state.is_active,
        ...(state.id ? {} : { permission_codes: state.permission_codes }),
      };
      if (state.id) {
        return api.patch<{ message: string }>(`/roles/${state.id}`, payload).then((r) => r.data);
      }
      return api.post<{ message: string }>("/roles", payload).then((r) => r.data);
    },
    onSuccess: (data) => {
      toast.success(data.message);
      client.invalidateQueries({ queryKey: ["roles"] });
      client.invalidateQueries({ queryKey: ["users"] });
      setRoleModal(null);
    },
    onError: (e) => toast.error(errorMessage(e)),
  });

  const deleteRole = useMutation({
    mutationFn: (roleId: string) =>
      api.delete<{ message: string }>(`/roles/${roleId}`).then((r) => r.data),
    onSuccess: (data) => {
      toast.success(data.message);
      client.invalidateQueries({ queryKey: ["roles"] });
      setDeleting(null);
    },
    onError: (e) => {
      toast.error(errorMessage(e));
      setDeleting(null);
    },
  });

  if (roleModal) {
    return (
      <>
        <button type="button" className="back" onClick={() => setRoleModal(null)}>
          <ArrowLeft /> Back to roles &amp; permissions
        </button>
        <PageHeader
          title={roleModal.id ? `Edit ${roleModal.name}` : "Create custom role"}
          subtitle={
            roleModal.id
              ? "Update role display details or active status."
              : "Define a new custom role and choose its permissions."
          }
          actions={
            <>
              <button type="button" className="secondary" onClick={() => setRoleModal(null)}>
                Cancel
              </button>
              <button
                type="button"
                className="primary"
                disabled={
                  saveRole.isPending ||
                  !roleModal.name.trim() ||
                  !roleModal.code.trim()
                }
                onClick={() => saveRole.mutate(roleModal)}
              >
                {saveRole.isPending
                  ? "Saving…"
                  : roleModal.id
                    ? "Save changes"
                    : "Create role"}
              </button>
            </>
          }
        />
        <Form
          onSubmit={() => {
            if (roleModal.name.trim() && roleModal.code.trim()) {
              saveRole.mutate(roleModal);
            }
          }}
        >
          <Card title="Role Details">
            <FormGrid>
              <Field label="Role name" required>
                <TextInput
                  value={roleModal.name}
                  placeholder="e.g. Senior Field Supervisor"
                  onChange={(value) =>
                    setRoleModal((prev) =>
                      prev
                        ? {
                            ...prev,
                            name: value,
                            code:
                              !codeEdited && !prev.id
                                ? slugRoleCode(value)
                                : prev.code,
                          }
                        : null,
                    )
                  }
                />
              </Field>
              <Field
                label="Role code"
                required
                hint={roleModal.isSystem ? "System role codes are locked." : "Uppercase letters/underscores."}
              >
                <TextInput
                  value={roleModal.code}
                  placeholder="SENIOR_SUPERVISOR"
                  disabled={Boolean(roleModal.isSystem)}
                  onChange={(value) => {
                    setCodeEdited(true);
                    setRoleModal((prev) =>
                      prev ? { ...prev, code: value.toUpperCase() } : null,
                    );
                  }}
                />
              </Field>
              <Field label="Description" span={2}>
                <TextArea
                  rows={2}
                  value={roleModal.description}
                  placeholder="What responsibilities does this role cover?"
                  onChange={(value) =>
                    setRoleModal((prev) =>
                      prev ? { ...prev, description: value } : null,
                    )
                  }
                />
              </Field>
              <Field label="Status" span={2}>
                <Checkbox
                  checked={roleModal.is_active}
                  onChange={(checked) =>
                    setRoleModal((prev) =>
                      prev ? { ...prev, is_active: checked } : null,
                    )
                  }
                  label="Role is active and selectable for staff assignments"
                />
              </Field>
            </FormGrid>
          </Card>

          {!roleModal.id && grouped.length > 0 && (
            <Card title={`Initial permissions (${roleModal.permission_codes.length} selected)`}>
              <div className="permission-matrix">
                {grouped.map(([module, list]) => {
                  const codes = list.map((p) => p.code);
                  const allOn = codes.every((c) =>
                    roleModal.permission_codes.includes(c),
                  );
                  return (
                    <section key={module}>
                      <header>
                        <h4>{module}</h4>
                        <button
                          type="button"
                          className="text-link"
                          onClick={() =>
                            setRoleModal((prev) =>
                              prev
                                ? {
                                    ...prev,
                                    permission_codes: allOn
                                      ? prev.permission_codes.filter(
                                          (c) => !codes.includes(c),
                                        )
                                      : [
                                          ...new Set([
                                            ...prev.permission_codes,
                                            ...codes,
                                          ]),
                                        ],
                                  }
                                : null,
                            )
                          }
                        >
                          {allOn ? "Clear all" : "Select all"}
                        </button>
                      </header>
                      {list.map((p) => (
                        <Checkbox
                          key={p.code}
                          checked={roleModal.permission_codes.includes(p.code)}
                          onChange={(checked) =>
                            setRoleModal((prev) =>
                              prev
                                ? {
                                    ...prev,
                                    permission_codes: checked
                                      ? [...prev.permission_codes, p.code]
                                      : prev.permission_codes.filter(
                                          (c) => c !== p.code,
                                        ),
                                  }
                                : null,
                            )
                          }
                          label={`${p.description} (${p.code})`}
                        />
                      ))}
                    </section>
                  );
                })}
              </div>
            </Card>
          )}
        </Form>
      </>
    );
  }

  if (editing) {
    return (
      <>
        <button type="button" className="back" onClick={() => setEditing(null)}>
          <ArrowLeft /> Back to roles &amp; permissions
        </button>
        <PageHeader
          title={`Permissions for ${editing.name}`}
          subtitle="Enforced on the server for every request — hiding a button is not authorisation."
          actions={
            <>
              <button type="button" className="secondary" onClick={() => setEditing(null)}>
                Cancel
              </button>
              <button
                type="button"
                className="primary"
                onClick={() => save.mutate()}
                disabled={save.isPending}
              >
                {save.isPending ? "Saving…" : `Save ${granted.length} permissions`}
              </button>
            </>
          }
        />
        <Card title="Permission Matrix">
          <div className="permission-matrix">
            {grouped.map(([module, list]) => {
              const codes = list.map((p) => p.code);
              const allOn = codes.every((c) => granted.includes(c));
              return (
                <section key={module}>
                  <header>
                    <h4>{module}</h4>
                    <button
                      type="button"
                      className="text-link"
                      onClick={() =>
                        setGranted((current) =>
                          allOn
                            ? current.filter((c) => !codes.includes(c))
                            : [...new Set([...current, ...codes])],
                        )
                      }
                    >
                      {allOn ? "Clear all" : "Select all"}
                    </button>
                  </header>
                  {list.map((p) => (
                    <Checkbox
                      key={p.code}
                      checked={granted.includes(p.code)}
                      onChange={(checked) =>
                        setGranted((current) =>
                          checked
                            ? [...current, p.code]
                            : current.filter((c) => c !== p.code),
                        )
                      }
                      label={`${p.description} (${p.code})`}
                    />
                  ))}
                </section>
              );
            })}
          </div>
        </Card>
      </>
    );
  }

  return (
    <>
      <Card
        title="Roles & access matrix"
        action={
          <button
            type="button"
            className="primary"
            onClick={() => {
              setCodeEdited(false);
              setRoleModal({ ...EMPTY_ROLE_FORM });
            }}
          >
            <Plus /> Create role
          </button>
        }
      >
        {roles.isLoading ? (
          <Loading />
        ) : roles.isError ? (
          <ErrorState message={errorMessage(roles.error)} />
        ) : (
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>Role</th>
                  <th>Description</th>
                  <th>Users</th>
                  <th>Permissions</th>
                  <th>Type</th>
                  <th aria-label="Actions" />
                </tr>
              </thead>
              <tbody>
                {(roles.data ?? []).map((role) => (
                  <tr key={role.id}>
                    <td>
                      <b>{role.name}</b>
                      <small>{role.code}</small>
                    </td>
                    <td className="wrap">{role.description || "—"}</td>
                    <td>{role.user_count}</td>
                    <td>{role.permissions.length}</td>
                    <td>
                      <Status value={role.is_system ? "SYSTEM" : "CUSTOM"} />
                    </td>
                    <td>
                      {role.code !== "SUPER_ADMIN" && (
                        <div className="role-actions">
                          <button
                            type="button"
                            className="icon-button"
                            title="Edit role details"
                            onClick={() => {
                              setCodeEdited(true);
                              setRoleModal({
                                id: role.id,
                                isSystem: role.is_system,
                                code: role.code,
                                name: role.name,
                                description: role.description,
                                is_active: role.is_active,
                                permission_codes: role.permissions,
                              });
                            }}
                          >
                            <Pencil />
                          </button>
                          <button
                            type="button"
                            className="text-link"
                            onClick={() => {
                              setEditing(role);
                              setGranted(role.permissions);
                            }}
                          >
                            Permissions
                          </button>
          {!role.is_system && (
                            <button
                              type="button"
                              className="icon-button danger"
                              title="Delete custom role"
                              onClick={() => setDeleting(role)}
                            >
                              <Trash2 />
                            </button>
                          )}
                        </div>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <ConfirmDialog
        open={Boolean(deleting)}
        title={`Delete ${deleting?.name || "role"}?`}
        message={
          deleting?.user_count
            ? `${deleting.user_count} user(s) still hold this role. Unassign it from them first.`
            : "This permanently removes the custom role and its permission bindings."
        }
        confirmLabel="Delete role"
        danger
        busy={deleteRole.isPending}
        onClose={() => setDeleting(null)}
        onConfirm={() => deleting && deleteRole.mutate(deleting.id)}
      />
    </>
  );
}

/* ----------------------------------------------------------- Settings */
function SettingsTab() {
  const client = useQueryClient();
  const toast = useToast();
  const [draft, setDraft] = useState<Record<string, string>>({});

  const query = useQuery({
    queryKey: ["settings"],
    queryFn: () => api.get<AppSetting[]>("/settings").then((r) => r.data),
  });

  useEffect(() => {
    if (!query.data) return;
    setDraft(
      Object.fromEntries(query.data.map((s) => [s.key, s.value ?? ""])),
    );
  }, [query.data]);

  const save = useMutation({
    mutationFn: () => {
      const changed: Record<string, string> = {};
      for (const setting of query.data ?? []) {
        const next = draft[setting.key] ?? "";
        if (next !== (setting.value ?? "")) changed[setting.key] = next;
      }
      return api.put("/settings", { values: changed });
    },
    onSuccess: () => {
      toast.success("Settings saved.");
      client.invalidateQueries({ queryKey: ["settings"] });
    },
    onError: (e) => toast.error(errorMessage(e)),
  });

  if (query.isLoading) return <Loading />;
  if (query.isError) return <ErrorState message={errorMessage(query.error)} />;

  const groups = new Map<string, AppSetting[]>();
  for (const setting of query.data ?? []) {
    groups.set(setting.group, [...(groups.get(setting.group) ?? []), setting]);
  }

  const dirty = (query.data ?? []).some(
    (s) => (draft[s.key] ?? "") !== (s.value ?? ""),
  );

  return (
    <>
      {[...groups.entries()].map(([group, list]) => (
        <Card key={group} title={group}>
          <Form onSubmit={() => save.mutate()}>
            <FormGrid>
              {list.map((setting) => (
                <Field
                  key={setting.key}
                  label={setting.label}
                  hint={setting.description}
                  span={setting.value_type === "string" && setting.key.includes("address") ? 2 : 1}
                >
                  {setting.value_type === "bool" ? (
                    <Checkbox
                      checked={
                        (draft[setting.key] ?? "").toLowerCase() === "true"
                      }
                      disabled={!setting.is_editable}
                      onChange={(checked) =>
                        setDraft((d) => ({
                          ...d,
                          [setting.key]: checked ? "true" : "false",
                        }))
                      }
                      label="Enabled"
                    />
                  ) : setting.key.includes("address") ? (
                    <TextArea
                      rows={2}
                      value={draft[setting.key] ?? ""}
                      disabled={!setting.is_editable}
                      onChange={(v) =>
                        setDraft((d) => ({ ...d, [setting.key]: v }))
                      }
                    />
                  ) : (
                    <TextInput
                      type={setting.value_type === "int" ? "number" : "text"}
                      value={draft[setting.key] ?? ""}
                      disabled={!setting.is_editable}
                      onChange={(v) =>
                        setDraft((d) => ({ ...d, [setting.key]: v }))
                      }
                    />
                  )}
                </Field>
              ))}
            </FormGrid>
          </Form>
        </Card>
      ))}

      <div className="sticky-save">
        <span>
          {dirty
            ? "You have unsaved changes. Every change is audit logged."
            : "All settings saved."}
        </span>
        <button
          className="primary"
          onClick={() => save.mutate()}
          disabled={save.isPending || !dirty}
        >
          <Save /> {save.isPending ? "Saving…" : "Save settings"}
        </button>
      </div>
    </>
  );
}
