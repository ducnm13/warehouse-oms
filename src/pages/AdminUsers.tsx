import Combobox from "../components/Combobox";
import React, { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
	ChevronRight,
	Edit,
	Eye,
	EyeOff,
	Lock,
	MoreHorizontal,
	Plus,
	Search,
	ShieldCheck,
	Trash2,
	UserCog,
	UserPlus,
	Users as UsersIcon,
	X,
} from "lucide-react";
import toast from "../components/ui/toast";
import { confirm } from "../components/ui/confirm";
import TablePagination from "../components/TablePagination";
import { useClientPagination } from "../hooks/useClientPagination";
import { apiV1 } from "../lib/apiV1";
import { defaultAvatar, resolveUserAvatar } from "../lib/avatar";
import type { User } from "../types";

interface Permission {
	id: number;
	code: string;
	name: string;
	resource: string;
	action: string;
}

interface RoleRecord {
	id: number;
	code: string;
	name: string;
	description?: string | null;
	isSystem: boolean;
	permissionCodes: string[];
	userCount: number;
}

const LEGACY_ROLE_LABELS: Record<string, string> = {
	ADMIN: "Quản trị viên",
	W_MANAGER: "Thủ kho",
	P_MANAGER: "Quản lý sản xuất",
	S_SALES: "Kinh doanh",
	O_SALES: "Bán hàng online",
	QD: "Quản lý",
	FULL_ACCESS: "Toàn quyền nghiệp vụ",
};

const ROLE_COLORS = [
	"#3b82f6",
	"#f59e0b",
	"#ef4444",
	"#8b5cf6",
	"#10b981",
	"#6366f1",
	"#0ea5e9",
	"#ec4899",
];

const RESOURCE_META: Record<string, string> = {
	dashboard: "Tổng quan",
	sales: "Bán hàng",
	"sales.return": "Trả hàng bán",
	purchase: "Mua hàng",
	inventory: "Kho",
	transfer: "Chuyển kho",
	production: "Sản xuất",
	assembly: "Lắp ráp & Tháo dỡ",
	debt: "Công nợ",
	report: "Báo cáo",
	promotion: "Khuyến mãi",
	customer: "Khách hàng",
	catalog: "Danh mục & Giá",
	online: "Bán hàng online",
	company: "Doanh nghiệp",
	employee: "Nhân viên",
	iam: "Người dùng & Phân quyền",
	audit: "Nhật ký hoạt động",
	devtools: "Công cụ phát triển",
	chat: "Tin nhắn nội bộ",
	kiotviet: "KiotViet",
	system: "Hệ thống",
};

const resourceLabel = (resource: string) => RESOURCE_META[resource] || resource;

const roleColor = (code: string) => {
	let hash = 0;
	for (let index = 0; index < code.length; index += 1) {
		hash = (hash * 31 + code.charCodeAt(index)) >>> 0;
	}
	return ROLE_COLORS[hash % ROLE_COLORS.length];
};

const userRoleCodes = (user: User): string[] =>
	user.roles?.length ? user.roles : user.role ? [user.role] : [];

export default function AdminUsers() {
	const queryClient = useQueryClient();

	// ── Dữ liệu vai trò / quyền ────────────────────────────────────────
	const rolesQuery = useQuery({
		queryKey: ["iam-roles"],
		queryFn: () => apiV1<RoleRecord[]>("/api/v1/iam/roles"),
	});
	const permissionsQuery = useQuery({
		queryKey: ["iam-permissions"],
		queryFn: () => apiV1<Permission[]>("/api/v1/iam/permissions"),
	});

	const roles = useMemo(() => rolesQuery.data?.data || [], [rolesQuery.data]);
	const permissions = useMemo(
		() => permissionsQuery.data?.data || [],
		[permissionsQuery.data],
	);

	const roleByCode = useMemo(
		() => new Map(roles.map(role => [role.code, role])),
		[roles],
	);

	const roleLabel = (code: string) =>
		roleByCode.get(code)?.name || LEGACY_ROLE_LABELS[code] || code || "—";

	// ── Dữ liệu tài khoản ──────────────────────────────────────────────
	const usersQuery = useQuery({
		queryKey: ["admin-users"],
		queryFn: async () => {
			const response = await fetch("/api/users", {
				headers: {
					Authorization: `Bearer ${localStorage.getItem("token")}`,
				},
			});
			if (!response.ok) {
				throw new Error("Bạn không có quyền truy cập danh sách tài khoản");
			}
			return (await response.json()) as User[];
		},
	});
	const users = usersQuery.data || [];

	const refreshUsers = () =>
		queryClient.invalidateQueries({ queryKey: ["admin-users"] });

	const currentUserId = (() => {
		try {
			return Number(JSON.parse(localStorage.getItem("user") || "{}").id) || 0;
		} catch {
			return 0;
		}
	})();

	const usersByRole = useMemo(() => {
		const map = new Map<string, User[]>();
		for (const user of users) {
			for (const code of new Set(userRoleCodes(user))) {
				const list = map.get(code) || [];
				list.push(user);
				map.set(code, list);
			}
		}
		return map;
	}, [users]);

	const permissionCount = (user: User) => {
		const codes = new Set<string>();
		for (const roleCode of userRoleCodes(user)) {
			for (const permission of roleByCode.get(roleCode)?.permissionCodes || []) {
				codes.add(permission);
			}
		}
		return codes.size;
	};

	// ── Lọc tài khoản ──────────────────────────────────────────────────
	const [searchTerm, setSearchTerm] = useState("");
	const [roleFilter, setRoleFilter] = useState("");
	const keyword = searchTerm.trim().toLowerCase();
	const filteredUsers = users.filter(user => {
		const matchKeyword =
			!keyword ||
			user.fullName?.toLowerCase().includes(keyword) ||
			user.username?.toLowerCase().includes(keyword);
		const matchRole =
			!roleFilter || userRoleCodes(user).includes(roleFilter);
		return matchKeyword && matchRole;
	});
	const userPagination = useClientPagination(filteredUsers);

	// ── Modal vai trò ──────────────────────────────────────────────────
	const [isRoleModalOpen, setIsRoleModalOpen] = useState(false);
	const [editingRole, setEditingRole] = useState<RoleRecord | null>(null);
	const [roleCode, setRoleCode] = useState("");
	const [roleName, setRoleName] = useState("");
	const [roleDescription, setRoleDescription] = useState("");
	const [selectedPermissions, setSelectedPermissions] = useState<string[]>([]);
	const [permissionSearch, setPermissionSearch] = useState("");

	const permissionGroups = useMemo(() => {
		const term = permissionSearch.trim().toLowerCase();
		const map = new Map<string, Permission[]>();
		for (const permission of permissions) {
			if (
				term &&
				!`${permission.code} ${permission.name}`.toLowerCase().includes(term)
			) {
				continue;
			}
			const list = map.get(permission.resource) || [];
			list.push(permission);
			map.set(permission.resource, list);
		}
		return [...map.entries()].sort((a, b) =>
			resourceLabel(a[0]).localeCompare(resourceLabel(b[0]), "vi"),
		);
	}, [permissions, permissionSearch]);

	const openCreateRole = () => {
		setEditingRole(null);
		setRoleCode("");
		setRoleName("");
		setRoleDescription("");
		setSelectedPermissions([]);
		setPermissionSearch("");
		setIsRoleModalOpen(true);
	};

	const openEditRole = (role: RoleRecord) => {
		setEditingRole(role);
		setRoleCode(role.code);
		setRoleName(role.name);
		setRoleDescription(role.description || "");
		setSelectedPermissions(role.permissionCodes);
		setPermissionSearch("");
		setIsRoleModalOpen(true);
	};

	const togglePermission = (code: string) =>
		setSelectedPermissions(prev =>
			prev.includes(code) ? prev.filter(item => item !== code) : [...prev, code],
		);

	const togglePermissionGroup = (perms: Permission[]) => {
		const codes = perms.map(permission => permission.code);
		const allSelected = codes.every(code => selectedPermissions.includes(code));
		setSelectedPermissions(prev =>
			allSelected
				? prev.filter(code => !codes.includes(code))
				: [...new Set([...prev, ...codes])],
		);
	};

	const saveRoleMutation = useMutation({
		mutationFn: () => {
			if (!roleName.trim()) throw new Error("Nhập tên vai trò");
			if (!editingRole && !roleCode.trim()) {
				throw new Error("Nhập mã vai trò (VD: KE_TOAN)");
			}
			const body = {
				name: roleName.trim(),
				description: roleDescription.trim(),
				permissionCodes: selectedPermissions,
			};
			return editingRole
				? apiV1(`/api/v1/iam/roles/${editingRole.id}`, {
						method: "PUT",
						body: JSON.stringify(body),
					})
				: apiV1("/api/v1/iam/roles", {
						method: "POST",
						body: JSON.stringify({
							...body,
							code: roleCode.trim().toUpperCase(),
						}),
					});
		},
		onSuccess: () => {
			toast.success(editingRole ? "Đã cập nhật vai trò" : "Đã tạo vai trò");
			setIsRoleModalOpen(false);
			void queryClient.invalidateQueries({ queryKey: ["iam-roles"] });
		},
		onError: (error: Error) => toast.error(error.message),
	});

	const deleteRoleMutation = useMutation({
		mutationFn: (role: RoleRecord) =>
			apiV1(`/api/v1/iam/roles/${role.id}`, { method: "DELETE" }),
		onSuccess: () => {
			toast.success("Đã xóa vai trò");
			void queryClient.invalidateQueries({ queryKey: ["iam-roles"] });
		},
		onError: (error: Error) => toast.error(error.message),
	});

	const handleDeleteRole = async (role: RoleRecord) => {
		if (role.isSystem) {
			toast.error("Không thể xóa vai trò hệ thống");
			return;
		}
		if (role.userCount > 0) {
			toast.error(
				`Vai trò đang gán cho ${role.userCount} tài khoản, gỡ gán trước khi xóa`,
			);
			return;
		}
		if (!(await confirm(`Xóa vai trò ${role.name} (${role.code})?`))) return;
		deleteRoleMutation.mutate(role);
	};

	const closeMenu = (event: React.MouseEvent<HTMLElement>) => {
		event.currentTarget.closest("details")?.removeAttribute("open");
	};

	// ── Modal tài khoản ────────────────────────────────────────────────
	const [isUserModalOpen, setIsUserModalOpen] = useState(false);
	const [selectedUser, setSelectedUser] = useState<
		(Partial<User> & { password?: string }) | null
	>(null);
	const [selectedRoleCodes, setSelectedRoleCodes] = useState<string[]>([]);
	const [showPassword, setShowPassword] = useState(false);

	const openCreateUser = () => {
		const fallback = roles.find(role => role.code === "W_MANAGER") || roles[0];
		setSelectedUser({
			fullName: "",
			username: "",
			role: (fallback?.code || "W_MANAGER") as User["role"],
			gender: "MALE",
			password: "",
		});
		setSelectedRoleCodes(fallback ? [fallback.code] : []);
		setShowPassword(false);
		setIsUserModalOpen(true);
	};

	const openEditUser = (user: User) => {
		setSelectedUser({ ...user, password: "" });
		setSelectedRoleCodes(userRoleCodes(user));
		setShowPassword(false);
		setIsUserModalOpen(true);
	};

	const toggleUserRole = (code: string) =>
		setSelectedRoleCodes(prev =>
			prev.includes(code) ? prev.filter(item => item !== code) : [...prev, code],
		);

	const handleSaveUser = async (event: React.FormEvent) => {
		event.preventDefault();
		if (!selectedUser) return;
		if (!selectedUser.fullName?.trim() || !selectedUser.username?.trim()) {
			toast.error("Nhập đủ họ tên và tên đăng nhập");
			return;
		}
		if (!selectedUser.id && !selectedUser.password) {
			toast.error("Nhập mật khẩu cho tài khoản mới");
			return;
		}
		if (!selectedRoleCodes.length) {
			toast.error("Chọn ít nhất một vai trò cho tài khoản");
			return;
		}
		const roleIds = selectedRoleCodes
			.map(code => roles.find(role => role.code === code)?.id)
			.filter((id): id is number => typeof id === "number" && id > 0);
		if (!roleIds.length) {
			toast.error("Vai trò đã chọn chưa có trên hệ thống, tải lại trang và thử lại");
			return;
		}

		try {
			const isEdit = Boolean(selectedUser.id);
			const response = await fetch(
				isEdit ? `/api/users/${selectedUser.id}` : "/api/users",
				{
					method: isEdit ? "PATCH" : "POST",
					headers: {
						"Content-Type": "application/json",
						Authorization: `Bearer ${localStorage.getItem("token")}`,
					},
					body: JSON.stringify({
						...selectedUser,
						role: selectedRoleCodes[0],
						roleIds,
					}),
				},
			);
			if (!response.ok) {
				const error = await response.json().catch(() => ({}));
				toast.error(error.error || "Có lỗi xảy ra");
				return;
			}
			toast.success(
				isEdit
					? `Đã cập nhật ${selectedUser.fullName}`
					: `Đã thêm tài khoản ${selectedUser.fullName}`,
			);
			setIsUserModalOpen(false);
			setSelectedUser(null);
			void refreshUsers();
		} catch {
			toast.error("Có lỗi hệ thống");
		}
	};

	const handleDeleteUser = async (user: User) => {
		if (user.id === currentUserId) {
			toast.error("Không thể xóa chính tài khoản đang đăng nhập");
			return;
		}
		if (!(await confirm(`Xóa tài khoản ${user.fullName} (@${user.username})?`))) {
			return;
		}
		try {
			const response = await fetch(`/api/users/${user.id}`, {
				method: "DELETE",
				headers: {
					Authorization: `Bearer ${localStorage.getItem("token")}`,
				},
			});
			const data = await response.json().catch(() => ({}));
			if (!response.ok) {
				toast.error(data.error || "Lỗi khi xóa tài khoản");
				return;
			}
			toast.success("Đã xóa tài khoản");
			void refreshUsers();
		} catch {
			toast.error("Lỗi kết nối máy chủ");
		}
	};

	const loading = rolesQuery.isLoading || usersQuery.isLoading;
	const forbidden =
		(rolesQuery.error as any)?.status === 403 ||
		(usersQuery.error as any)?.status === 403;

	return (
		<div className="erp-page">
			{/* ── Tiêu đề ─────────────────────────────────────────────── */}
			<div className="flex flex-wrap items-start justify-between gap-4">
				<div>
					<div className="flex items-center gap-1.5 text-[12px] font-medium text-[#a3aed0]">
						<span>Quản trị</span>
						<ChevronRight size={12} />
						<span className="text-[#707eae]">Tài khoản &amp; phân quyền</span>
					</div>
					<h1 className="mt-2 text-[26px] font-bold text-[#1b2559]">
						Tài khoản &amp; phân quyền
					</h1>
					<p className="mt-1 text-[13px] text-[#707eae]">
						Quản lý vai trò, quyền truy cập và tài khoản người dùng trong hệ thống.
					</p>
				</div>
				<button onClick={openCreateRole} className="erp-btn erp-btn-primary">
					<Plus size={16} /> Thêm vai trò
				</button>
			</div>

			{/* ── Danh sách vai trò ───────────────────────────────────── */}
			<div className="mt-6 flex items-center justify-between">
				<h2 className="text-[15px] font-bold text-[#1b2559]">
					Vai trò &amp; quyền
				</h2>
				<span className="text-[12px] font-medium text-[#a3aed0]">
					{roles.length} vai trò
				</span>
			</div>

			{loading && !roles.length ? (
				<div className="mt-4 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
					{Array.from({ length: 4 }).map((_, index) => (
						<div
							key={index}
							className="h-[190px] animate-pulse rounded-2xl border border-[#e9edf7] bg-white p-5"
						>
							<div className="h-11 w-11 rounded-xl bg-[#f4f7fe]" />
							<div className="mt-5 h-4 w-2/3 rounded bg-[#f4f7fe]" />
							<div className="mt-2 h-3 w-1/2 rounded bg-[#f4f7fe]" />
							<div className="mt-8 h-9 w-full rounded-lg bg-[#f4f7fe]" />
						</div>
					))}
				</div>
			) : roles.length ? (
				<div className="mt-4 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
					{roles.map(role => {
						const color = roleColor(role.code);
						const members = usersByRole.get(role.code) || [];
						return (
							<article
								key={role.id}
								className="flex flex-col rounded-2xl border border-[#e9edf7] bg-white p-5 transition-shadow hover:shadow-[0_8px_24px_rgba(112,144,176,0.10)]"
							>
								<div className="flex items-start justify-between gap-2">
									<div className="flex min-w-0 items-center gap-3">
										<span
											className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-white shadow-sm"
											style={{ backgroundColor: color }}
										>
											<ShieldCheck size={20} />
										</span>
										<div className="min-w-0">
											<h3 className="truncate text-[15px] font-bold text-[#1b2559]">
												{role.name}
											</h3>
											<p className="truncate font-mono text-[11px] text-[#a3aed0]">
												{role.code}
											</p>
										</div>
									</div>

									<details className="relative shrink-0">
										<summary
											className="flex h-8 w-8 cursor-pointer list-none items-center justify-center rounded-lg text-[#a3aed0] transition-colors hover:bg-[#f4f7fe] hover:text-[#1b2559] [&::-webkit-details-marker]:hidden"
											title="Tùy chọn vai trò"
										>
											<MoreHorizontal size={18} />
										</summary>
										<div className="absolute right-0 top-full z-20 mt-1 w-44 overflow-hidden rounded-xl border border-[#eef2fb] bg-white py-1 shadow-[0_12px_30px_rgba(112,144,176,0.18)]">
											<button
												type="button"
												onClick={event => {
													closeMenu(event);
													openEditRole(role);
												}}
												className="flex w-full items-center gap-2 px-3 py-2 text-left text-[12.5px] font-semibold text-[#707eae] hover:bg-[#f7f9fe] hover:text-[#1b2559]"
											>
												<Edit size={14} /> Chỉnh sửa vai trò
											</button>
											<button
												type="button"
												disabled={role.isSystem}
												onClick={event => {
													closeMenu(event);
													void handleDeleteRole(role);
												}}
												className="flex w-full items-center gap-2 px-3 py-2 text-left text-[12.5px] font-semibold text-rose-500 hover:bg-rose-50 disabled:cursor-not-allowed disabled:opacity-35"
											>
												<Trash2 size={14} /> Xóa vai trò
											</button>
										</div>
									</details>
								</div>

								<div className="mt-6 flex items-center gap-3">
									<div className="flex -space-x-2">
										{members.slice(0, 4).map(member => (
											<span
												key={member.id}
												className="flex h-8 w-8 items-center justify-center overflow-hidden rounded-full text-[10px] font-bold ring-2 ring-white"
												style={{
													backgroundColor: `${color}1f`,
													color,
												}}
												title={member.fullName}
											>
												<img
													src={resolveUserAvatar(member)}
													alt=""
													className="h-full w-full object-cover"
													onError={event => {
														const img = event.currentTarget;
														img.onerror = null;
														img.src = defaultAvatar(member.gender, member.id);
													}}
												/>
											</span>
										))}
										{members.length === 0 && (
											<span className="flex h-8 w-8 items-center justify-center rounded-full bg-[#f4f7fe] text-[#c4cbe0] ring-2 ring-white">
												<UsersIcon size={14} />
											</span>
										)}
									</div>
									<span className="text-[12px] font-medium text-[#707eae]">
										Tổng <b className="text-[#1b2559]">{role.userCount}</b>{" "}
										tài khoản
									</span>
								</div>

								<div className="mt-4 flex items-center gap-2 text-[11px] font-medium text-[#a3aed0]">
									<Lock size={12} />
									{role.permissionCodes.length} quyền
									{role.isSystem && (
										<span className="rounded bg-[#f4f7fe] px-1.5 py-0.5 text-[10px] font-bold uppercase text-[#707eae]">
											Hệ thống
										</span>
									)}
								</div>

								<button
									type="button"
									onClick={() => openEditRole(role)}
									className="mt-5 flex w-full items-center justify-center gap-2 rounded-lg border border-[#e9edf7] bg-white py-2.5 text-[13px] font-bold text-[#1b2559] transition-colors hover:border-[#d0dcfb] hover:bg-[#f7f9fe]"
								>
									<UserCog size={15} /> Chỉnh sửa vai trò
								</button>
							</article>
						);
					})}
				</div>
			) : (
				<div className="mt-4 rounded-2xl border border-dashed border-[#e9edf7] bg-white px-6 py-12 text-center">
					<ShieldCheck className="mx-auto text-[#dfe4f2]" size={44} />
					<p className="mt-3 text-[13px] font-semibold text-[#a3aed0]">
						{forbidden ? "Bạn không có quyền quản lý vai trò" : "Chưa có vai trò nào"}
					</p>
				</div>
			)}

			{/* ── Tất cả tài khoản ────────────────────────────────────── */}
			<div className="mt-8 overflow-hidden rounded-2xl border border-[#e9edf7] bg-white">
				<div className="flex flex-col gap-3 border-b border-[#eef2fb] p-5 xl:flex-row xl:items-center xl:justify-between">
					<div className="flex flex-wrap items-center gap-2.5">
						<h2 className="mr-1 text-[18px] font-bold text-[#1b2559]">
							Tất cả tài khoản
						</h2>
						<Combobox
							value={roleFilter}
							onChange={event => setRoleFilter(event.target.value)}
							className="min-w-[160px] max-w-[220px]"
						>
							<option value="">Tất cả vai trò</option>
							{roles.map(role => (
								<option key={role.code} value={role.code}>
									{role.name}
								</option>
							))}
						</Combobox>
						<span className="text-[12px] font-medium text-[#a3aed0]">
							{filteredUsers.length} tài khoản
						</span>
					</div>

					<div className="flex flex-wrap items-center gap-2">
						<div className="erp-search min-w-[220px]">
							<Search size={16} />
							<input
								type="text"
								placeholder="Tìm tài khoản..."
								value={searchTerm}
								onChange={event => setSearchTerm(event.target.value)}
							/>
						</div>
						<button
							type="button"
							onClick={openCreateUser}
							className="erp-btn erp-btn-primary"
						>
							<UserPlus size={16} /> Thêm tài khoản
						</button>
					</div>
				</div>

				<div className="overflow-x-auto">
					<table className="erp-table">
						<thead>
							<tr>
								<th className="w-16">Mã</th>
								<th>Người dùng</th>
								<th>Vai trò</th>
								<th className="w-24 text-center">Quyền</th>
								<th className="w-36">Trạng thái</th>
								<th className="w-28 text-right">Thao tác</th>
							</tr>
						</thead>
						<tbody>
							{usersQuery.isLoading ? (
								<tr>
									<td colSpan={6} className="py-12 text-center text-[13px] text-[#a3aed0]">
										Đang tải danh sách tài khoản...
									</td>
								</tr>
							) : usersQuery.isError ? (
								<tr>
									<td colSpan={6} className="py-12 text-center text-[13px] text-[#a3aed0]">
										{(usersQuery.error as Error).message}
									</td>
								</tr>
							) : filteredUsers.length === 0 ? (
								<tr>
									<td colSpan={6} className="py-16 text-center">
										<UserCog className="mx-auto text-[#dfe4f2]" size={48} />
										<p className="mt-3 text-[13px] font-semibold text-[#a3aed0]">
											Không tìm thấy tài khoản nào
										</p>
									</td>
								</tr>
							) : (
								userPagination.pagedRows.map(user => {
									const codes = userRoleCodes(user);
									const visibleCodes = codes.slice(0, 2);
									const hiddenCount = codes.length - visibleCodes.length;
									return (
										<tr key={user.id}>
											<td className="font-mono text-[12px] font-semibold text-[#a3aed0]">
												#{String(user.id).padStart(4, "0")}
											</td>
											<td>
												<div className="flex items-center gap-3">
													<span className="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-full bg-[#eff6ff] text-[12px] font-bold text-[#3b82f6]">
														<img
															src={resolveUserAvatar(user)}
															alt=""
															className="h-full w-full object-cover"
															onError={event => {
																const img = event.currentTarget;
																img.onerror = null;
																img.src = defaultAvatar(user.gender, user.id);
															}}
														/>
													</span>
													<div className="min-w-0">
														<div className="flex items-center gap-1.5">
															<b className="truncate text-[13.5px] font-bold text-[#1b2559]">
																{user.fullName}
															</b>
															{user.id === currentUserId && (
																<span className="rounded bg-[#eff6ff] px-1.5 py-0.5 text-[9px] font-bold uppercase text-[#3b82f6]">
																	Bạn
																</span>
															)}
														</div>
														<small className="block truncate text-[12px] text-[#a3aed0]">
															@{user.username}
														</small>
													</div>
												</div>
											</td>
											<td>
												<div className="flex flex-wrap gap-1">
													{visibleCodes.map(code => (
														<span
															key={code}
															className="inline-flex items-center gap-1 rounded-md bg-[#f4f7fe] px-2 py-1 text-[11px] font-semibold text-[#4b5563]"
														>
															{roleLabel(code)}
														</span>
													))}
													{hiddenCount > 0 && (
														<span className="inline-flex items-center rounded-md bg-[#f4f7fe] px-2 py-1 text-[11px] font-semibold text-[#a3aed0]">
															+{hiddenCount}
														</span>
													)}
													{!codes.length && (
														<span className="text-[12px] text-[#c4cbe0]">—</span>
													)}
												</div>
											</td>
											<td className="text-center">
												<span className="text-[12.5px] font-bold text-[#1b2559]">
													{permissionCount(user)}
												</span>
											</td>
											<td>
												<span className="inline-flex items-center gap-1.5 whitespace-nowrap text-[12px] font-semibold text-[#059669]">
													<span className="h-1.5 w-1.5 rounded-full bg-[#059669]" />
													Đang hoạt động
												</span>
											</td>
											<td className="text-right">
												<div className="flex items-center justify-end gap-1">
													<button
														type="button"
														onClick={() => openEditUser(user)}
														className="erp-icon-btn"
														title="Chỉnh sửa tài khoản"
													>
														<Edit size={16} />
													</button>
													<button
														type="button"
														onClick={() => void handleDeleteUser(user)}
														disabled={user.id === currentUserId}
														className="erp-icon-btn text-rose-500 disabled:opacity-30"
														title={
															user.id === currentUserId
																? "Không thể xóa chính mình"
																: "Xóa tài khoản"
														}
													>
														<Trash2 size={16} />
													</button>
												</div>
											</td>
										</tr>
									);
								})
							)}
						</tbody>
					</table>
				</div>
				<TablePagination
					total={filteredUsers.length}
					page={userPagination.page}
					pageSize={userPagination.pageSize}
					onPageChange={userPagination.setPage}
					onPageSizeChange={userPagination.setPageSize}
					itemLabel="tài khoản"
				/>
			</div>

			{/* ── Modal vai trò ───────────────────────────────────────── */}
			{isRoleModalOpen && (
				<div className="erp-modal-backdrop">
					<div className="erp-modal max-w-2xl">
						<div className="erp-modal-header">
							<div>
								<h2>
									{editingRole ? `Chỉnh sửa ${editingRole.code}` : "Thêm vai trò"}
								</h2>
								<p>Đặt tên và chọn các quyền cho vai trò</p>
							</div>
							<button type="button" onClick={() => setIsRoleModalOpen(false)}>
								<X size={18} />
							</button>
						</div>
						<div className="erp-modal-body space-y-4">
							<div className="grid gap-4 md:grid-cols-2">
								<label className="block text-[13px] font-medium text-slate-700">
									<span className="mb-1 block">
										Mã vai trò <span className="text-red-500">*</span>
									</span>
									<input
										type="text"
										value={roleCode}
										disabled={Boolean(editingRole)}
										onChange={event =>
											setRoleCode(
												event.target.value
													.toUpperCase()
													.replace(/[^A-Z0-9_]/g, ""),
											)
										}
										placeholder="VD: KE_TOAN"
										className="font-mono disabled:bg-slate-50"
									/>
								</label>
								<label className="block text-[13px] font-medium text-slate-700">
									<span className="mb-1 block">
										Tên vai trò <span className="text-red-500">*</span>
									</span>
									<input
										type="text"
										value={roleName}
										onChange={event => setRoleName(event.target.value)}
										placeholder="VD: Kế toán"
									/>
								</label>
							</div>
							<label className="block text-[13px] font-medium text-slate-700">
								<span className="mb-1 block">Mô tả</span>
								<input
									type="text"
									value={roleDescription}
									onChange={event => setRoleDescription(event.target.value)}
									placeholder="Mô tả ngắn về vai trò"
								/>
							</label>
							<div>
								<div className="mb-2 flex flex-wrap items-center justify-between gap-2">
									<span className="text-[13px] font-medium text-slate-700">
										Quyền đã chọn:{" "}
										<b>
											{selectedPermissions.length}/{permissions.length}
										</b>
									</span>
									<div className="erp-search w-56">
										<Search size={16} />
										<input
											type="text"
											placeholder="Tìm quyền..."
											value={permissionSearch}
											onChange={event => setPermissionSearch(event.target.value)}
										/>
									</div>
								</div>
								<div className="max-h-80 space-y-3 overflow-y-auto rounded-lg border border-slate-200 p-3">
									{permissionGroups.map(([resource, perms]) => {
										const codes = perms.map(permission => permission.code);
										const checkedCount = codes.filter(code =>
											selectedPermissions.includes(code),
										).length;
										return (
											<div key={resource}>
												<label className="erp-check-row mb-1 cursor-pointer text-[12px] font-bold uppercase tracking-wide text-slate-600">
													<input
														type="checkbox"
														checked={
															checkedCount === codes.length && codes.length > 0
														}
														ref={element => {
															if (element) {
																element.indeterminate =
																	checkedCount > 0 &&
																	checkedCount < codes.length;
															}
														}}
														onChange={() => togglePermissionGroup(perms)}
														className="h-3.5 w-3.5 accent-indigo-600"
													/>
													{resourceLabel(resource)} ({checkedCount}/{codes.length})
												</label>
												<div className="ml-5 space-y-1">
													{perms.map(permission => (
														<label
															key={permission.code}
															className="erp-check-row erp-check-row-top cursor-pointer rounded px-1 py-0.5 text-[13px] text-slate-700 hover:bg-slate-50"
														>
															<input
																type="checkbox"
																checked={selectedPermissions.includes(
																	permission.code,
																)}
																onChange={() =>
																	togglePermission(permission.code)
																}
																className="mt-1 h-3.5 w-3.5 accent-indigo-600"
															/>
															<span>
																{permission.name}
																<span className="ml-1 font-mono text-[11px] text-slate-400">
																	{permission.code}
																</span>
															</span>
														</label>
													))}
												</div>
											</div>
										);
									})}
									{permissionGroups.length === 0 && (
										<p className="py-6 text-center text-sm text-slate-400">
											Không tìm thấy quyền nào
										</p>
									)}
								</div>
							</div>
						</div>
						<div className="erp-modal-footer">
							<button
								type="button"
								onClick={() => setIsRoleModalOpen(false)}
								className="erp-btn"
							>
								Hủy
							</button>
							<button
								type="button"
								onClick={() => saveRoleMutation.mutate()}
								disabled={saveRoleMutation.isPending}
								className="erp-btn erp-btn-primary disabled:opacity-50"
							>
								{saveRoleMutation.isPending
									? "Đang lưu..."
									: editingRole
										? "Cập nhật"
										: "Tạo vai trò"}
							</button>
						</div>
					</div>
				</div>
			)}

			{/* ── Modal tài khoản ─────────────────────────────────────── */}
			{isUserModalOpen && (
				<div className="erp-modal-backdrop">
					<div className="erp-modal max-w-lg">
						<div className="erp-modal-header">
							<div>
								<h2>
									{selectedUser?.id
										? "Chỉnh sửa tài khoản"
										: "Thêm tài khoản mới"}
								</h2>
								<p>Thông tin đăng nhập và vai trò hệ thống</p>
							</div>
							<button type="button" onClick={() => setIsUserModalOpen(false)}>
								<X size={18} />
							</button>
						</div>
						<form onSubmit={handleSaveUser}>
							<div className="erp-modal-body space-y-4">
								<label className="block text-[13px] font-medium text-slate-700">
									<span className="mb-1 block">
										Họ và tên <span className="text-red-500">*</span>
									</span>
									<input
										type="text"
										required
										value={selectedUser?.fullName || ""}
										onChange={event =>
											setSelectedUser({
												...selectedUser!,
												fullName: event.target.value,
											})
										}
										placeholder="Nguyễn Văn A"
									/>
								</label>
								<label className="block text-[13px] font-medium text-slate-700">
									<span className="mb-1 block">
										Tên đăng nhập <span className="text-red-500">*</span>
									</span>
									<input
										type="text"
										required
										value={selectedUser?.username || ""}
										onChange={event =>
											setSelectedUser({
												...selectedUser!,
												username: event.target.value.trim(),
											})
										}
										placeholder="vd: thu_kho"
										className="font-mono"
									/>
								</label>
								<label className="block text-[13px] font-medium text-slate-700">
									<span className="mb-1 block">Giới tính</span>
									<Combobox
										value={selectedUser?.gender || ""}
										onChange={event =>
											setSelectedUser({
												...selectedUser!,
												gender: (event.target.value || null) as
													| "MALE"
													| "FEMALE"
													| null,
											})
										}
									>
										<option value="">Chưa xác định</option>
										<option value="MALE">Nam</option>
										<option value="FEMALE">Nữ</option>
									</Combobox>
									<span className="mt-1 block text-[11px] font-normal text-slate-400">
										Dùng để chọn ảnh đại diện mặc định.
									</span>
								</label>
								<label className="block text-[13px] font-medium text-slate-700">
									<span className="mb-1 block">
										{selectedUser?.id ? (
											"Đổi mật khẩu (để trống nếu không đổi)"
										) : (
											<>
												Mật khẩu <span className="text-red-500">*</span>
											</>
										)}
									</span>
									<div className="relative">
										<input
											type={showPassword ? "text" : "password"}
											required={!selectedUser?.id}
											value={selectedUser?.password || ""}
											onChange={event =>
												setSelectedUser({
													...selectedUser!,
													password: event.target.value,
												})
											}
											className="w-full pr-10"
										/>
										<button
											type="button"
											onClick={() => setShowPassword(value => !value)}
											className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
											title={showPassword ? "Ẩn mật khẩu" : "Hiện mật khẩu"}
										>
											{showPassword ? (
												<EyeOff size={16} />
											) : (
												<Eye size={16} />
											)}
										</button>
									</div>
								</label>
								<div className="block text-[13px] font-medium text-slate-700">
									<span className="mb-1 block">
										Vai trò <span className="text-red-500">*</span>
										<span className="ml-1 font-normal text-slate-400">
											(tích chọn, vai trò đầu tiên là vai trò chính)
										</span>
									</span>
									<div className="max-h-48 space-y-1 overflow-y-auto rounded-lg border border-slate-200 p-2">
										{roles.map(role => (
											<label
												key={role.code}
												className="erp-check-row cursor-pointer rounded px-2 py-1.5 text-sm text-slate-700 hover:bg-slate-50"
											>
												<input
													type="checkbox"
													checked={selectedRoleCodes.includes(role.code)}
													onChange={() => toggleUserRole(role.code)}
													className="h-4 w-4 accent-indigo-600"
												/>
												<span className="font-mono text-xs text-slate-400">
													{role.code}
												</span>
												<span>{role.name}</span>
											</label>
										))}
										{roles.length === 0 && (
											<p className="py-4 text-center text-sm text-slate-400">
												Chưa tải được danh sách vai trò
											</p>
										)}
									</div>
								</div>
							</div>
							<div className="erp-modal-footer">
								<button
									type="button"
									onClick={() => setIsUserModalOpen(false)}
									className="erp-btn"
								>
									Hủy
								</button>
								<button type="submit" className="erp-btn erp-btn-primary">
									{selectedUser?.id ? "Cập nhật" : "Thêm tài khoản"}
								</button>
							</div>
						</form>
					</div>
				</div>
			)}
		</div>
	);
}
