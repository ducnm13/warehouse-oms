import Combobox from "./Combobox";
import React, { useEffect, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import {
	Camera,
	ChevronRight,
	KeyRound,
	Laptop,
	Smartphone,
	Trash2,
	UploadCloud,
	UserRound,
} from "lucide-react";
import toast from "./ui/toast";
import { confirm } from "./ui/confirm";
import { Field, FieldLabel, PasswordInput } from "./ui/input";
import {
	defaultAvatar,
} from "../lib/avatar";
import {
	deviceName,
	formatSessionTime,
	isMobileDevice,
	type LoginSession,
} from "../lib/sessions";

const MAX_LOGIN_SESSIONS = 3;

const ROLE_LABELS: Record<string, string> = {
	ADMIN: "Quản trị viên",
	W_MANAGER: "Quản lý kho",
	P_MANAGER: "Quản lý sản xuất",
	S_SALES: "Nhân viên kinh doanh",
	QD: "Kế toán",
	O_SALES: "Bán hàng online",
	FULL_ACCESS: "Toàn quyền nghiệp vụ",
};

const TABS = [
	{ id: "info" as const, label: "Thông tin cá nhân" },
	{ id: "security" as const, label: "Mật khẩu" },
];

export default function Profile() {
	const currentUser = JSON.parse(localStorage.getItem("user") || "{}");
	const [searchParams, setSearchParams] = useSearchParams();
	const tab = searchParams.get("tab") === "security" ? "security" : "info";

	const selectTab = (next: "info" | "security") => {
		setSearchParams(next === "security" ? { tab: "security" } : {});
	};

	const roleLabel =
		currentUser.roleName ||
		ROLE_LABELS[currentUser.role] ||
		currentUser.role ||
		"Nhân viên";

	// ── Thông tin cá nhân ─────────────────────────────────────────────
	const [fullName, setFullName] = useState(currentUser.fullName || "");
	const [gender, setGender] = useState<"MALE" | "FEMALE" | "">(
		currentUser.gender === "MALE" || currentUser.gender === "FEMALE"
			? currentUser.gender
			: "",
	);
	const [avatar, setAvatar] = useState<string | null>(
		currentUser.avatarUrl || null,
	);
	const previewAvatar =
		avatar || defaultAvatar(gender || currentUser.gender, currentUser.id);
	const [dragging, setDragging] = useState(false);
	const [savingProfile, setSavingProfile] = useState(false);
	const fileRef = useRef<HTMLInputElement>(null);

	const profileDirty =
		fullName.trim() !== (currentUser.fullName || "") ||
		gender !== (currentUser.gender || "") ||
		avatar !== (currentUser.avatarUrl || null);

	const handleAvatarFile = (file: File | undefined) => {
		if (!file) return;
		if (!file.type.startsWith("image/")) {
			toast.error("Chỉ chọn file ảnh (PNG/JPG/GIF/WebP)");
			return;
		}
		if (file.size > 2 * 1024 * 1024) {
			toast.error("Ảnh quá lớn, chọn ảnh dưới 2MB");
			return;
		}
		const reader = new FileReader();
		reader.onload = () => setAvatar(String(reader.result || ""));
		reader.readAsDataURL(file);
	};

	const resetProfile = () => {
		setFullName(currentUser.fullName || "");
		setGender(
			currentUser.gender === "MALE" || currentUser.gender === "FEMALE"
				? currentUser.gender
				: "",
		);
		setAvatar(currentUser.avatarUrl || null);
	};

	const handleSaveProfile = async (event: React.FormEvent) => {
		event.preventDefault();
		const nextName = fullName.trim();
		if (nextName.length < 2) {
			toast.error("Họ tên phải có ít nhất 2 ký tự");
			return;
		}
		setSavingProfile(true);
		try {
			let nextAvatar = avatar;
			if (avatar !== (currentUser.avatarUrl || null)) {
				const response = await fetch("/api/users/me/avatar", {
					method: "PUT",
					headers: {
						"Content-Type": "application/json",
						Authorization: `Bearer ${localStorage.getItem("token")}`,
					},
					body: JSON.stringify({ avatarUrl: avatar }),
				});
				const data = await response.json().catch(() => ({}));
				if (!response.ok) {
					throw new Error(data.error || "Lỗi khi lưu ảnh đại diện");
				}
				nextAvatar = data.avatarUrl || null;
				setAvatar(nextAvatar);
			}

			if (
				nextName !== (currentUser.fullName || "") ||
				gender !== (currentUser.gender || "")
			) {
				const response = await fetch("/api/users/me/profile", {
					method: "PUT",
					headers: {
						"Content-Type": "application/json",
						Authorization: `Bearer ${localStorage.getItem("token")}`,
					},
					body: JSON.stringify({ fullName: nextName, gender: gender || null }),
				});
				const data = await response.json().catch(() => ({}));
				if (!response.ok) {
					throw new Error(data.error || "Lỗi khi lưu hồ sơ");
				}
			}

			localStorage.setItem(
				"user",
				JSON.stringify({
					...currentUser,
					fullName: nextName,
					gender: gender || null,
					avatarUrl: nextAvatar,
				}),
			);
			toast.success("Đã cập nhật hồ sơ");
			window.setTimeout(() => window.location.reload(), 700);
		} catch (error) {
			toast.error(error instanceof Error ? error.message : "Có lỗi xảy ra");
		} finally {
			setSavingProfile(false);
		}
	};

	// ── Phiên đăng nhập theo thiết bị ─────────────────────────────────
	const [sessions, setSessions] = useState<LoginSession[]>([]);
	const [sessionsLoading, setSessionsLoading] = useState(true);
	const [revokingSessionId, setRevokingSessionId] = useState<string | null>(
		null,
	);

	const loadSessions = async () => {
		setSessionsLoading(true);
		try {
			const response = await fetch("/api/auth/sessions", {
				headers: {
					Authorization: `Bearer ${localStorage.getItem("token")}`,
				},
			});
			const data = await response.json().catch(() => []);
			if (!response.ok) {
				throw new Error(
					(typeof data?.error === "string" && data.error) ||
						"Không tải được danh sách thiết bị",
				);
			}
			setSessions(Array.isArray(data) ? data : []);
		} catch (error) {
			toast.error(
				error instanceof Error
					? error.message
					: "Không tải được danh sách thiết bị",
			);
		} finally {
			setSessionsLoading(false);
		}
	};

	useEffect(() => {
		void loadSessions();
	}, []);

	const handleRevokeSession = async (session: LoginSession) => {
		if (session.isCurrent) return;
		if (
			!(await confirm(
				`Đăng xuất thiết bị "${deviceName(session.userAgent)}"? Thiết bị này sẽ phải đăng nhập lại.`,
			))
		) {
			return;
		}
		setRevokingSessionId(session.id);
		try {
			const response = await fetch(`/api/auth/sessions/${session.id}`, {
				method: "DELETE",
				headers: {
					Authorization: `Bearer ${localStorage.getItem("token")}`,
				},
			});
			const data = await response.json().catch(() => ({}));
			if (!response.ok) {
				throw new Error(data.error || "Không thể đăng xuất thiết bị");
			}
			setSessions(previous =>
				previous.filter(item => item.id !== session.id),
			);
			toast.success("Đã đăng xuất thiết bị");
		} catch (error) {
			toast.error(
				error instanceof Error ? error.message : "Có lỗi xảy ra",
			);
		} finally {
			setRevokingSessionId(null);
		}
	};

	// ── Đổi mật khẩu ──────────────────────────────────────────────────
	const [passwordForm, setPasswordForm] = useState({
		oldPassword: "",
		newPassword: "",
		confirmPassword: "",
	});
	const [savingPassword, setSavingPassword] = useState(false);

	const resetPassword = () =>
		setPasswordForm({
			oldPassword: "",
			newPassword: "",
			confirmPassword: "",
		});

	const handleChangePassword = async (event: React.FormEvent) => {
		event.preventDefault();
		if (passwordForm.newPassword.length < 6) {
			toast.error("Mật khẩu mới phải có ít nhất 6 ký tự!");
			return;
		}
		if (passwordForm.newPassword !== passwordForm.confirmPassword) {
			toast.error("Nhập lại mật khẩu mới không trùng khớp!");
			return;
		}
		setSavingPassword(true);
		try {
			const response = await fetch("/api/user/change-password", {
				method: "PUT",
				headers: {
					"Content-Type": "application/json",
					Authorization: `Bearer ${localStorage.getItem("token")}`,
				},
				body: JSON.stringify({
					oldPassword: passwordForm.oldPassword,
					newPassword: passwordForm.newPassword,
				}),
			});
			const data = await response.json().catch(() => ({}));
			if (!response.ok) {
				toast.error(data.message || "Lỗi khi đổi mật khẩu");
				return;
			}
			toast.success("Đổi mật khẩu thành công!");
			resetPassword();
		} catch {
			toast.error("Có lỗi xảy ra, vui lòng thử lại sau!");
		} finally {
			setSavingPassword(false);
		}
	};

	return (
		<div className="erp-page">
			{/* ── Tiêu đề ─────────────────────────────────────────────── */}
			<div>
				<div className="flex items-center gap-1.5 text-[12px] font-medium text-[#a3aed0]">
					<span>Hồ sơ</span>
					<ChevronRight size={12} />
					<span className="text-[#707eae]">Cài đặt tài khoản</span>
				</div>
				<h1 className="mt-2 text-[26px] font-bold text-[#1b2559]">
					Cài đặt tài khoản
				</h1>
			</div>

			<div className="mt-6 overflow-hidden rounded-2xl border border-[#e9edf7] bg-white">
				{/* ── Tabs ──────────────────────────────────────────────── */}
				<div className="flex gap-8 overflow-x-auto border-b border-[#e9edf7] px-6">
					{TABS.map(item => {
						const active = tab === item.id;
						return (
							<button
								key={item.id}
								type="button"
								onClick={() => selectTab(item.id)}
								className={`relative shrink-0 py-4 text-[13.5px] font-semibold transition-colors ${
									active
										? "text-[#1b2559]"
										: "text-[#707eae] hover:text-[#1b2559]"
								}`}
							>
								{item.label}
								{active && (
									<span className="absolute inset-x-0 bottom-0 h-0.5 rounded-full bg-[#1b2559]" />
								)}
							</button>
						);
					})}
				</div>

				{tab === "info" ? (
					<form onSubmit={handleSaveProfile}>
						<div className="divide-y divide-dashed divide-[#e9edf7]">
							<section className="grid gap-5 px-6 py-6 lg:grid-cols-[240px_1fr]">
								<div>
									<h2 className="flex items-center gap-2 text-[15px] font-bold text-[#1b2559]">
										<UserRound size={17} className="text-[#707eae]" />
										Thông tin cá nhân
									</h2>
									<p className="mt-1.5 text-[12.5px] leading-relaxed text-[#707eae]">
										Cập nhật họ tên và thông tin hiển thị của bạn trên hệ thống.
									</p>
								</div>

								<div className="max-w-2xl space-y-4">
									<label className="block">
										<span className="mb-1.5 block text-[13px] font-semibold text-[#2b3674]">
											Họ và tên <span className="text-rose-500">*</span>
										</span>
										<input
											type="text"
											value={fullName}
											onChange={event => setFullName(event.target.value)}
											placeholder="Nguyễn Văn A"
										/>
									</label>

									<div className="grid gap-4 md:grid-cols-3">
										<label className="block">
											<span className="mb-1.5 block text-[13px] font-semibold text-[#2b3674]">
												Tên đăng nhập
											</span>
											<input
												type="text"
												value={currentUser.username || ""}
												readOnly
												className="bg-[#f9fbff] font-mono text-[#707eae]"
											/>
										</label>
										<label className="block">
											<span className="mb-1.5 block text-[13px] font-semibold text-[#2b3674]">
												Vai trò
											</span>
											<input
												type="text"
												value={roleLabel}
												readOnly
												className="bg-[#f9fbff] text-[#707eae]"
											/>
										</label>
										<label className="block">
											<span className="mb-1.5 block text-[13px] font-semibold text-[#2b3674]">
												Giới tính
											</span>
											<Combobox
												value={gender}
												onChange={event =>
													setGender(
														event.target.value as "MALE" | "FEMALE" | "",
													)
												}
											>
												<option value="">Chưa xác định</option>
												<option value="MALE">Nam</option>
												<option value="FEMALE">Nữ</option>
											</Combobox>
										</label>
									</div>
								</div>
							</section>

							<section className="grid gap-5 px-6 py-6 lg:grid-cols-[240px_1fr]">
								<div>
									<h2 className="flex items-center gap-2 text-[15px] font-bold text-[#1b2559]">
										<Camera size={17} className="text-[#707eae]" />
										Ảnh đại diện
									</h2>
									<p className="mt-1.5 text-[12.5px] leading-relaxed text-[#707eae]">
										Ảnh này hiển thị trên hồ sơ, header và tin nhắn nội bộ.
									</p>
								</div>

								<div className="flex flex-wrap items-center gap-5">
									<div
										role="button"
										tabIndex={0}
										onClick={() => fileRef.current?.click()}
										onKeyDown={event => {
											if (event.key === "Enter" || event.key === " ") {
												event.preventDefault();
												fileRef.current?.click();
											}
										}}
										onDragOver={event => {
											event.preventDefault();
											setDragging(true);
										}}
										onDragLeave={() => setDragging(false)}
										onDrop={event => {
											event.preventDefault();
											setDragging(false);
											handleAvatarFile(event.dataTransfer.files?.[0]);
										}}
										className={`group relative flex h-28 w-28 cursor-pointer items-center justify-center overflow-hidden rounded-full border-2 border-dashed transition-colors ${
											dragging
												? "border-[#3b82f6] bg-[#eff6ff]/50"
												: "border-[#e0e5f2] bg-[#fcfcfd] hover:border-[#3b82f6] hover:bg-[#eff6ff]/30"
										}`}
										title="Chọn hoặc kéo thả ảnh đại diện"
									>
										<img
											src={previewAvatar}
											alt="Ảnh đại diện"
											className="h-full w-full object-cover"
										/>
										<span className="absolute inset-0 flex items-center justify-center bg-black/35 text-white opacity-0 transition-opacity group-hover:opacity-100">
											<Camera size={20} />
										</span>
									</div>

									<div className="space-y-2">
										<div className="flex flex-wrap gap-2">
											<button
												type="button"
												onClick={() => fileRef.current?.click()}
												className="erp-btn"
											>
												<UploadCloud size={15} />
												Chọn ảnh
											</button>
											{avatar && (
												<button
													type="button"
													onClick={() => setAvatar(null)}
													className="erp-btn text-rose-500"
												>
													Gỡ ảnh
												</button>
											)}
										</div>
										<p className="text-[11.5px] text-[#a3aed0]">
											PNG, JPG, GIF hoặc WebP. Tối đa 2MB.
										</p>
									</div>

									<input
										ref={fileRef}
										type="file"
										accept="image/png,image/jpeg,image/gif,image/webp"
										className="hidden"
										onChange={event => {
											handleAvatarFile(event.target.files?.[0]);
											event.target.value = "";
										}}
									/>
								</div>
							</section>

							<section className="grid gap-5 px-6 py-6 lg:grid-cols-[240px_1fr]">
								<div>
									<h2 className="flex items-center gap-2 text-[15px] font-bold text-[#1b2559]">
										<Laptop size={17} className="text-[#707eae]" />
										Thiết bị đăng nhập
									</h2>
									<p className="mt-1.5 text-[12.5px] leading-relaxed text-[#707eae]">
										Bạn đang đăng nhập trên {sessions.length}/
										{MAX_LOGIN_SESSIONS} thiết bị. Có thể đăng xuất các thiết
										bị không còn sử dụng.
									</p>
								</div>

								<div className="max-w-2xl space-y-2">
									{sessionsLoading ? (
										<div className="rounded-xl border border-[#e9edf7] px-4 py-6 text-center text-[12.5px] text-[#a3aed0]">
											Đang tải danh sách thiết bị...
										</div>
									) : sessions.length === 0 ? (
										<div className="rounded-xl border border-dashed border-[#e9edf7] px-4 py-6 text-center text-[12.5px] text-[#a3aed0]">
											Chưa có phiên đăng nhập nào
										</div>
									) : (
										sessions.map(session => {
											const Icon = isMobileDevice(session.userAgent)
												? Smartphone
												: Laptop;
											return (
												<div
													key={session.id}
													className={`flex items-start justify-between gap-3 rounded-xl border p-3.5 ${
														session.isCurrent
															? "border-[#d0dcfb] bg-[#f7f9fe]"
															: "border-[#e9edf7] bg-white"
													}`}
												>
													<div className="flex min-w-0 items-start gap-3">
														<span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[#f4f7fe] text-[#707eae]">
															<Icon size={17} />
														</span>
														<div className="min-w-0">
															<div className="flex flex-wrap items-center gap-2">
																<b className="text-[13px] font-bold text-[#1b2559]">
																	{deviceName(session.userAgent)}
																</b>
																{session.isCurrent && (
																	<span className="rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[9.5px] font-bold uppercase tracking-wide text-emerald-600">
																		Thiết bị này
																	</span>
																)}
															</div>
															<p className="mt-0.5 truncate text-[11.5px] text-[#a3aed0]">
																{session.ip || "Không xác định IP"} •{" "}
																{formatSessionTime(session.createdAt)}
															</p>
														</div>
													</div>
													{!session.isCurrent && (
														<button
															type="button"
															onClick={() => void handleRevokeSession(session)}
															disabled={revokingSessionId === session.id}
															className="flex shrink-0 items-center gap-1.5 rounded-lg border border-[#e9edf7] px-2.5 py-1.5 text-[11px] font-semibold text-[#707eae] transition-colors hover:border-rose-200 hover:bg-rose-50 hover:text-rose-500 disabled:opacity-40"
															title="Đăng xuất thiết bị này"
														>
															<Trash2 size={13} />
															{revokingSessionId === session.id
																? "Đang xử lý..."
																: "Đăng xuất"}
														</button>
													)}
												</div>
											);
										})
									)}
								</div>
							</section>
						</div>

						<div className="flex items-center justify-end gap-2 border-t border-[#e9edf7] bg-[#f9fbff] px-6 py-4">
							<button
								type="button"
								onClick={resetProfile}
								disabled={!profileDirty || savingProfile}
								className="erp-btn disabled:opacity-40"
							>
								Hủy
							</button>
							<button
								type="submit"
								disabled={!profileDirty || savingProfile}
								className="erp-btn erp-btn-primary disabled:opacity-50"
							>
								{savingProfile ? "Đang lưu..." : "Lưu thay đổi"}
							</button>
						</div>
					</form>
				) : (
					<form onSubmit={handleChangePassword}>
						<div className="divide-y divide-dashed divide-[#e9edf7]">
							<section className="grid gap-5 px-6 py-6 lg:grid-cols-[240px_1fr]">
								<div>
									<h2 className="flex items-center gap-2 text-[15px] font-bold text-[#1b2559]">
										<KeyRound size={17} className="text-[#707eae]" />
										Đổi mật khẩu
									</h2>
									<p className="mt-1.5 text-[12.5px] leading-relaxed text-[#707eae]">
										Đặt mật khẩu mới để bảo vệ tài khoản và chứng từ của bạn.
									</p>
								</div>

								<div className="max-w-xl space-y-4">
									<Field>
										<FieldLabel required>Mật khẩu hiện tại</FieldLabel>
										<PasswordInput
											required
											name="oldPassword"
											value={passwordForm.oldPassword}
											onChange={event =>
												setPasswordForm({
													...passwordForm,
													oldPassword: event.target.value,
												})
											}
											placeholder="••••••••"
										/>
									</Field>

									<div className="grid gap-4 md:grid-cols-2">
										<Field>
											<FieldLabel required>
												Mật khẩu mới (tối thiểu 6 ký tự)
											</FieldLabel>
											<PasswordInput
												required
												name="newPassword"
												value={passwordForm.newPassword}
												onChange={event =>
													setPasswordForm({
														...passwordForm,
														newPassword: event.target.value,
													})
												}
												placeholder="••••••••"
											/>
										</Field>
										<Field>
											<FieldLabel required>Nhập lại mật khẩu mới</FieldLabel>
											<PasswordInput
												required
												name="confirmPassword"
												value={passwordForm.confirmPassword}
												onChange={event =>
													setPasswordForm({
														...passwordForm,
														confirmPassword: event.target.value,
													})
												}
												placeholder="••••••••"
											/>
										</Field>
									</div>

									<p className="text-[11.5px] text-[#a3aed0]">
										Nên đổi mật khẩu định kỳ và không dùng lại mật khẩu cũ.
									</p>
								</div>
							</section>
						</div>

						<div className="flex items-center justify-end gap-2 border-t border-[#e9edf7] bg-[#f9fbff] px-6 py-4">
							<button
								type="button"
								onClick={resetPassword}
								disabled={savingPassword}
								className="erp-btn disabled:opacity-40"
							>
								Hủy
							</button>
							<button
								type="submit"
								disabled={savingPassword}
								className="erp-btn erp-btn-primary disabled:opacity-50"
							>
								{savingPassword ? "Đang lưu..." : "Lưu mật khẩu"}
							</button>
						</div>
					</form>
				)}
			</div>
		</div>
	);
}
