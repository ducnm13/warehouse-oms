import React, { useState, useEffect, useRef, useCallback } from "react";
import { useNavigate } from "react-router-dom";
import {
	Menu,
	Bell,
	History,
	ChevronDown,
	HelpCircle,
	Compass,
	MessageSquare,
	Settings,
	Check,
} from "lucide-react";
import { startGuidedTour } from "./GuidedTour";
import { User as UserType } from "../types";
import { hasPermission, getModuleAccess } from "../lib/permissions";
import { resolveUserAvatar } from "../lib/avatar";
import { apiV1 } from "../lib/apiV1";

interface HeaderProps {
	sidebarOpen: boolean;
	setSidebarOpen: (arg: boolean) => void;
	user: UserType | null;
	onLogout: () => void;
}

interface AuditLog {
	id: number;
	action: string;
	details: string;
	userName: string;
	createdAt: string;
}

interface ChatConversation {
	id: number;
	name: string;
	isGroup: boolean;
	avatarUrl: string | null;
	gender: "MALE" | "FEMALE" | null;
	unread: number;
	lastMessage: { id: number; body: string; senderId: number; createdAt: string } | null;
}

type Panel = "notifications" | "messages" | "settings" | "account" | null;

const LAST_SEEN_LOG_KEY = "notifications-last-seen-id";
const latestLogId = (rows: AuditLog[]) =>
	rows.reduce((max, row) => Math.max(max, Number(row.id) || 0), 0);

const relativeTime = (iso: string) => {
	const date = new Date(iso);
	if (Number.isNaN(date.getTime())) return "";
	const diff = Date.now() - date.getTime();
	if (diff < 60_000) return "Vừa xong";
	const minutes = Math.floor(diff / 60_000);
	if (minutes < 60) return `${minutes} phút trước`;
	const hours = Math.floor(minutes / 60);
	if (hours < 24) return `${hours} giờ trước`;
	const days = Math.floor(hours / 24);
	if (days < 30) return `${days} ngày trước`;
	const months = Math.floor(days / 30);
	if (months < 12) return `${months} tháng trước`;
	return `${Math.floor(months / 12)} năm trước`;
};

const ICON_BUTTON =
	"relative flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-[#e9edf7] bg-white text-[#707eae] transition-all hover:border-[#d0dcfb] hover:bg-[#f7f9fe] hover:text-[#3b82f6] active:scale-95 sm:h-10 sm:w-10";

const Header = ({
	sidebarOpen,
	setSidebarOpen,
	user,
	onLogout,
}: HeaderProps) => {
	const navigate = useNavigate();
	const clusterRef = useRef<HTMLDivElement>(null);
	const [panel, setPanel] = useState<Panel>(null);

	const access = getModuleAccess(user?.role, user?.permissions);
	const canViewAuditLogs =
		Boolean(user?.role) &&
		hasPermission(user?.role, user?.permissions, "audit.view");
	const canUseChat = access.chat;
	const canManageCompany = access.company;

	// ── Thông báo (nhật ký hoạt động) ──────────────────────────────────
	const [logs, setLogs] = useState<AuditLog[]>([]);
	const [lastSeenLogId, setLastSeenLogId] = useState(() =>
		Number(localStorage.getItem(LAST_SEEN_LOG_KEY) || 0),
	);
	const newestLogId = latestLogId(logs);
	const hasUnreadNotifications = newestLogId > lastSeenLogId;

	const fetchLogs = useCallback(async () => {
		try {
			const res = await fetch("/api/audit-logs?limit=10", {
				headers: { Authorization: `Bearer ${localStorage.getItem("token")}` },
			});
			if (res.ok) {
				const body = await res.json();
				const rows: AuditLog[] = Array.isArray(body) ? body : body.data || [];
				setLogs(rows);
				return rows;
			}
		} catch (err) {
			console.error("Lỗi khi tải lịch sử thao tác", err);
		}
		return [];
	}, []);

	const markNotificationsRead = useCallback(
		(rows: AuditLog[] = logs) => {
			const newest = latestLogId(rows);
			if (!newest) return;
			localStorage.setItem(LAST_SEEN_LOG_KEY, String(newest));
			setLastSeenLogId(current => Math.max(current, newest));
		},
		[logs],
	);

	useEffect(() => {
		if (!canViewAuditLogs) return;
		void fetchLogs();
		const interval = window.setInterval(() => void fetchLogs(), 60_000);
		const onVisible = () => {
			if (document.visibilityState === "visible") void fetchLogs();
		};
		document.addEventListener("visibilitychange", onVisible);
		return () => {
			window.clearInterval(interval);
			document.removeEventListener("visibilitychange", onVisible);
		};
	}, [canViewAuditLogs, fetchLogs]);

	// ── Tin nhắn ───────────────────────────────────────────────────────
	const [conversations, setConversations] = useState<ChatConversation[]>([]);
	const unreadMessages = conversations.reduce(
		(total, conversation) => total + (Number(conversation.unread) || 0),
		0,
	);

	const fetchConversations = useCallback(async () => {
		try {
			const res = await apiV1<ChatConversation[]>("/api/v1/chat/conversations");
			setConversations(res.data || []);
		} catch {
			// poll nền lỗi thì bỏ qua
		}
	}, []);

	useEffect(() => {
		if (!canUseChat) {
			setConversations([]);
			return;
		}
		void fetchConversations();
		const interval = window.setInterval(() => void fetchConversations(), 20_000);
		const onVisible = () => {
			if (document.visibilityState === "visible") void fetchConversations();
		};
		document.addEventListener("visibilitychange", onVisible);
		return () => {
			window.clearInterval(interval);
			document.removeEventListener("visibilitychange", onVisible);
		};
	}, [canUseChat, fetchConversations]);

	// ── Đóng popup khi click ra ngoài ──────────────────────────────────
	useEffect(() => {
		const handleClickOutside = (event: MouseEvent) => {
			if (
				clusterRef.current &&
				!clusterRef.current.contains(event.target as Node)
			) {
				setPanel(null);
			}
		};
		document.addEventListener("mousedown", handleClickOutside);
		return () => document.removeEventListener("mousedown", handleClickOutside);
	}, []);

	const togglePanel = (next: Exclude<Panel, null>) =>
		setPanel(current => (current === next ? null : next));

	const openConversation = (conversationId: number) => {
		setPanel(null);
		navigate(`/chat?c=${conversationId}`);
	};

	const handleSeeAllLogs = () => {
		setPanel(null);
		navigate("/audit-logs");
	};

	return (
		<header
			data-tour="header"
			className="sticky top-0 z-40 flex h-[60px] w-full border-b border-[#e9edf7] bg-white/90 backdrop-blur"
		>
			<div className="flex flex-grow items-center justify-between px-4 md:px-6">
				<div className="flex items-center gap-2 sm:gap-4 lg:hidden">
					<button
						aria-controls="sidebar"
						onClick={e => {
							e.stopPropagation();
							setSidebarOpen(!sidebarOpen);
						}}
						className="z-50 block rounded-md border border-slate-200 bg-white p-1.5 shadow-sm lg:hidden"
					>
						<Menu size={20} />
					</button>
				</div>

				<div className="hidden min-w-0 xl:block">
					<p className="truncate text-sm font-bold">
						CÔNG TY TNHH SẢN XUẤT THƯƠNG MẠI DỊCH VỤ CHALLENGE
					</p>
					<p className="truncate text-[11px]">
						Phần mềm quản trị và vận hành doanh nghiệp nội bộ
					</p>
				</div>

				<div className="flex shrink-0 items-center gap-2 sm:gap-3">
					<div ref={clusterRef} className="flex shrink-0 items-center gap-1.5 sm:gap-2">
						{/* ── Thông báo ─────────────────────────────────────── */}
						{canViewAuditLogs && (
							<div className="relative">
								<button
									type="button"
									data-tour="notifications"
									onClick={() => {
										togglePanel("notifications");
										void fetchLogs();
									}}
									title="Thông báo"
									className={ICON_BUTTON}
								>
									<Bell size={19} />
									{hasUnreadNotifications && (
										<span className="absolute right-1.5 top-1.5 h-2.5 w-2.5 rounded-full bg-[#ffb547] ring-2 ring-white" />
									)}
								</button>

								{panel === "notifications" && (
									<div className="fixed left-3 right-3 top-[68px] z-[60] mt-0 w-auto origin-top-right overflow-hidden rounded-2xl border border-[#eef2fb] bg-white shadow-[14px_17px_40px_4px_rgba(112,144,176,0.16)] sm:absolute sm:left-auto sm:right-0 sm:top-full sm:mt-2 sm:w-[380px]">
										<div className="flex items-center justify-between px-5 pb-2 pt-4">
											<h3 className="text-[16px] font-bold text-[#1b2559]">
												Thông báo
											</h3>
											<label className="flex cursor-pointer select-none items-center gap-2 text-[11px] font-semibold text-[#a3aed0]">
												<input
													type="checkbox"
													checked={!hasUnreadNotifications}
													onChange={() => markNotificationsRead()}
													className="h-3.5 w-3.5 rounded border-slate-300 accent-[#3b82f6]"
												/>
												Đánh dấu đã đọc
											</label>
										</div>

										<div className="custom-scrollbar max-h-[420px] space-y-0.5 overflow-y-auto px-2 pb-2">
											{logs.length > 0 ? (
												logs.map(log => {
													const unread = Number(log.id) > lastSeenLogId;
													return (
														<button
															key={log.id}
															type="button"
															onClick={handleSeeAllLogs}
															className="flex w-full items-start gap-3 rounded-xl p-3 text-left transition-colors hover:bg-[#f7f9fe]"
														>
															<span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[#f4f7fe] text-[#707eae]">
																<History size={16} />
															</span>
															<span className="min-w-0 flex-1">
																<span className="flex items-center justify-between gap-3">
																	<span className="truncate text-[13px] font-bold text-[#1b2559]">
																		{log.action}
																	</span>
																	<span className="shrink-0 text-[11px] font-medium text-[#a3aed0]">
																		{relativeTime(log.createdAt)}
																	</span>
																</span>
																<span className="mt-0.5 line-clamp-2 block text-[12px] leading-relaxed text-[#707eae]">
																	{log.details}
																</span>
																<span className="mt-1 block text-[10px] font-semibold uppercase tracking-wider text-[#a3aed0]">
																	{log.userName}
																</span>
															</span>
															<span className="mt-1 shrink-0">
																{unread ? (
																	<span className="block h-2 w-2 rounded-full bg-[#3b82f6]" />
																) : (
																	<Check size={14} className="text-[#c4cbe0]" />
																)}
															</span>
														</button>
													);
												})
											) : (
												<div className="px-4 py-10 text-center">
													<History
														className="mx-auto mb-2 text-[#dfe4f2]"
														size={40}
													/>
													<p className="text-[12px] font-medium text-[#a3aed0]">
														Chưa có hoạt động nào
													</p>
												</div>
											)}
										</div>

										<button
											type="button"
											onClick={handleSeeAllLogs}
											className="w-full border-t border-[#eef2fb] py-3 text-center text-[12px] font-semibold text-[#3b82f6] transition-colors hover:bg-[#f7f9fe]"
										>
											Xem tất cả hoạt động
										</button>
									</div>
								)}
							</div>
						)}

						{/* ── Tin nhắn ──────────────────────────────────────── */}
						{canUseChat && (
							<div className="relative">
								<button
									type="button"
									data-tour="/chat"
									onClick={() => {
										togglePanel("messages");
										void fetchConversations();
									}}
									title="Tin nhắn"
									className={ICON_BUTTON}
								>
									<MessageSquare size={19} />
									{unreadMessages > 0 && (
										<span className="absolute right-1.5 top-1.5 h-2.5 w-2.5 rounded-full bg-[#05cd99] ring-2 ring-white" />
									)}
								</button>

								{panel === "messages" && (
									<div className="fixed left-3 right-3 top-[68px] z-[60] mt-0 w-auto origin-top-right overflow-hidden rounded-2xl border border-[#eef2fb] bg-white shadow-[14px_17px_40px_4px_rgba(112,144,176,0.16)] sm:absolute sm:left-auto sm:right-0 sm:top-full sm:mt-2 sm:w-[380px]">
										<div className="flex items-center justify-between px-5 pb-2 pt-4">
											<h3 className="text-[16px] font-bold text-[#1b2559]">
												Tin nhắn
											</h3>
											<button
												type="button"
												onClick={() => {
													setPanel(null);
													navigate("/chat");
												}}
												className="text-[11px] font-semibold text-[#a3aed0] transition-colors hover:text-[#3b82f6]"
											>
												Xem tất cả
											</button>
										</div>

										<div className="custom-scrollbar max-h-[420px] space-y-0.5 overflow-y-auto px-2 pb-2">
											{conversations.length > 0 ? (
												conversations.map(conversation => {
													const lastMessage = conversation.lastMessage;
													return (
														<button
															key={conversation.id}
															type="button"
															onClick={() => openConversation(conversation.id)}
															className="flex w-full items-center gap-3 rounded-xl p-3 text-left transition-colors hover:bg-[#f7f9fe]"
														>
															<span className="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-full bg-[#eff6ff] text-[12px] font-bold text-[#3b82f6]">
																<img
																	src={resolveUserAvatar({
																		avatarUrl: conversation.avatarUrl,
																		gender: conversation.gender,
																	})}
																	alt=""
																	className="h-full w-full object-cover"
																/>
															</span>
															<span className="min-w-0 flex-1">
																<span className="truncate block text-[13px] font-bold text-[#1b2559]">
																	{conversation.name}
																</span>
																<span className="mt-0.5 truncate block text-[12px] text-[#707eae]">
																	{lastMessage?.body || "Chưa có tin nhắn"}
																</span>
															</span>
															<span className="flex shrink-0 flex-col items-end gap-1">
																<span className="text-[11px] font-medium text-[#a3aed0]">
																	{lastMessage
																		? relativeTime(lastMessage.createdAt)
																		: ""}
																</span>
																{conversation.unread > 0 ? (
																	<span className="block h-2 w-2 rounded-full bg-[#3b82f6]" />
																) : (
																	<Check size={14} className="text-[#c4cbe0]" />
																)}
															</span>
														</button>
													);
												})
											) : (
												<div className="px-4 py-10 text-center">
													<MessageSquare
														className="mx-auto mb-2 text-[#dfe4f2]"
														size={40}
													/>
													<p className="text-[12px] font-medium text-[#a3aed0]">
														Chưa có hội thoại nào
													</p>
												</div>
											)}
										</div>

										<button
											type="button"
											onClick={() => {
												setPanel(null);
												navigate("/chat");
											}}
											className="w-full border-t border-[#eef2fb] py-3 text-center text-[12px] font-semibold text-[#3b82f6] transition-colors hover:bg-[#f7f9fe]"
										>
											Mở trang tin nhắn
										</button>
									</div>
								)}
							</div>
						)}

						{/* ── Cài đặt / trợ giúp ────────────────────────────── */}
						<div className="relative">
							<button
								type="button"
								data-tour="help"
								onClick={() => togglePanel("settings")}
								title="Cài đặt và trợ giúp"
								className={ICON_BUTTON}
							>
								<Settings size={19} />
							</button>

							{panel === "settings" && (
								<div className="fixed left-3 right-3 top-[68px] z-[60] mt-0 w-auto origin-top-right overflow-hidden rounded-2xl border border-[#eef2fb] bg-white py-2 shadow-[14px_17px_40px_4px_rgba(112,144,176,0.16)] sm:absolute sm:left-auto sm:right-0 sm:top-full sm:mt-2 sm:w-60">
									<button
										type="button"
										onClick={() => {
											setPanel(null);
											window.open(
												"/user-guide",
												"_blank",
												"noopener,noreferrer",
											);
										}}
										className="flex w-full items-center gap-3 px-4 py-2.5 text-[13px] font-semibold text-[#707eae] transition-colors hover:bg-[#eff6ff] hover:text-[#3b82f6]"
									>
										<HelpCircle size={16} />
										Hướng dẫn sử dụng
									</button>
									<button
										type="button"
										onClick={() => {
											setPanel(null);
											startGuidedTour();
										}}
										className="flex w-full items-center gap-3 px-4 py-2.5 text-[13px] font-semibold text-[#707eae] transition-colors hover:bg-[#eff6ff] hover:text-[#3b82f6]"
									>
										<Compass size={16} />
										Bắt đầu tour hướng dẫn
									</button>
									{canManageCompany && (
										<button
											type="button"
											onClick={() => {
												setPanel(null);
												navigate("/company-settings");
											}}
											className="flex w-full items-center gap-3 px-4 py-2.5 text-[13px] font-semibold text-[#707eae] transition-colors hover:bg-[#eff6ff] hover:text-[#3b82f6]"
										>
											<Settings size={16} />
											Cấu hình doanh nghiệp
										</button>
									)}
								</div>
							)}
						</div>

						{/* ── Tài khoản ─────────────────────────────────────── */}
						<div className="relative" data-tour="account">
							<button
								type="button"
								onClick={() => togglePanel("account")}
								className="group flex items-center gap-3 rounded-full p-1 transition-all duration-200 hover:bg-slate-50"
							>
								<div className="hidden text-right lg:block">
									<span className="block text-sm font-bold uppercase tracking-tight text-[#1b2559]">
										{user?.fullName}
									</span>
									<span className="block text-[10px] font-bold uppercase tracking-widest text-[#a3aed0]">
										{user?.roleName || user?.role}
									</span>
								</div>

								<div className="flex items-center gap-2">
									<div className="flex h-10 w-10 items-center justify-center overflow-hidden rounded-full border-2 border-white bg-[#eff6ff] text-lg font-black text-[#3b82f6] shadow-sm ring-1 ring-[#eef2fb] transition-transform group-hover:scale-105">
										{user ? (
											<img
												src={resolveUserAvatar(user)}
												alt="Ảnh đại diện"
												className="h-full w-full object-cover"
											/>
										) : (
											"U"
										)}
									</div>
									<ChevronDown
										size={16}
										className={`text-[#a3aed0] transition-transform duration-200 ${
											panel === "account" ? "rotate-180" : ""
										}`}
									/>
								</div>
							</button>

							{panel === "account" && (
								<div className="fixed left-3 right-3 top-[68px] z-[60] mt-0 w-auto origin-top-right overflow-hidden rounded-2xl border border-[#eef2fb] bg-white shadow-[14px_17px_40px_4px_rgba(112,144,176,0.16)] sm:absolute sm:left-auto sm:right-0 sm:top-full sm:mt-2 sm:w-[300px]">
									<div className="flex items-center gap-3 border-b border-[#eef2fb] px-5 py-4">
										<div className="flex h-14 w-14 shrink-0 items-center justify-center overflow-hidden rounded-full bg-[#eff6ff] text-xl font-black text-[#3b82f6]">
											{user ? (
												<img
													src={resolveUserAvatar(user)}
													alt="Ảnh đại diện"
													className="h-full w-full object-cover"
												/>
											) : (
												"U"
											)}
										</div>
										<div className="min-w-0">
											<p className="truncate text-[15px] font-bold text-[#1b2559]">
												{user?.fullName}
											</p>
											<p className="mt-0.5 truncate text-[12.5px] font-medium text-[#707eae]">
												@{user?.username}
											</p>
										</div>
									</div>

									<div className="py-2">
										<button
											type="button"
											onClick={() => {
												setPanel(null);
												navigate("/profile");
											}}
											className="w-full px-5 py-2.5 text-left text-[13.5px] font-semibold text-[#2b3674] transition-colors hover:bg-[#f7f9fe]"
										>
											Hồ sơ cá nhân
										</button>
										<button
											type="button"
											onClick={() => {
												setPanel(null);
												navigate("/profile?tab=security");
											}}
											className="w-full px-5 py-2.5 text-left text-[13.5px] font-semibold text-[#2b3674] transition-colors hover:bg-[#f7f9fe]"
										>
											Cài đặt tài khoản
										</button>
									</div>

									<div className="border-t border-[#eef2fb] py-2">
										<button
											type="button"
											onClick={() => {
												setPanel(null);
												onLogout();
											}}
											className="w-full px-5 py-2.5 text-left text-[13.5px] font-semibold text-[#1b2559] transition-colors hover:bg-[#f7f9fe]"
										>
											Đăng xuất
										</button>
									</div>
								</div>
							)}
						</div>
					</div>
				</div>
			</div>
		</header>
	);
};

export default Header;
