import Combobox from "../components/Combobox";
import React, { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import MonthPicker from "../components/MonthPicker";
import {
	Activity,
	BookOpen,
	Boxes,
	LayoutDashboard,
	Link2,
	QrCode,
	RefreshCw,
	ShoppingBag,
	Users,
	Wallet,
} from "lucide-react";
import { apiV1 } from "../lib/apiV1";
import toast from "../components/ui/toast";
import { useEscapeKey } from "../hooks/useEscapeKey";
import { useHasPermission } from "../hooks/useHasPermission";
import {
	KiotVietBranchOption,
	KiotVietResourceMeta,
} from "../components/kiotviet/KiotVietResourceBrowser";
import KiotVietResourceBrowser from "../components/kiotviet/KiotVietResourceBrowser";
import KiotVietDashboard from "./KiotVietDashboard";
import { qty, ReportCard, StatCard, StatGrid } from "../components/reports/ReportKit";

type TabKey = "overview" | "sales" | "supply" | "menu" | "customers" | "finance";

/** Nhóm phân hệ theo nghiệp vụ (khớp 6 tab workspace). */
const TAB_RESOURCE_KEYS: Record<Exclude<TabKey, "overview">, string[]> = {
	sales: ["invoices", "orders", "returns", "qrTransactions"],
	supply: ["productInventories", "purchaseOrders", "transfers", "suppliers"],
	menu: ["products", "categories", "pricebooks", "pricebookDetails", "productAttributes", "surcharges", "trademarks"],
	customers: ["customers", "customerGroups", "coupons", "vouchers", "saleChannels", "locations"],
	finance: ["cashflows", "bankAccounts", "settings", "branches", "users"],
};

type SyncCursor = {
	resource: string;
	label: string;
	group: string;
	lastModifiedFrom: string | null;
	lastRunAt: string | null;
	lastStatus: string;
	lastMessage: string | null;
	supported: boolean;
	webhook: boolean;
	scheduled: boolean;
};

type SyncLog = {
	id: string;
	resource: string;
	status: string;
	message: string | null;
	fetched: number;
	processed: number;
	failed: number;
	durationMs: number;
	startedAt: string;
	finishedAt: string | null;
};

type SyncOverview = {
	configured: boolean;
	enabled: boolean;
	transactionIntervalSeconds: number;
	masterIntervalMinutes: number;
	summary: { success: number; partial: number; error: number };
	cursors: SyncCursor[];
	logs: SyncLog[];
};

type SyncTotals = { fetched: number; processed: number; failed: number };

type BackfillMonth = {
	month: string;
	dbCount: number;
	status: string;
	fetched: number;
	processed: number;
	failed: number;
	message: string | null;
	finishedAt: string | null;
};

type BackfillStatus = {
	running: boolean;
	resource: string;
	months: BackfillMonth[];
	summary: { months: number; done: number; pending: number; dbCount: number };
};

const WEBHOOK_EVENTS = [
	"customer.update",
	"customer.delete",
	"product.update",
	"product.delete",
	"stock.update",
	"order.update",
	"invoice.update",
	"pricebook.update",
	"pricebook.delete",
	"pricebookdetail.update",
	"pricebookdetail.delete",
	"category.update",
	"category.delete",
	"branch.update",
	"branch.delete",
	"payment.qr.update",
];

const formatDateTime = (value: string | null | undefined) => {
	if (!value) return "—";
	const date = new Date(value);
	if (Number.isNaN(date.getTime())) return "—";
	return date.toLocaleString("vi-VN", {
		hour: "2-digit",
		minute: "2-digit",
		day: "2-digit",
		month: "2-digit",
		year: "numeric",
	});
};

const statusClass = (status: string) => {
	if (status === "ERROR") return "border-red-200 bg-red-50 text-red-600";
	if (status === "PARTIAL") return "border-amber-200 bg-amber-50 text-amber-700";
	if (status === "SUCCESS") return "border-emerald-200 bg-emerald-50 text-emerald-700";
	if (status === "RUNNING") return "border-blue-200 bg-blue-50 text-blue-600";
	return "border-slate-200 bg-slate-100 text-slate-500";
};

const asArray = (value: unknown): Record<string, any>[] => {
	if (Array.isArray(value)) return value as Record<string, any>[];
	if (value && typeof value === "object") {
		const record = value as Record<string, any>;
		for (const key of ["data", "items", "webhooks", "results"]) {
			if (Array.isArray(record[key])) return record[key];
		}
	}
	return [];
};

export default function KiotVietWorkspace() {
	const [tab, setTab] = useState<TabKey>("overview");
	const canManage = useHasPermission("kiotviet.manage");

	const resourcesQuery = useQuery({
		queryKey: ["kiotviet-resources"],
		queryFn: () => apiV1<KiotVietResourceMeta[]>("/api/v1/kiotviet/resources"),
		staleTime: 30 * 60_000,
	});

	const branchesQuery = useQuery({
		queryKey: ["kiotviet-branches"],
		queryFn: () => apiV1<KiotVietBranchOption[]>("/api/v1/kiotviet/branch-options"),
		staleTime: 5 * 60_000,
	});

	const resources = resourcesQuery.data?.data || [];
	const branches = branchesQuery.data?.data || [];
	const resourcesByKey = useMemo(() => {
		const map = new Map<string, KiotVietResourceMeta>();
		for (const resource of resources) map.set(resource.key, resource);
		return map;
	}, [resources]);
	const pickResources = (keys: string[]) =>
		keys
			.map(key => resourcesByKey.get(key))
			.filter((item): item is KiotVietResourceMeta => Boolean(item) && item.supported !== false);

	const tabs: Array<{ key: TabKey; label: string; icon: React.FC<any> }> = [
		{ key: "overview", label: "Tổng quan chuỗi", icon: LayoutDashboard },
		{ key: "sales", label: "Bán hàng & Đơn hàng", icon: ShoppingBag },
		{ key: "supply", label: "Kho & Chuỗi cung ứng", icon: Boxes },
		{ key: "menu", label: "Thực đơn & Giá", icon: BookOpen },
		{ key: "customers", label: "Khách hàng & Marketing", icon: Users },
		{ key: "finance", label: "Sổ quỹ & Cấu hình Sync", icon: Wallet },
	];

	return (
		<div className="erp-page">
			<div className="erp-page-header">
				<div>
					<h1>Không gian KiotViet FnB</h1>
					<p>
						Đồng bộ 2 chiều các phân hệ KiotViet FnB đang mở cho tenant: bán hàng &amp; kho,
						thực đơn, khách hàng, chi nhánh và nhân viên.
					</p>
				</div>
			</div>

			<div className="erp-card mb-4 overflow-x-auto p-1.5">
				<div className="flex min-w-max items-center gap-1">
					{tabs.map(item => {
						const Icon = item.icon;
						return (
							<button
								key={item.key}
								type="button"
								onClick={() => setTab(item.key)}
								className={`inline-flex items-center gap-2 rounded-xl px-3.5 py-2 text-[13px] font-semibold transition ${
									tab === item.key
										? "bg-[#eff6ff] text-[#3b82f6]"
										: "text-slate-500 hover:bg-slate-50 hover:text-slate-700"
								}`}
							>
								<Icon size={16} />
								{item.label}
							</button>
						);
					})}
				</div>
			</div>

			{resourcesQuery.isError ? (
				<div className="erp-card border border-red-200 bg-red-50 p-4 text-[13px] text-red-700">
					Không tải được danh sách phân hệ KiotViet:{" "}
					{(resourcesQuery.error as Error).message}
				</div>
			) : null}

			{tab === "overview" ? <KiotVietDashboard /> : null}

			{tab === "sales" ? (
				<KiotVietResourceBrowser
					resources={pickResources(TAB_RESOURCE_KEYS.sales)}
					branches={branches}
					description="Hóa đơn bán hàng"
				/>
			) : null}

			{tab === "supply" ? (
				<KiotVietResourceBrowser
					resources={pickResources(TAB_RESOURCE_KEYS.supply)}
					branches={branches}
					description="Tồn kho theo chi nhánh"
				/>
			) : null}

			{tab === "menu" ? (
				<KiotVietResourceBrowser
					resources={pickResources(TAB_RESOURCE_KEYS.menu)}
					branches={branches}
					description="Hàng hóa/thực đơn và nhóm hàng"
				/>
			) : null}

			{tab === "customers" ? (
				<KiotVietResourceBrowser
					resources={pickResources(TAB_RESOURCE_KEYS.customers)}
					branches={branches}
					description="Khách hàng"
				/>
			) : null}

			{tab === "finance" ? (
				<div className="space-y-5">
					<SyncMonitor canManage={canManage} />
					<InvoiceBackfillPanel canManage={canManage} />
					<WebhookQrPanel
						canManage={canManage}
						qrSupported={resourcesByKey.get("qrTransactions")?.supported ?? true}
					/>
					<KiotVietResourceBrowser
						resources={pickResources(TAB_RESOURCE_KEYS.finance)}
						branches={branches}
						description="Chi nhánh và nhân viên"
					/>
				</div>
			) : null}
		</div>
	);
}

function SyncMonitor({ canManage }: { canManage: boolean }) {
	const queryClient = useQueryClient();
	const overview = useQuery({
		queryKey: ["kiotviet-sync-overview"],
		queryFn: () => apiV1<SyncOverview>("/api/v1/kiotviet/sync-overview"),
		refetchInterval: 30_000,
	});

	const data = overview.data?.data;
	// Chỉ hiển thị phân hệ KiotViet đã mở cho tenant; ẩn hoàn toàn phân hệ 404.
	const cursors = (data?.cursors || []).filter(cursor => cursor.supported !== false);

	const fullSync = useMutation({
		mutationFn: (full: boolean) =>
			apiV1<{ totals?: SyncTotals; started?: boolean }>("/api/v1/kiotviet/sync-now", {
				method: "POST",
				body: JSON.stringify({ full }),
			}),
		onSuccess: response => {
			const data = response.data;
			if (data?.started) {
				toast.success("Đã bắt đầu tải lại toàn bộ lịch sử ở chế độ nền. Theo dõi tiến độ bên dưới.");
			} else {
				const totals = data?.totals;
				toast.success(
					`Đã đồng bộ toàn bộ: ${qty(totals?.processed)} bản ghi${
						totals?.failed ? `, ${qty(totals.failed)} lỗi` : ""
					}`,
				);
			}
			queryClient.invalidateQueries({ queryKey: ["kiotviet-sync-overview"] });
		},
		onError: (error: any) => toast.error(error?.message || "Đồng bộ thất bại"),
	});

	const resourceSync = useMutation({
		mutationFn: ({ resource, full = false }: { resource: string; full?: boolean }) =>
			apiV1<{ label?: string; processed?: number; failed?: number; started?: boolean }>(
				`/api/v1/kiotviet/sync-resource/${resource}`,
				{ method: "POST", body: JSON.stringify({ full }) },
			),
		onSuccess: response => {
			const result = response.data;
			if (result?.started) {
				toast.success(`Đã bắt đầu tải lại lịch sử ${result.label} ở chế độ nền`);
			} else {
				toast.success(`Đã đồng bộ ${result?.label}: ${qty(result?.processed)} bản ghi`);
			}
			queryClient.invalidateQueries({ queryKey: ["kiotviet-sync-overview"] });
		},
		onError: (error: any) => toast.error(error?.message || "Đồng bộ phân hệ thất bại"),
	});

	return (
		<div className="space-y-4">
			<StatGrid>
				<StatCard
					label="Kết nối KiotViet"
					value={data?.configured ? "Đã cấu hình" : "Chưa cấu hình"}
					icon={Link2}
					tone={data?.configured ? "positive" : "warning"}
					hint={data?.enabled ? "Worker đồng bộ đang bật" : "Worker đồng bộ đang tắt"}
				/>
				<StatCard
					label="Nhóm giao dịch"
					value={`${qty(data?.transactionIntervalSeconds)} giây`}
					icon={Activity}
					hint="Chu kỳ polling hóa đơn, đơn hàng, kho"
				/>
				<StatCard
					label="Nhóm danh mục"
					value={`${qty(data?.masterIntervalMinutes)} phút`}
					icon={Boxes}
					hint="Chu kỳ polling danh mục nền tảng"
				/>
				<StatCard
					label="Trạng thái cursor"
					value={`${qty(data?.summary.success)} OK`}
					icon={RefreshCw}
					tone={data?.summary.error ? "negative" : "positive"}
					hint={`${qty(data?.summary.partial)} một phần · ${qty(data?.summary.error)} lỗi`}
				/>
			</StatGrid>

			<ReportCard
				title="Trạng thái từng phân hệ"
				description="Cursor lastModifiedFrom dùng cho polling dự phòng khi webhook không tới"
				action={
					<div className="flex flex-wrap gap-2">
						<button
							type="button"
							className="erp-btn"
							onClick={() => fullSync.mutate(true)}
							disabled={!canManage || fullSync.isPending}
							title="Bỏ qua cursor và tải lại toàn bộ lịch sử (có thể mất vài phút)"
						>
							<RefreshCw size={16} className={fullSync.isPending ? "animate-spin" : ""} />
							Tải lại lịch sử
						</button>
						<button
							type="button"
							className="erp-btn erp-btn-primary"
							onClick={() => fullSync.mutate(false)}
							disabled={!canManage || fullSync.isPending}
						>
							<RefreshCw size={16} className={fullSync.isPending ? "animate-spin" : ""} />
							{fullSync.isPending ? "Đang đồng bộ..." : "Đồng bộ toàn bộ"}
						</button>
					</div>
				}
			>
				<div className="overflow-x-auto">
					<table className="erp-table">
						<thead>
							<tr>
								<th>Phân hệ</th>
								<th>Nhóm</th>
								<th>Chạy lần cuối</th>
								<th>Mốc lastModifiedFrom</th>
								<th>Trạng thái</th>
								<th className="text-right">Thao tác</th>
							</tr>
						</thead>
						{overview.isLoading ? (
							<tbody>
								<tr>
									<td colSpan={6} className="py-12 text-center text-slate-500">
										Đang tải dữ liệu...
									</td>
								</tr>
							</tbody>
						) : !cursors.length ? (
							<tbody>
								<tr>
									<td colSpan={6} className="py-12 text-center text-slate-400">
										Chưa có cursor. Bấm “Đồng bộ toàn bộ” để khởi tạo.
									</td>
								</tr>
							</tbody>
						) : (
							<tbody>
								{cursors.map(cursor => (
									<tr key={cursor.resource}>
										<td>
											<b>{cursor.label}</b>
											<span className="block text-[11px] text-slate-400">{cursor.resource}</span>
										</td>
										<td className="text-slate-500">{cursor.group}</td>
										<td>{formatDateTime(cursor.lastRunAt)}</td>
										<td className="text-slate-500">{formatDateTime(cursor.lastModifiedFrom)}</td>
										<td>
											<span
												className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-semibold ${statusClass(
													cursor.lastStatus,
												)}`}
											>
												{cursor.lastStatus}
											</span>
											{!cursor.supported ? (
												<span className="ml-1 inline-flex items-center rounded-full bg-amber-50 px-2 py-0.5 text-[10px] font-semibold text-amber-600">
													chưa mở
												</span>
											) : !cursor.scheduled ? (
												<span className="ml-1 inline-flex items-center rounded-full bg-sky-50 px-2 py-0.5 text-[10px] font-semibold text-sky-600">
													webhook
												</span>
											) : null}
											{cursor.lastMessage ? (
												<span className="mt-0.5 block max-w-[280px] truncate text-[11px] text-slate-400">
													{cursor.lastMessage}
												</span>
											) : null}
										</td>
										<td className="text-right">
											<button
												type="button"
												className="rounded-lg border border-slate-200 px-2.5 py-1 text-[12px] font-semibold text-slate-600 hover:bg-slate-50 disabled:opacity-40"
												onClick={() => resourceSync.mutate({ resource: cursor.resource })}
												disabled={!canManage || resourceSync.isPending || !cursor.supported}
												title={
													!cursor.supported
														? "KiotViet FnB chưa mở endpoint này cho tenant hiện tại"
														: !cursor.scheduled
															? "Phân hệ nhận dữ liệu qua webhook"
															: undefined
												}
											>
												Đồng bộ
											</button>
										</td>
									</tr>
								))}
							</tbody>
						)}
					</table>
				</div>
			</ReportCard>

			<ReportCard title="Nhật ký đồng bộ" description="30 lượt đồng bộ gần nhất (bao gồm webhook)">
				<div className="overflow-x-auto">
					<table className="erp-table">
						<thead>
							<tr>
								<th>Thời điểm</th>
								<th>Phân hệ</th>
								<th>Trạng thái</th>
								<th className="text-right">Tải về</th>
								<th className="text-right">Xử lý</th>
								<th className="text-right">Lỗi</th>
								<th className="text-right">Thời gian</th>
							</tr>
						</thead>
						{overview.isLoading ? (
							<tbody>
								<tr>
									<td colSpan={7} className="py-12 text-center text-slate-500">
										Đang tải dữ liệu...
									</td>
								</tr>
							</tbody>
						) : !data?.logs.length ? (
							<tbody>
								<tr>
									<td colSpan={7} className="py-12 text-center text-slate-400">
										Chưa có nhật ký đồng bộ.
									</td>
								</tr>
							</tbody>
						) : (
							<tbody>
								{(data?.logs || []).map(log => (
									<tr key={log.id}>
										<td>{formatDateTime(log.startedAt)}</td>
										<td>{log.resource}</td>
										<td>
											<span
												className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-semibold ${statusClass(
													log.status,
												)}`}
											>
												{log.status}
											</span>
										</td>
										<td className="text-right">{qty(log.fetched)}</td>
										<td className="text-right">{qty(log.processed)}</td>
										<td className="text-right">{qty(log.failed)}</td>
										<td className="text-right">{qty(log.durationMs)} ms</td>
									</tr>
								))}
							</tbody>
						)}
					</table>
				</div>
			</ReportCard>
		</div>
	);
}

function InvoiceBackfillPanel({ canManage }: { canManage: boolean }) {
	const queryClient = useQueryClient();
	const defaultRange = useMemo(() => {
		const now = new Date();
		const start = new Date(now.getFullYear(), now.getMonth() - 23, 1);
		return {
			from: `${start.getFullYear()}-${String(start.getMonth() + 1).padStart(2, "0")}`,
			to: `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`,
		};
	}, []);
	const [fromMonth, setFromMonth] = useState(defaultRange.from);
	const [toMonth, setToMonth] = useState(defaultRange.to);

	const status = useQuery({
		queryKey: ["kiotviet-backfill-status", fromMonth, toMonth],
		queryFn: () =>
			apiV1<BackfillStatus>(
				`/api/v1/kiotviet/backfill-status?fromMonth=${encodeURIComponent(fromMonth)}&toMonth=${encodeURIComponent(toMonth)}`,
			),
		refetchInterval: query => (query.state.data?.data?.running ? 15_000 : 60_000),
	});

	const start = useMutation({
		mutationFn: (force: boolean) =>
			apiV1<{ started: boolean; fromMonth: string; toMonth: string }>("/api/v1/kiotviet/backfill", {
				method: "POST",
				body: JSON.stringify({ fromMonth, toMonth, force }),
			}),
		onSuccess: response => {
			toast.success(response.message || "Đã bắt đầu backfill hóa đơn");
			queryClient.invalidateQueries({ queryKey: ["kiotviet-backfill-status"] });
			queryClient.invalidateQueries({ queryKey: ["kiotviet-sync-overview"] });
		},
		onError: (error: any) => toast.error(error?.message || "Không bắt đầu được backfill"),
	});

	const data = status.data?.data;
	const running = Boolean(data?.running) || start.isPending;

	return (
		<ReportCard
			title="Backfill hóa đơn theo tháng"
			description="Tải lịch sử hóa đơn theo từng tháng (fromPurchaseDate/toPurchaseDate). Chạy nền, tự bỏ qua tháng đã xong và có thể chạy tiếp sau khi khởi động lại."
			action={
				<div className="flex flex-wrap items-end gap-2">
					<label className="block">
						<span className="mb-1 block text-[12px] font-semibold text-slate-500">Từ tháng</span>
						<MonthPicker value={fromMonth} onChange={setFromMonth} />
					</label>
					<label className="block">
						<span className="mb-1 block text-[12px] font-semibold text-slate-500">Đến tháng</span>
						<MonthPicker value={toMonth} onChange={setToMonth} />
					</label>
					<button
						type="button"
						className="erp-btn erp-btn-primary"
						onClick={() => start.mutate(false)}
						disabled={!canManage || running}
						title="Chỉ tải những tháng chưa hoàn tất"
					>
						<RefreshCw size={16} className={running ? "animate-spin" : ""} />
						{running ? "Đang backfill..." : "Backfill tháng còn thiếu"}
					</button>
					<button
						type="button"
						className="erp-btn"
						onClick={() => start.mutate(true)}
						disabled={!canManage || running}
						title="Tải lại cả những tháng đã hoàn tất"
					>
						Chạy lại tất cả
					</button>
				</div>
			}
		>
			<div className="mb-3 flex flex-wrap gap-x-6 gap-y-1 text-[12.5px] text-slate-500">
				<span>
					Tổng số tháng: <b className="text-slate-700">{qty(data?.summary.months)}</b>
				</span>
				<span>
					Đã xong: <b className="text-emerald-600">{qty(data?.summary.done)}</b>
				</span>
				<span>
					Còn lại: <b className="text-amber-600">{qty(data?.summary.pending)}</b>
				</span>
				<span>
					Hóa đơn trong DB: <b className="text-slate-700">{qty(data?.summary.dbCount)}</b>
				</span>
				{running ? <span className="font-semibold text-blue-600">Đang chạy nền…</span> : null}
			</div>
			<div className="max-h-[440px] overflow-auto">
				<table className="erp-table">
					<thead>
						<tr>
							<th>Tháng</th>
							<th className="text-right">Hóa đơn trong DB</th>
							<th>Trạng thái</th>
							<th className="text-right">Đã tải</th>
							<th className="text-right">Lỗi</th>
							<th>Ghi chú</th>
						</tr>
					</thead>
					{status.isLoading ? (
						<tbody>
							<tr>
								<td colSpan={6} className="py-10 text-center text-slate-500">
									Đang tải dữ liệu...
								</td>
							</tr>
						</tbody>
					) : !data?.months.length ? (
						<tbody>
							<tr>
								<td colSpan={6} className="py-10 text-center text-slate-400">
									Không có tháng nào trong khoảng đã chọn.
								</td>
							</tr>
						</tbody>
					) : (
						<tbody>
							{data.months.map(item => (
								<tr key={item.month}>
									<td className="font-semibold">{item.month}</td>
									<td className="text-right">{qty(item.dbCount)}</td>
									<td>
										<span
											className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-semibold ${statusClass(
												item.status,
											)}`}
										>
											{item.status}
										</span>
									</td>
									<td className="text-right">{qty(item.fetched)}</td>
									<td className="text-right">{qty(item.failed)}</td>
									<td className="max-w-[320px] truncate text-[11px] text-slate-400" title={item.message || ""}>
										{item.message || "—"}
									</td>
								</tr>
							))}
						</tbody>
					)}
				</table>
			</div>
		</ReportCard>
	);
}

function WebhookQrPanel({
	canManage,
	qrSupported,
}: {
	canManage: boolean;
	qrSupported: boolean;
}) {
	const queryClient = useQueryClient();
	const [url, setUrl] = useState("");
	const [secret, setSecret] = useState("");
	const [events, setEvents] = useState<string[]>(["invoice.update", "customer.update"]);
	const [qrTarget, setQrTarget] = useState<"invoice" | "order">("invoice");
	const [qrId, setQrId] = useState("");
	const [qrAmount, setQrAmount] = useState("");
	const [qrResult, setQrResult] = useState<Record<string, any> | null>(null);
	const [lookupId, setLookupId] = useState("");
	const [lookupResult, setLookupResult] = useState<Record<string, any> | null>(null);

	useEscapeKey(Boolean(qrResult), () => setQrResult(null));

	const webhooks = useQuery({
		queryKey: ["kiotviet-webhooks"],
		queryFn: () => apiV1<unknown>("/api/v1/kiotviet/webhooks"),
		retry: false,
	});

	const registerHook = useMutation({
		mutationFn: () =>
			apiV1("/api/v1/kiotviet/webhooks", {
				method: "POST",
				body: JSON.stringify({ url, secret: secret || undefined, events }),
			}),
		onSuccess: () => {
			toast.success("Đã đăng ký webhook");
			setUrl("");
			setSecret("");
			queryClient.invalidateQueries({ queryKey: ["kiotviet-webhooks"] });
		},
		onError: (error: any) => toast.error(error?.message || "Đăng ký webhook thất bại"),
	});

	const removeHook = useMutation({
		mutationFn: (id: string) => apiV1(`/api/v1/kiotviet/webhooks/${id}`, { method: "DELETE" }),
		onSuccess: () => {
			toast.success("Đã hủy webhook");
			queryClient.invalidateQueries({ queryKey: ["kiotviet-webhooks"] });
		},
		onError: (error: any) => toast.error(error?.message || "Hủy webhook thất bại"),
	});

	const generateQr = useMutation({
		mutationFn: () => {
			const payload: Record<string, unknown> = {};
			const id = Number(qrId);
			if (Number.isFinite(id) && id > 0) {
				if (qrTarget === "invoice") payload.invoiceId = id;
				else payload.orderId = id;
			}
			const amount = Number(qrAmount);
			if (Number.isFinite(amount) && amount > 0) payload.amount = amount;
			return apiV1<Record<string, any>>("/api/v1/kiotviet/qr/generate", {
				method: "POST",
				body: JSON.stringify(payload),
			});
		},
		onSuccess: response => {
			setQrResult(response.data as Record<string, any>);
			toast.success("Đã sinh mã QR động");
		},
		onError: (error: any) => toast.error(error?.message || "Sinh QR thất bại"),
	});

	const lookupQr = useMutation({
		mutationFn: () =>
			apiV1<Record<string, any>>(`/api/v1/kiotviet/qr/transactions/${encodeURIComponent(lookupId)}`),
		onSuccess: response => setLookupResult(response.data as Record<string, any>),
		onError: (error: any) => toast.error(error?.message || "Tra cứu giao dịch QR thất bại"),
	});

	const webhookList = asArray(webhooks.data?.data);
	const qrContent =
		typeof qrResult?.qrContent === "string"
			? qrResult.qrContent
			: typeof qrResult?.qrCode === "string"
				? qrResult.qrCode
				: typeof qrResult === "string"
					? qrResult
					: null;

	return (
		<div className="space-y-4">
			<ReportCard
				title="Webhook KiotViet"
				description="KiotViet gọi vào /api/webhooks/kiotviet — kiểm chữ ký X-Hub-Signature và phản hồi dưới 5 giây"
			>
				<div className="space-y-3 p-4">
					<div className="grid gap-3 md:grid-cols-3">
						<label className="block md:col-span-2">
							<span className="mb-1 block text-[12px] font-semibold text-slate-500">URL webhook</span>
							<input
								value={url}
								onChange={event => setUrl(event.target.value)}
								placeholder="https://erp.challenge.io.vn/api/webhooks/kiotviet"
							/>
						</label>
						<label className="block">
							<span className="mb-1 block text-[12px] font-semibold text-slate-500">
								Webhook secret
							</span>
							<input
								value={secret}
								onChange={event => setSecret(event.target.value)}
								placeholder="Để trống nếu dùng KIOTVIET_WEBHOOK_SECRET"
							/>
						</label>
					</div>

					<div>
						<span className="mb-1 block text-[12px] font-semibold text-slate-500">
							Sự kiện đăng ký ({events.length}/16)
						</span>
						<div className="flex flex-wrap gap-1.5">
							{WEBHOOK_EVENTS.map(event => {
								const active = events.includes(event);
								return (
									<button
										key={event}
										type="button"
										onClick={() =>
											setEvents(previous =>
												active ? previous.filter(item => item !== event) : [...previous, event],
											)
										}
										className={`rounded-lg border px-2.5 py-1 text-[12px] font-semibold transition ${
											active
												? "border-[#3b82f6] bg-[#eff6ff] text-[#3b82f6]"
												: "border-slate-200 bg-white text-slate-500 hover:bg-slate-50"
										}`}
									>
										{event}
									</button>
								);
							})}
						</div>
					</div>

					<div className="flex justify-end">
						<button
							type="button"
							className="erp-btn erp-btn-primary"
							onClick={() => registerHook.mutate()}
							disabled={!canManage || !url || registerHook.isPending}
						>
							<Link2 size={16} /> Đăng ký webhook
						</button>
					</div>
				</div>

				<div className="overflow-x-auto">
					<table className="erp-table">
						<thead>
							<tr>
								<th>ID</th>
								<th>URL</th>
								<th>Sự kiện</th>
								<th className="text-right">Thao tác</th>
							</tr>
						</thead>
						{webhooks.isLoading ? (
							<tbody>
								<tr>
									<td colSpan={4} className="py-10 text-center text-slate-500">
										Đang tải dữ liệu...
									</td>
								</tr>
							</tbody>
						) : !webhookList.length ? (
							<tbody>
								<tr>
									<td colSpan={4} className="py-10 text-center text-slate-400">
										Chưa có webhook nào được đăng ký qua API. Có thể cấu hình trực tiếp trên
										portal KiotViet.
									</td>
								</tr>
							</tbody>
						) : (
							<tbody>
								{webhookList.map((hook, index) => (
									<tr key={String(hook.id ?? hook.webhookId ?? index)}>
										<td className="font-semibold text-[#3b82f6]">
											{String(hook.id ?? hook.webhookId ?? "—")}
										</td>
										<td className="max-w-[320px] truncate">{hook.url || hook.Url || "—"}</td>
										<td className="text-slate-500">
											{Array.isArray(hook.events)
												? hook.events.join(", ")
												: hook.event || hook.Event || "—"}
										</td>
										<td className="text-right">
											<button
												type="button"
												className="rounded-lg border border-slate-200 px-2.5 py-1 text-[12px] font-semibold text-slate-600 hover:bg-red-50 hover:text-red-600 disabled:opacity-40"
												onClick={() =>
													removeHook.mutate(String(hook.id ?? hook.webhookId))
												}
												disabled={!canManage || removeHook.isPending}
											>
												Hủy
											</button>
										</td>
									</tr>
								))}
							</tbody>
						)}
					</table>
				</div>
			</ReportCard>

			<div className="grid gap-4 xl:grid-cols-2">
				<ReportCard title="Sinh mã QR động" description="VietQR cho hóa đơn hoặc đơn hàng (2.29)">
					<div className="space-y-3 p-4">
						{!qrSupported ? (
							<div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-[12px] text-amber-700">
								KiotViet FnB chưa mở API sinh QR cho tenant hiện tại. Giao dịch QR vẫn được
								nhận tự động qua webhook <code>payment.qr.update</code>.
							</div>
						) : null}
						<div className="grid gap-3 sm:grid-cols-3">
							<label className="block">
								<span className="mb-1 block text-[12px] font-semibold text-slate-500">Đối tượng</span>
								<Combobox
									value={qrTarget}
									onChange={event => setQrTarget(event.target.value as "invoice" | "order")}
									disabled={!qrSupported}
								>
									<option value="invoice">Hóa đơn</option>
									<option value="order">Đơn hàng</option>
								</Combobox>
							</label>
							<label className="block">
								<span className="mb-1 block text-[12px] font-semibold text-slate-500">ID</span>
								<input
									value={qrId}
									onChange={event => setQrId(event.target.value)}
									disabled={!qrSupported}
								/>
							</label>
							<label className="block">
								<span className="mb-1 block text-[12px] font-semibold text-slate-500">Số tiền</span>
								<input
									type="number"
									value={qrAmount}
									onChange={event => setQrAmount(event.target.value)}
									disabled={!qrSupported}
								/>
							</label>
						</div>
						<div className="flex justify-end">
							<button
								type="button"
								className="erp-btn erp-btn-primary"
								onClick={() => generateQr.mutate()}
								disabled={!canManage || !qrSupported || generateQr.isPending}
								title={!qrSupported ? "KiotViet FnB chưa mở API sinh QR cho tenant hiện tại" : undefined}
							>
								<QrCode size={16} /> Sinh mã QR
							</button>
						</div>

						{qrResult ? (
							<div className="rounded-xl bg-[#f4f7fe] p-3">
								{qrContent ? (
									<>
										<p className="mb-1 text-[12px] font-semibold text-slate-500">Nội dung QR</p>
										<code className="block break-all rounded-lg bg-white p-3 text-[12px] text-slate-700">
											{qrContent}
										</code>
									</>
								) : null}
								<pre className="mt-2 max-h-56 overflow-auto rounded-lg bg-white p-3 text-[11.5px] text-slate-600">
									{JSON.stringify(qrResult, null, 2)}
								</pre>
							</div>
						) : null}
					</div>
				</ReportCard>

				<ReportCard title="Tra cứu giao dịch QR" description="Kiểm tra trạng thái thanh toán VietQR">
					<div className="space-y-3 p-4">
						{!qrSupported ? (
							<div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-[12px] text-amber-700">
								API tra cứu QR chưa mở; xem dữ liệu đã nhận trong phân hệ Giao dịch QR.
							</div>
						) : null}
						<label className="block">
							<span className="mb-1 block text-[12px] font-semibold text-slate-500">
								Mã giao dịch QR
							</span>
							<input
								value={lookupId}
								onChange={event => setLookupId(event.target.value)}
								placeholder="Nhập transactionId"
								disabled={!qrSupported}
							/>
						</label>
						<div className="flex justify-end">
							<button
								type="button"
								className="erp-btn"
								onClick={() => lookupQr.mutate()}
								disabled={!qrSupported || !lookupId || lookupQr.isPending}
								title={!qrSupported ? "KiotViet FnB chưa mở API tra cứu QR cho tenant hiện tại" : undefined}
							>
								<Activity size={16} /> Tra cứu
							</button>
						</div>
						{lookupResult ? (
							<pre className="max-h-72 overflow-auto rounded-lg bg-[#f4f7fe] p-3 text-[11.5px] text-slate-600">
								{JSON.stringify(lookupResult, null, 2)}
							</pre>
						) : null}
					</div>
				</ReportCard>
			</div>
		</div>
	);
}
