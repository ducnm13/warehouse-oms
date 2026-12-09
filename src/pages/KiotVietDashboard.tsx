import Combobox from "../components/Combobox";
import { DateInput } from "../components/DateRangeCalendar";
import React, { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
	Bar,
	BarChart,
	CartesianGrid,
	Cell,
	Legend,
	Pie,
	PieChart,
	ResponsiveContainer,
	Tooltip,
	XAxis,
	YAxis,
} from "recharts";
import {
	Calculator,
	Clock,
	Inbox,
	ReceiptText,
	RefreshCw,
	ShoppingBag,
	TrendingUp,
	Wallet,
	X,
} from "lucide-react";
import { apiV1 } from "../lib/apiV1";
import { formatNumber } from "../lib/utils";
import toast from "../components/ui/toast";
import { useCanViewMoney } from "../hooks/useCanViewMoney";
import { useEscapeKey } from "../hooks/useEscapeKey";
import {
	ExportButton,
	FilterBar,
	money,
	qty,
	ReportCard,
	ReportShell,
	StatCard,
	StatGrid,
	TableState,
	useReportExport,
} from "../components/reports/ReportKit";

type Branch = {
	id: number;
	name: string;
	address?: string | null;
	phone?: string | null;
	isActive: boolean;
};

type InvoiceItem = {
	id: number;
	productId: number | null;
	productCode: string | null;
	productName: string;
	quantity: number;
	price: number;
	discount: number;
	total: number;
	unitName: string | null;
	isCombo: boolean;
	parentItemId: number | null;
	note: string | null;
	comboItems?: Array<{
		productId: number | null;
		productCode: string | null;
		productName: string;
		quantity: number;
		price: number;
		total: number;
		unitName: string | null;
	}>;
};

type Invoice = {
	id: number;
	code: string;
	branchId: number | null;
	branchName: string | null;
	purchaseDate: string;
	status: number;
	statusValue: string | null;
	customerName: string | null;
	customerPhone: string | null;
	total: number;
	paidAmount: number;
	debtAmount: number;
	itemCount: number;
	items: InvoiceItem[];
	payments: Array<{
		id: number;
		paymentMethod: string | null;
		methodName: string | null;
		amount: number;
	}>;
};

type DashboardData = {
	range: { fromDate: string; toDate: string };
	branchId: number | null;
	kpis: {
		revenue: number;
		invoiceCount: number;
		itemCount: number;
		averageInvoice: number;
		paidAmount: number;
		debtAmount: number;
		cancelledCount: number;
	};
	revenueByBranch: Array<{
		branchId: number | null;
		branchName: string;
		revenue: number;
		invoiceCount: number;
	}>;
	paymentMix: Array<{
		paymentMethod: string;
		methodName: string;
		amount: number;
		count: number;
	}>;
	topItems: Array<{
		productId: number | null;
		productCode: string | null;
		productName: string;
		unitName: string | null;
		quantity: number;
		revenue: number;
	}>;
	latestInvoices: Invoice[];
	branches: Branch[];
	syncState: {
		lastSyncTime: string | null;
		lastRunAt: string | null;
		lastStatus: string;
		lastMessage: string | null;
		invoiceCount: number;
	};
};

type SyncResult = {
	results: Array<{
		resource: string;
		label: string;
		fetched: number;
		processed: number;
		failed: number;
		skipped?: boolean;
		error?: string;
	}>;
	totals: { fetched: number; processed: number; failed: number };
};

type StatusInfo = {
	configured: boolean;
	lastSyncTime: string | null;
	lastRunAt: string | null;
	lastStatus: string;
	lastMessage: string | null;
	invoiceCount: number;
};

type Preset = "today" | "yesterday" | "7d" | "month" | "custom";

const STATUS_META: Record<number, { label: string; className: string }> = {
	1: { label: "Hoàn thành", className: "border-emerald-200 bg-emerald-50 text-emerald-700" },
	2: { label: "Đã hủy", className: "border-red-200 bg-red-50 text-red-600" },
	3: { label: "Đang xử lý", className: "border-amber-200 bg-amber-50 text-amber-700" },
	5: { label: "Không giao được", className: "border-slate-200 bg-slate-100 text-slate-600" },
};

const PIE_COLORS = ["#3b82f6", "#05cd99", "#ffb547", "#ee5d50", "#6ad2ff", "#8f9bba", "#c084fc"];

const pad = (value: number) => String(value).padStart(2, "0");
const dateOnly = (date: Date) =>
	`${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;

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

const shortMoney = (value: number) => {
	const number = Number(value || 0);
	if (Math.abs(number) >= 1_000_000_000) return `${(number / 1_000_000_000).toFixed(1)} tỷ`;
	if (Math.abs(number) >= 1_000_000) return `${(number / 1_000_000).toFixed(0)} tr`;
	return formatNumber(number);
};

function StatusBadge({ status }: { status: number }) {
	const meta = STATUS_META[status] || {
		label: `Trạng thái ${status}`,
		className: "border-slate-200 bg-slate-100 text-slate-600",
	};
	return (
		<span
			className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-semibold ${meta.className}`}
		>
			{meta.label}
		</span>
	);
}

function presetRange(preset: Exclude<Preset, "custom">) {
	const today = new Date();
	if (preset === "today") {
		const value = dateOnly(today);
		return { fromDate: value, toDate: value };
	}
	if (preset === "yesterday") {
		const yesterday = new Date(today);
		yesterday.setDate(yesterday.getDate() - 1);
		const value = dateOnly(yesterday);
		return { fromDate: value, toDate: value };
	}
	if (preset === "7d") {
		const start = new Date(today);
		start.setDate(start.getDate() - 6);
		return { fromDate: dateOnly(start), toDate: dateOnly(today) };
	}
	const start = new Date(today.getFullYear(), today.getMonth(), 1);
	return { fromDate: dateOnly(start), toDate: dateOnly(today) };
}

const PRESETS: Array<{ key: Preset; label: string }> = [
	{ key: "today", label: "Hôm nay" },
	{ key: "yesterday", label: "Hôm qua" },
	{ key: "7d", label: "7 ngày" },
	{ key: "month", label: "Tháng này" },
	{ key: "custom", label: "Tùy chọn" },
];

export default function KiotVietDashboard() {
	const canViewMoney = useCanViewMoney();
	const initial = presetRange("today");
	const [preset, setPreset] = useState<Preset>("today");
	const [fromDate, setFromDate] = useState(initial.fromDate);
	const [toDate, setToDate] = useState(initial.toDate);
	const [branchId, setBranchId] = useState("");
	const [selected, setSelected] = useState<Invoice | null>(null);
	const [syncing, setSyncing] = useState(false);
	const exportExcel = useReportExport();

	useEscapeKey(Boolean(selected), () => setSelected(null));

	const queryString = useMemo(() => {
		const params = new URLSearchParams({ fromDate, toDate });
		if (branchId) params.set("branchId", branchId);
		return params.toString();
	}, [fromDate, toDate, branchId]);

	const dashboard = useQuery({
		queryKey: ["kiotviet-dashboard", queryString],
		queryFn: () => apiV1<DashboardData>(`/api/v1/kiotviet/dashboard?${queryString}`),
		refetchInterval: 30_000,
		placeholderData: previous => previous,
	});

	const status = useQuery({
		queryKey: ["kiotviet-status"],
		queryFn: () => apiV1<StatusInfo>("/api/v1/kiotviet/status"),
		refetchInterval: 60_000,
	});

	const data = dashboard.data?.data;
	const showMoney = (value: number) => (canViewMoney ? money(value) : "•••");

	const applyPreset = (next: Preset) => {
		setPreset(next);
		if (next === "custom") return;
		const range = presetRange(next);
		setFromDate(range.fromDate);
		setToDate(range.toDate);
	};

	const onCustomDate = (setter: (value: string) => void) => (value: string) => {
		setter(value);
		setPreset("custom");
	};

	const handleSync = async () => {
		setSyncing(true);
		try {
			const response = await apiV1<SyncResult>("/api/v1/kiotviet/sync-now", {
				method: "POST",
				body: JSON.stringify({
					fromDate,
					toDate,
					branchIds: branchId ? [Number(branchId)] : [],
				}),
			});
			const result = response.data;
			const totals = result?.totals;
			toast.success(
				`Đã đồng bộ ${formatNumber(totals?.processed || 0)} bản ghi${
					totals?.failed ? `, ${formatNumber(totals.failed)} lỗi` : ""
				}`,
			);
			await Promise.all([dashboard.refetch(), status.refetch()]);
		} catch (error: any) {
			toast.error(error?.message || "Đồng bộ KiotViet thất bại");
		} finally {
			setSyncing(false);
		}
	};

	const onExport = () => {
		const rows = data?.latestInvoices || [];
		exportExcel<Invoice>(
			`doanh-thu-kiotviet_${fromDate}_${toDate}.xlsx`,
			"KiotViet",
			[
				{ header: "Mã hóa đơn", value: row => row.code, width: 18 },
				{ header: "Chi nhánh", value: row => row.branchName || "", width: 24 },
				{ header: "Thời gian", value: row => formatDateTime(row.purchaseDate), width: 20 },
				{ header: "Khách hàng", value: row => row.customerName || "", width: 24 },
				{ header: "Trạng thái", value: row => STATUS_META[row.status]?.label || row.statusValue || "", width: 16 },
				{ header: "Số món", value: row => row.itemCount, width: 10 },
				{ header: "Tổng tiền", value: row => row.total, width: 16 },
				{ header: "Đã thu", value: row => row.paidAmount, width: 16 },
				{ header: "Còn nợ", value: row => row.debtAmount, width: 16 },
			],
			rows,
		);
	};

	const branchRevenue = (data?.revenueByBranch || []).map(row => ({
		...row,
		label: row.branchName.length > 22 ? `${row.branchName.slice(0, 22)}…` : row.branchName,
	}));

	const lastSync = status.data?.data;
	const syncTone = lastSync
		? lastSync.lastStatus === "ERROR"
			? "text-red-600"
			: lastSync.lastStatus === "PARTIAL"
				? "text-amber-600"
				: "text-emerald-600"
		: "text-slate-500";

	return (
		<ReportShell
			title="Doanh thu KiotViet FnB"
			description="Hóa đơn, doanh thu và món bán chạy đồng bộ trực tiếp từ KiotViet FnB"
			actions={
				<>
					<ExportButton onClick={onExport} />
					<button
						className="erp-btn erp-btn-primary"
						onClick={handleSync}
						disabled={syncing}
					>
						<RefreshCw size={16} className={syncing ? "animate-spin" : ""} />
						{syncing ? "Đang đồng bộ..." : "Đồng bộ ngay"}
					</button>
				</>
			}
		>
			<FilterBar>
				<div>
					<span className="mb-1 block text-[12px] font-semibold text-slate-500">Chi nhánh</span>
					<Combobox value={branchId} onChange={event => setBranchId(event.target.value)}>
						<option value="">Tất cả chi nhánh</option>
						{(data?.branches || []).map(branch => (
							<option key={branch.id} value={String(branch.id)}>
								{branch.name}
							</option>
						))}
					</Combobox>
				</div>
				<div>
					<span className="mb-1 block text-[12px] font-semibold text-slate-500">Từ ngày</span>
					<DateInput value={fromDate} onChange={onCustomDate(setFromDate)} />
				</div>
				<div>
					<span className="mb-1 block text-[12px] font-semibold text-slate-500">Đến ngày</span>
					<DateInput value={toDate} onChange={onCustomDate(setToDate)} />
				</div>
				<div>
					<span className="mb-1 block text-[12px] font-semibold text-slate-500">Trạng thái đồng bộ</span>
					<p className={`text-[13px] font-semibold ${syncTone}`}>
						{lastSync?.lastStatus === "ERROR"
							? lastSync.lastMessage || "Lỗi đồng bộ"
							: lastSync?.lastMessage || "Chưa đồng bộ"}
					</p>
					<p className="mt-0.5 text-[11px] text-slate-400">
						Lần cuối: {formatDateTime(lastSync?.lastSyncTime || lastSync?.lastRunAt)}
					</p>
				</div>
				<div className="md:col-span-2 xl:col-span-4">
					<div className="flex flex-wrap items-center gap-2">
						{PRESETS.map(item => (
							<button
								key={item.key}
								type="button"
								onClick={() => applyPreset(item.key)}
								className={`rounded-lg border px-3 py-1.5 text-[12.5px] font-semibold transition ${
									preset === item.key
										? "border-[#3b82f6] bg-[#eff6ff] text-[#3b82f6]"
										: "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
								}`}
							>
								{item.label}
							</button>
						))}
						<span className="ml-auto inline-flex items-center gap-1 text-[11.5px] text-slate-400">
							<Clock size={13} /> Tự động cập nhật mỗi 30 giây
						</span>
					</div>
				</div>
			</FilterBar>

			{!status.data?.data.configured && !status.isLoading ? (
				<div className="erp-card flex items-start gap-3 border border-amber-200 bg-amber-50 p-4 text-[13px] text-amber-800">
					<Inbox size={18} className="mt-0.5 shrink-0" />
					<div>
						<p className="font-semibold">Chưa cấu hình kết nối KiotViet</p>
						<p className="mt-0.5">
							Bổ sung <b>KIOTVIET_CLIENT_ID</b>, <b>KIOTVIET_CLIENT_SECRET</b> và{" "}
							<b>KIOTVIET_RETAILER</b> trong tệp .env rồi khởi động lại máy chủ.
						</p>
					</div>
				</div>
			) : null}

			<StatGrid>
				<StatCard
					label="Doanh thu"
					value={showMoney(data?.kpis.revenue || 0)}
					icon={TrendingUp}
					tone="positive"
					hint={`Đã thu ${showMoney(data?.kpis.paidAmount || 0)}`}
				/>
				<StatCard
					label="Số hóa đơn"
					value={qty(data?.kpis.invoiceCount || 0)}
					icon={ReceiptText}
					hint={
						data?.kpis.cancelledCount
							? `${qty(data.kpis.cancelledCount)} hóa đơn đã hủy`
							: "Chỉ tính hóa đơn hoàn thành"
					}
				/>
				<StatCard
					label="Món đã bán"
					value={qty(data?.kpis.itemCount || 0)}
					icon={ShoppingBag}
					hint="Tổng số lượng món trên hóa đơn"
				/>
				<StatCard
					label="Giá trị hóa đơn TB"
					value={showMoney(data?.kpis.averageInvoice || 0)}
					icon={Calculator}
					hint={`Công nợ ${showMoney(data?.kpis.debtAmount || 0)}`}
				/>
			</StatGrid>

			<div className="grid gap-4 xl:grid-cols-2">
				<ReportCard
					title="Doanh thu theo chi nhánh"
					description={`${data?.range.fromDate || fromDate} → ${data?.range.toDate || toDate}`}
				>
					<div className="p-4">
						<div className="h-72">
							{branchRevenue.length ? (
								<ResponsiveContainer width="100%" height="100%">
									<BarChart
										data={branchRevenue}
										layout="vertical"
										margin={{ top: 4, right: 16, bottom: 4, left: 8 }}
										barCategoryGap="24%"
									>
										<CartesianGrid stroke="#e9edf7" strokeDasharray="4 4" horizontal={false} />
										<XAxis
											type="number"
											tickLine={false}
											axisLine={{ stroke: "#e9edf7" }}
											tick={{ fontSize: 11, fill: "#a3aed0" }}
											tickFormatter={value => shortMoney(Number(value))}
										/>
										<YAxis
											type="category"
											dataKey="label"
											width={150}
											tickLine={false}
											axisLine={false}
											tick={{ fontSize: 11.5, fill: "#2b3674" }}
										/>
										<Tooltip
											cursor={{ fill: "rgba(70,95,255,0.08)" }}
											contentStyle={{ borderRadius: 12, border: "1px solid #e9edf7", fontSize: 12 }}
											formatter={(value: any) => [
												canViewMoney ? `${formatNumber(Number(value))} ₫` : "•••",
												"Doanh thu",
											]}
										/>
										<Bar dataKey="revenue" name="Doanh thu" fill="#3b82f6" radius={[0, 6, 6, 0]} maxBarSize={26} />
									</BarChart>
								</ResponsiveContainer>
							) : (
								<EmptyChart loading={dashboard.isLoading} />
							)}
						</div>
					</div>
				</ReportCard>

				<ReportCard title="Cơ cấu thanh toán" description="Phân bổ theo phương thức thanh toán">
					<div className="p-4">
						<div className="h-72">
							{(data?.paymentMix.length || 0) > 0 && canViewMoney ? (
								<ResponsiveContainer width="100%" height="100%">
									<PieChart>
										<Pie
											data={data?.paymentMix || []}
											dataKey="amount"
											nameKey="methodName"
											cx="50%"
											cy="46%"
											innerRadius={52}
											outerRadius={92}
											paddingAngle={2}
										>
											{(data?.paymentMix || []).map((entry, index) => (
												<Cell key={`${entry.paymentMethod}-${index}`} fill={PIE_COLORS[index % PIE_COLORS.length]} />
											))}
										</Pie>
										<Tooltip
											contentStyle={{ borderRadius: 12, border: "1px solid #e9edf7", fontSize: 12 }}
											formatter={(value: any) => [`${formatNumber(Number(value))} ₫`, "Số tiền"]}
										/>
										<Legend
											iconType="circle"
											iconSize={8}
											wrapperStyle={{ fontSize: 12, color: "#2b3674" }}
										/>
									</PieChart>
								</ResponsiveContainer>
							) : (
								<EmptyChart loading={dashboard.isLoading} />
							)}
						</div>
					</div>
				</ReportCard>
			</div>

			<ReportCard title="Top 10 món bán chạy" description="Xếp theo doanh thu trong kỳ">
				<div className="overflow-x-auto">
					<table className="erp-table">
						<thead>
							<tr>
								<th>#</th>
								<th>Món</th>
								<th>Mã</th>
								<th className="text-right">Số lượng</th>
								<th className="text-right">Doanh thu</th>
							</tr>
						</thead>
						<TableState
							colSpan={5}
							loading={dashboard.isLoading}
							error={dashboard.isError ? (dashboard.error as Error).message : null}
							empty={!data?.topItems.length}
						>
							{(data?.topItems || []).map((row, index) => (
								<tr key={`${row.productId}-${row.productCode}-${index}`}>
									<td className="text-slate-500">{index + 1}</td>
									<td>
										<b>{row.productName}</b>
										{row.unitName ? <span className="text-slate-400"> · {row.unitName}</span> : null}
									</td>
									<td className="text-slate-500">{row.productCode || "—"}</td>
									<td className="text-right">{qty(row.quantity)}</td>
									<td className="text-right font-semibold">{showMoney(row.revenue)}</td>
								</tr>
							))}
						</TableState>
					</table>
				</div>
			</ReportCard>

			<ReportCard
				title="Hóa đơn mới nhất"
				description="20 hóa đơn gần nhất trong khoảng thời gian đã chọn"
			>
				<div className="overflow-x-auto">
					<table className="erp-table">
						<thead>
							<tr>
								<th>Mã hóa đơn</th>
								<th>Thời gian</th>
								<th>Chi nhánh</th>
								<th>Khách hàng</th>
								<th className="text-right">Số món</th>
								<th>Trạng thái</th>
								<th className="text-right">Tổng tiền</th>
								<th className="text-right">Đã thu</th>
							</tr>
						</thead>
						<TableState
							colSpan={8}
							loading={dashboard.isLoading}
							error={dashboard.isError ? (dashboard.error as Error).message : null}
							empty={!data?.latestInvoices.length}
						>
							{(data?.latestInvoices || []).map(invoice => (
								<tr
									key={invoice.id}
									className="cursor-pointer transition hover:bg-slate-50"
									onClick={() => setSelected(invoice)}
									title="Xem chi tiết hóa đơn"
								>
									<td className="font-semibold text-[#3b82f6]">{invoice.code}</td>
									<td>{formatDateTime(invoice.purchaseDate)}</td>
									<td>{invoice.branchName || "—"}</td>
									<td>
										{invoice.customerName || "Khách lẻ"}
										{invoice.customerPhone ? (
											<span className="block text-[11px] text-slate-400">{invoice.customerPhone}</span>
										) : null}
									</td>
									<td className="text-right">{qty(invoice.itemCount)}</td>
									<td>
										<StatusBadge status={invoice.status} />
									</td>
									<td className="text-right font-semibold">{showMoney(invoice.total)}</td>
									<td className="text-right">{showMoney(invoice.paidAmount)}</td>
								</tr>
							))}
						</TableState>
					</table>
				</div>
			</ReportCard>

			{selected ? (
				<div
					className="fixed inset-0 z-[500] flex items-center justify-center bg-slate-900/55 p-4"
					onClick={() => setSelected(null)}
				>
					<div
						className="max-h-[90vh] w-full max-w-4xl overflow-y-auto rounded-2xl bg-white shadow-2xl"
						onClick={event => event.stopPropagation()}
					>
						<div className="flex items-start justify-between gap-4 border-b border-slate-100 px-5 py-4">
							<div>
								<h2 className="text-[16px] font-bold text-slate-800">Hóa đơn {selected.code}</h2>
								<p className="mt-0.5 text-[12.5px] text-slate-500">
									{formatDateTime(selected.purchaseDate)} · {selected.branchName || "Không rõ chi nhánh"} ·{" "}
									{selected.customerName || "Khách lẻ"}
								</p>
							</div>
							<div className="flex items-center gap-2">
								<StatusBadge status={selected.status} />
								<button
									type="button"
									className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
									onClick={() => setSelected(null)}
									aria-label="Đóng"
								>
									<X size={18} />
								</button>
							</div>
						</div>

						<div className="grid gap-3 px-5 py-4 sm:grid-cols-3">
							<SummaryBox label="Tổng tiền" value={showMoney(selected.total)} />
							<SummaryBox label="Đã thu" value={showMoney(selected.paidAmount)} />
							<SummaryBox label="Còn nợ" value={showMoney(selected.debtAmount)} tone={selected.debtAmount > 0 ? "text-red-600" : undefined} />
						</div>

						<div className="px-5 pb-4">
							<h3 className="mb-2 text-[13px] font-bold text-slate-700">Món trong hóa đơn</h3>
							<div className="overflow-x-auto rounded-xl border border-slate-100">
								<table className="erp-table">
									<thead>
										<tr>
											<th>Món</th>
											<th className="text-right">SL</th>
											<th className="text-right">Đơn giá</th>
											<th className="text-right">Giảm giá</th>
											<th className="text-right">Thành tiền</th>
										</tr>
									</thead>
									<tbody>
										{selected.items.length ? (
											selected.items.map(item => (
												<React.Fragment key={item.id}>
													<tr>
														<td>
															<b>{item.productName}</b>
															{item.isCombo ? (
																<span className="ml-1 rounded bg-[#eff6ff] px-1.5 py-0.5 text-[10.5px] font-semibold text-[#3b82f6]">
																	Combo
																</span>
															) : null}
															{item.unitName ? (
																<span className="text-slate-400"> · {item.unitName}</span>
															) : null}
														</td>
														<td className="text-right">{qty(item.quantity)}</td>
														<td className="text-right">{showMoney(item.price)}</td>
														<td className="text-right">{item.discount ? showMoney(item.discount) : "—"}</td>
														<td className="text-right font-semibold">{showMoney(item.total)}</td>
													</tr>
													{(item.comboItems || []).map((child, index) => (
														<tr key={`${item.id}-combo-${index}`} className="bg-slate-50/60 text-[12px] text-slate-500">
															<td className="pl-8">↳ {child.productName}</td>
															<td className="text-right">{qty(child.quantity)}</td>
															<td colSpan={3} />
														</tr>
													))}
												</React.Fragment>
											))
										) : (
											<tr>
												<td colSpan={5} className="py-8 text-center text-slate-400">
													Không có dòng hàng
												</td>
											</tr>
										)}
									</tbody>
								</table>
							</div>

							<h3 className="mb-2 mt-4 text-[13px] font-bold text-slate-700">Thanh toán</h3>
							<div className="flex flex-wrap gap-2">
								{selected.payments.length ? (
									selected.payments.map(payment => (
										<span
											key={payment.id}
											className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-[12.5px] text-slate-600"
										>
											<Wallet size={14} className="text-[#3b82f6]" />
											{payment.methodName || payment.paymentMethod || "Khác"}
											<b className="text-slate-800">{showMoney(payment.amount)}</b>
										</span>
									))
								) : (
									<span className="text-[12.5px] text-slate-400">Chưa có thông tin thanh toán</span>
								)}
							</div>
						</div>
					</div>
				</div>
			) : null}
		</ReportShell>
	);
}

function EmptyChart({ loading }: { loading?: boolean }) {
	return (
		<div className="flex h-full items-center justify-center rounded-lg bg-[#f4f7fe] text-sm text-[#a3aed0]">
			{loading ? "Đang tải dữ liệu..." : "Chưa có dữ liệu trong khoảng thời gian đã chọn"}
		</div>
	);
}

function SummaryBox({
	label,
	value,
	tone,
}: {
	label: string;
	value: string;
	tone?: string;
}) {
	return (
		<div className="rounded-xl bg-[#f4f7fe] px-4 py-3">
			<p className="text-[11.5px] font-semibold uppercase tracking-wide text-slate-400">{label}</p>
			<p className={`mt-1 text-[15px] font-bold ${tone || "text-slate-800"}`}>{value}</p>
		</div>
	);
}
