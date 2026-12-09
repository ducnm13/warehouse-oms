import Combobox from "../components/Combobox";
import React, { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
	BanknoteArrowDown,
	BanknoteArrowUp,
	CheckCircle2,
	Clock3,
	Copy,
	Edit,
	Eye,
	PackagePlus,
	Plus,
	Printer,
	Search,
	Undo2,
	X,
} from "lucide-react";
import toast from "../components/ui/toast";
import { confirm } from "../components/ui/confirm";
import { apiV1 } from "../lib/apiV1";
import { formatDate, formatNumber, formatProductName } from "../lib/utils";
import { useMonthFilter } from "../hooks/useMonthFilter";
import { hasPermission } from "../lib/permissions";
import PrintPreview from "../components/PrintPreview";
import TableActions from "../components/TableActions";
import DetailOptionsMenu from "../components/DetailOptionsMenu";
import { EntityHistoryButton } from "../components/EntityHistoryButton";
import {
	fillGenericDocument,
	GENERIC_LAYOUTS,
	type CompanyPrintProfile,
} from "../lib/printTemplate";
import type {
	DebtAgingResult,
	DebtAgingRow,
	DebtKind,
	DebtPaymentV1,
} from "../types";
import ListToolbar from "../components/ListToolbar";
import TablePagination from "../components/TablePagination";
import { useClientPagination } from "../hooks/useClientPagination";
import type { FilterField, FilterValues } from "../components/FilterDrawer";
import { exportExcelFile } from "../lib/excelExport";
import { useMultiEscapeKey } from "../hooks/useEscapeKey";
import { DateInput } from "../components/DateRangeCalendar";
import { useCanViewMoney } from "../hooks/useCanViewMoney";

type View = "receivables" | "payables" | "receipts" | "vouchers";
type Allocation = { documentId: number; amount: number };
const today = () => new Date().toISOString().slice(0, 10);
const statusMeta = {
	DRAFT: { label: "Nháp", css: "bg-slate-100 text-slate-700" },
	POSTED: { label: "Đã lưu", css: "bg-emerald-100 text-emerald-700" },
	CANCELLED: { label: "Đã hủy", css: "bg-red-100 text-red-700" },
} as const;
const bucketLabel: Record<string, string> = {
	CURRENT: "Chưa quá hạn",
	"1_30": "Quá hạn 1–30",
	"31_60": "Quá hạn 31–60",
	"61_90": "Quá hạn 61–90",
	OVER_90: "Quá hạn >90",
};
const methodLabel = (m: string) => {
	switch (m) {
		case "CASH":
			return "Tiền mặt";
		case "BANK":
			return "Chuyển khoản";
		case "OTHER":
			return "Khác";
		default:
			return m;
	}
};

const PAYMENT_FILTER_FIELDS: FilterField[] = [
	{
		type: "select",
		key: "status",
		label: "Trạng thái",
		options: [
			{ value: "DRAFT", label: "Nháp" },
			{ value: "POSTED", label: "Đã lưu" },
			{ value: "CANCELLED", label: "Đã hủy" },
		],
	},
	{
		type: "dateRange",
		key: "paymentDate",
		label: "Ngày phiếu",
		fromKey: "dateFrom",
		toKey: "dateTo",
	},
];

const AGING_FILTER_FIELDS: FilterField[] = [
	{
		type: "dateRange",
		key: "documentDate",
		label: "Ngày chứng từ",
		fromKey: "dateFrom",
		toKey: "dateTo",
	},
];

export default function Debt() {
	const queryClient = useQueryClient();
	const showMoney = useCanViewMoney();
	const currentUser = JSON.parse(localStorage.getItem("user") || "{}") as {
		role?: string;
		permissions?: string[];
	};
	const canReceive = hasPermission(
		currentUser.role,
		currentUser.permissions,
		"debt.receive",
	);
	const canPay = hasPermission(
		currentUser.role,
		currentUser.permissions,
		"debt.pay",
	);
	const [view, setView] = useState<View>("receivables"),
		[search, setSearch] = useState("");
	const [filters, setFilters] = useState<FilterValues>({});
	const { month, setMonth, range } = useMonthFilter();
	const status = filters.status || "";
	const [open, setOpen] = useState(false),
		[editing, setEditing] = useState<DebtPaymentV1 | null>(null),
		[selected, setSelected] = useState<DebtPaymentV1 | null>(null);
	const [printTarget, setPrintTarget] = useState<DebtPaymentV1 | null>(null);
	const [cancelTarget, setCancelTarget] = useState<DebtPaymentV1 | null>(null),
		[cancelReason, setCancelReason] = useState("");
	const [allocationDoc, setAllocationDoc] = useState<any>(null),
		[allocationDocLoading, setAllocationDocLoading] = useState(false);
	const [partnerId, setPartnerId] = useState(0),
		[paymentDate, setPaymentDate] = useState(today()),
		[method, setMethod] = useState<"CASH" | "BANK" | "OTHER">("BANK"),
		[note, setNote] = useState(""),
		[allocations, setAllocations] = useState<Allocation[]>([]);
	const paymentKind: DebtKind = view === "vouchers" ? "VOUCHER" : "RECEIPT";

	useMultiEscapeKey([
		{ isOpen: open, onClose: () => setOpen(false), priority: 1 },
		{ isOpen: !!editing, onClose: () => setEditing(null), priority: 2 },
		{ isOpen: !!selected, onClose: () => setSelected(null), priority: 3 },
		{ isOpen: !!printTarget, onClose: () => setPrintTarget(null), priority: 4 },
		{
			isOpen: !!cancelTarget,
			onClose: () => setCancelTarget(null),
			priority: 5,
		},
	]);

	const receivables = useQuery({
		queryKey: ["debt-receivables-v1", search],
		queryFn: () =>
			apiV1<DebtAgingResult>(
				`/api/v1/debt/receivables?search=${encodeURIComponent(search)}`,
			),
	});
	const payables = useQuery({
		queryKey: ["debt-payables-v1", search],
		queryFn: () =>
			apiV1<DebtAgingResult>(
				`/api/v1/debt/payables?search=${encodeURIComponent(search)}`,
			),
	});
	const receipts = useQuery({
		queryKey: ["debt-receipts-v1", status, search],
		enabled: view === "receipts",
		queryFn: () =>
			apiV1<DebtPaymentV1[]>(
				`/api/v1/debt/receipts?page=1&limit=100&search=${encodeURIComponent(search)}${status ? `&status=${status}` : ""}`,
			),
	});
	const vouchers = useQuery({
		queryKey: ["debt-vouchers-v1", status, search],
		enabled: view === "vouchers",
		queryFn: () =>
			apiV1<DebtPaymentV1[]>(
				`/api/v1/debt/vouchers?page=1&limit=100&search=${encodeURIComponent(search)}${status ? `&status=${status}` : ""}`,
			),
	});
	const [allocationDocId, setAllocationDocId] = useState<number | null>(null);
	const allocationDocQuery = useQuery({
		queryKey: ["allocation-doc", allocationDocId, paymentKind],
		enabled: !!allocationDocId,
		queryFn: async () => {
			if (!allocationDocId) return null;
			const endpoint =
				paymentKind === "RECEIPT"
					? `/api/v1/sales-documents/${allocationDocId}`
					: `/api/v1/purchase-documents/${allocationDocId}`;
			const response = await apiV1<any>(endpoint);
			return response.data;
		},
	});
	const aging =
		paymentKind === "RECEIPT" ? receivables.data?.data : payables.data?.data;
	const partners = useMemo(
		() =>
			Array.from(
				new Map(
					(aging?.rows || []).map(row => [
						row.partnerId,
						{ id: row.partnerId, code: row.partnerCode, name: row.partnerName },
					]),
				).values(),
			),
		[aging],
	);
	const openDocuments = (aging?.rows || []).filter(
		row => row.partnerId === partnerId,
	);
	const amount = allocations.reduce(
		(sum, row) => sum + Number(row.amount || 0),
		0,
	);
	// Sync allocation doc query result to state
	React.useEffect(() => {
		if (allocationDocQuery.isLoading) setAllocationDocLoading(true);
		else {
			setAllocationDocLoading(false);
			setAllocationDoc(allocationDocQuery.data || null);
		}
	}, [allocationDocQuery.isLoading, allocationDocQuery.data]);
	const invalidate = () =>
		Promise.all([
			queryClient.invalidateQueries({ queryKey: ["debt-receivables-v1"] }),
			queryClient.invalidateQueries({ queryKey: ["debt-payables-v1"] }),
			queryClient.invalidateQueries({ queryKey: ["debt-receipts-v1"] }),
			queryClient.invalidateQueries({ queryKey: ["debt-vouchers-v1"] }),
			queryClient.invalidateQueries({ queryKey: ["sales-documents-v1"] }),
			queryClient.invalidateQueries({ queryKey: ["purchase-documents-v1"] }),
		]);

	const saveMutation = useMutation({
		mutationFn: () => {
			if (
				!partnerId ||
				!allocations.length ||
				amount <= 0 ||
				allocations.some(row => row.amount <= 0)
			)
				throw new Error("Chọn đối tác và nhập ít nhất một phân bổ hợp lệ");
			const payload = {
				partnerId,
				paymentDate,
				method,
				amount,
				note,
				allocations,
			};
			const resource = paymentKind === "RECEIPT" ? "receipts" : "vouchers";
			return editing
				? apiV1<DebtPaymentV1>(`/api/v1/debt/${resource}/${editing.id}`, {
						method: "PUT",
						body: JSON.stringify({ ...payload, version: editing.version }),
					})
				: apiV1<DebtPaymentV1>(`/api/v1/debt/${resource}`, {
						method: "POST",
						body: JSON.stringify(payload),
					});
		},
		onSuccess: response => {
			toast.success(response.message);
			setSelected(response.data);
			setOpen(false);
			setEditing(null);
			void invalidate();
		},
		onError: (error: Error) => toast.error(error.message),
	});
	const actionMutation = useMutation({
		mutationFn: ({
			document,
			action,
			reason,
		}: {
			document: DebtPaymentV1;
			action: "post" | "cancel";
			reason?: string;
		}) =>
			apiV1<DebtPaymentV1>(
				`/api/v1/debt/${document.kind === "RECEIPT" ? "receipts" : "vouchers"}/${document.id}/${action}`,
				{
					method: "POST",
					body: JSON.stringify(
						action === "cancel"
							? { version: document.version, reason }
							: { version: document.version },
					),
				},
			),
		onSuccess: response => {
			toast.success(response.message);
			setSelected(response.data);
			void invalidate();
		},
		onError: (error: Error) => toast.error(error.message),
	});

	const create = (kind: DebtKind) => {
		setView(kind === "RECEIPT" ? "receipts" : "vouchers");
		setEditing(null);
		setPartnerId(0);
		setPaymentDate(today());
		setMethod("BANK");
		setNote("");
		setAllocations([]);
		setOpen(true);
	};
	const edit = (document: DebtPaymentV1) => {
		setView(document.kind === "RECEIPT" ? "receipts" : "vouchers");
		setEditing(document);
		setPartnerId(document.partnerId);
		setPaymentDate(document.paymentDate);
		setMethod(document.method);
		setNote(document.note || "");
		setAllocations(
			document.allocations.map(row => ({
				documentId: row.documentId,
				amount: row.amount,
			})),
		);
		setOpen(true);
	};
	const duplicate = (document: DebtPaymentV1) => {
		setSelected(null);
		setView(document.kind === "RECEIPT" ? "receipts" : "vouchers");
		setEditing(null);
		setPartnerId(document.partnerId);
		setPaymentDate(today());
		setMethod(document.method);
		setNote(document.note || "");
		setAllocations(
			document.allocations.map(row => ({
				documentId: row.documentId,
				amount: row.amount,
			})),
		);
		setOpen(true);
	};
	const act = async (document: DebtPaymentV1, action: "post" | "cancel") => {
		if (action === "post") {
			if (
				!(await confirm(
					`Lưu ${document.code}? Công nợ các chứng từ phân bổ sẽ thay đổi.`,
				))
			)
				return;
			actionMutation.mutate({ document, action });
			return;
		}
		setCancelTarget(document);
		setCancelReason(
			`Hủy khoản thu cho ${document.allocations.map(row => row.documentCode).join(", ") || document.code} để hủy lưu đơn bán`,
		);
	};
	const setAllocation = (documentId: number, checked: boolean, max: number) =>
		setAllocations(rows =>
			checked
				? [...rows, { documentId, amount: max }]
				: rows.filter(row => row.documentId !== documentId),
		);
	const updateAllocation = (documentId: number, next: number) =>
		setAllocations(rows =>
			rows.map(row =>
				row.documentId === documentId ? { ...row, amount: next } : row,
			),
		);
	const paymentRows =
		view === "receipts" ? receipts.data?.data || [] : vouchers.data?.data || [];
	const agingView =
		view === "receivables" ? receivables.data?.data : payables.data?.data;
	const inDateRange = (date: string) => {
		const day = (date || "").slice(0, 10);
		const from = filters.dateFrom || range.dateFrom;
		const to = filters.dateTo || range.dateTo;
		if (!day || day < from || day > to) return false;
		return true;
	};
	const visibleAgingRows = (agingView?.rows || []).filter(row =>
		inDateRange(row.documentDate),
	);
	const visiblePaymentRows = paymentRows.filter(row =>
		inDateRange(row.paymentDate),
	);
	const agingPagination = useClientPagination(visibleAgingRows);
	const paymentPagination = useClientPagination(visiblePaymentRows);
	const exportDebtList = () => {
		if (view === "receipts" || view === "vouchers") {
			return exportExcelFile(
				view === "receipts" ? "phieu-thu.xlsx" : "phieu-chi.xlsx",
				view === "receipts" ? "Phieu thu" : "Phieu chi",
				[
					{ header: "Mã phiếu", value: (row: DebtPaymentV1) => row.code },
					{
						header: "Ngày",
						value: (row: DebtPaymentV1) => row.paymentDate,
					},
					{
						header: "Đối tác",
						value: (row: DebtPaymentV1) =>
							row.partnerName || row.partnerCode || "",
						width: 28,
					},
					{
						header: "Phương thức",
						value: (row: DebtPaymentV1) => row.method,
					},
					{
						header: "Số tiền",
						value: (row: DebtPaymentV1) => Number(row.amount || 0),
					},
					{
						header: "Trạng thái",
						value: (row: DebtPaymentV1) =>
							statusMeta[row.status]?.label || row.status,
					},
					{
						header: "Diễn giải",
						value: (row: DebtPaymentV1) => row.note || "",
						width: 32,
					},
				],
				visiblePaymentRows,
			);
		}
		return exportExcelFile(
			view === "receivables"
				? "cong-no-phai-thu.xlsx"
				: "cong-no-phai-tra.xlsx",
			view === "receivables" ? "Cong no phai thu" : "Cong no phai tra",
			[
				{
					header: "Chứng từ",
					value: (row: DebtAgingRow) => row.documentCode,
				},
				{
					header: "Ngày",
					value: (row: DebtAgingRow) => row.documentDate,
				},
				{
					header: "Đối tác",
					value: (row: DebtAgingRow) =>
						`${row.partnerName}${row.partnerCode ? ` (${row.partnerCode})` : ""}`,
					width: 28,
				},
				{
					header: "Hạn thanh toán",
					value: (row: DebtAgingRow) => row.dueDate || "",
				},
				{
					header: "Giá trị",
					value: (row: DebtAgingRow) => Number(row.totalAmount || 0),
				},
				{
					header: "Còn nợ",
					value: (row: DebtAgingRow) => Number(row.outstanding || 0),
				},
				{
					header: "Quá hạn (ngày)",
					value: (row: DebtAgingRow) => row.daysOverdue,
				},
			],
			visibleAgingRows,
		);
	};

	if (!showMoney) {
		return (
			<div className="erp-page">
				<div className="erp-page-header">
					<div>
						<h1>Công nợ</h1>
						<p>Thông tin công nợ được ẩn với vai trò quản lý kho.</p>
					</div>
				</div>
				<div className="erp-card p-10 text-center text-slate-500">
					Bạn không có quyền xem các giá trị công nợ.
				</div>
			</div>
		);
	}

	return (
		<div className="erp-page">
			<div className="erp-page-header">
				<div>
					<h1>Công nợ</h1>
					<p>Quản lý công nợ phải thu, phải trả, phiếu thu và phiếu chi</p>
				</div>
				<div className="flex gap-2">
					{canReceive && (
						<button className="erp-btn" onClick={() => create("RECEIPT")}>
							<BanknoteArrowDown size={17} /> Lập phiếu thu
						</button>
					)}
					{canPay && (
						<button
							className="erp-btn erp-btn-primary"
							onClick={() => create("VOUCHER")}
						>
							<BanknoteArrowUp size={17} /> Lập phiếu chi
						</button>
					)}
				</div>
			</div>
			<div className="flex flex-wrap gap-2">
				{(
					[
						["receivables", "Phải thu"],
						["payables", "Phải trả"],
						["receipts", "Phiếu thu"],
						["vouchers", "Phiếu chi"],
					] as const
				).map(([key, label]) => (
					<button
						key={key}
						className={`erp-btn ${view === key ? "erp-btn-primary" : ""}`}
						onClick={() => setView(key)}
					>
						{label}
					</button>
				))}
			</div>
			{(view === "receivables" || view === "payables") && (
				<>
					<div className="grid gap-4 md:grid-cols-3">
						<div className="erp-stat">
							<BanknoteArrowDown />
							<div>
								<span>Tổng dư nợ</span>
								<strong>{formatNumber(agingView?.summary.total || 0)} ₫</strong>
							</div>
						</div>
						<div className="erp-stat">
							<Clock3 />
							<div>
								<span>Quá hạn 1–30</span>
								<strong>
									{formatNumber(agingView?.summary.days1To30 || 0)} ₫
								</strong>
							</div>
						</div>
						<div className="erp-stat">
							<Undo2 />
							<div>
								<span>Quá hạn trên 90</span>
								<strong className="text-red-600">
									{formatNumber(agingView?.summary.over90 || 0)} ₫
								</strong>
							</div>
						</div>
					</div>
					<div className="erp-card overflow-hidden">
						<ListToolbar month={month} onMonthChange={value => { setMonth(value); setFilters(current => { const next = { ...current }; delete next.dateFrom; delete next.dateTo; return next; }); }}
							fields={AGING_FILTER_FIELDS}
							values={filters}
							onChange={setFilters}
							onExport={exportDebtList}
							exportDisabled={visibleAgingRows.length === 0}
							search={
								<div className="erp-search">
									<Search size={17} />
									<input
										value={search}
										onChange={event => setSearch(event.target.value)}
										placeholder="Tìm mã chứng từ, đối tác..."
									/>
								</div>
							}
						/>
						<div className="overflow-x-auto">
							<table className="erp-table">
								<thead>
									<tr>
										<th>Chứng từ</th>
										<th>Đối tác</th>
										<th>Hạn thanh toán</th>
										<th>Tuổi nợ</th>
										<th className="text-right">Giá trị</th>
										<th className="text-right">Còn nợ</th>
									</tr>
								</thead>
								<tbody>
									{visibleAgingRows.length === 0 && (
										<tr>
											<td colSpan={6} className="text-center text-slate-400">
												<div className="erp-empty">
													<PackagePlus size={48} />
													<p>Chưa có chứng từ nào</p>
												</div>
											</td>
										</tr>
									)}
									{agingPagination.pagedRows.map(row => (
										<tr key={row.documentId}>
											<td>
												<b>{row.documentCode}</b>
												<small>{formatDate(row.documentDate)}</small>
											</td>
											<td>
												<b>{row.partnerName}</b>
												<small>{row.partnerCode}</small>
											</td>
											<td>{row.dueDate ? formatDate(row.dueDate) : "-"}</td>
											<td>
												<span
													className={`erp-badge ${row.daysOverdue ? "bg-red-100 text-red-700" : "bg-slate-100 text-slate-600"}`}
												>
													{bucketLabel[row.bucket]}
												</span>
											</td>
											<td className="text-right">
												{formatNumber(row.totalAmount)} ₫
											</td>
											<td className="text-right font-bold">
												{formatNumber(row.outstanding)} ₫
											</td>
										</tr>
									))}
								</tbody>
							</table>
						</div>
						<TablePagination
							total={visibleAgingRows.length}
							page={agingPagination.page}
							pageSize={agingPagination.pageSize}
							onPageChange={agingPagination.setPage}
							onPageSizeChange={agingPagination.setPageSize}
							itemLabel="chứng từ"
						/>
					</div>
				</>
			)}
			{(view === "receipts" || view === "vouchers") && (
				<div className="erp-card overflow-hidden">
					<ListToolbar month={month} onMonthChange={value => { setMonth(value); setFilters(current => { const next = { ...current }; delete next.dateFrom; delete next.dateTo; return next; }); }}
						className="flex-wrap"
						fields={PAYMENT_FILTER_FIELDS}
						values={filters}
						onChange={setFilters}
						onExport={exportDebtList}
						exportDisabled={visiblePaymentRows.length === 0}
						search={
							<div className="erp-search">
								<Search size={17} />
								<input
									value={search}
									onChange={event => setSearch(event.target.value)}
									placeholder="Tìm mã phiếu, diễn giải..."
								/>
							</div>
						}
					/>
					<div className="overflow-x-auto">
						<table className="erp-table">
							<thead>
								<tr>
									<th>Mã / Ngày</th>
									<th>Đối tác</th>
									<th>Phương thức</th>
									<th className="text-right">Số tiền</th>
									<th>Phân bổ</th>
									<th>Trạng thái</th>
									<th></th>
								</tr>
							</thead>
							<tbody>
								{!visiblePaymentRows.length && (
									<tr>
										<td colSpan={7} className="text-center text-slate-400">
											<div className="erp-empty">
												<PackagePlus size={48} />
												<p>Chưa có chứng từ nào</p>
											</div>
										</td>
									</tr>
								)}
								{paymentPagination.pagedRows.map(document => {
									const canManage =
										document.kind === "RECEIPT" ? canReceive : canPay;
									return (
										<tr key={document.id}>
											<td>
												<button
													className="font-bold text-[#3b82f6] hover:underline"
													onClick={() => setSelected(document)}
												>
													{document.code}
												</button>
												<small>
													{formatDate(document.paymentDate)} · v
													{document.version}
												</small>
											</td>
											<td>
												<b>{document.partnerName}</b>
												<small>{document.partnerCode}</small>
											</td>
											<td>{methodLabel(document.method)}</td>
											<td className="text-right font-bold">
												{formatNumber(document.amount)} ₫
											</td>
											<td>{document.allocations.length} chứng từ</td>
											<td>
												<span
													className={`erp-badge ${statusMeta[document.status].css}`}
												>
													{statusMeta[document.status].label}
												</span>
											</td>
											<td>
												<TableActions
													actions={[
														{
															key: "view",
															label: "Xem chi tiết",
															icon: <Eye size={15} />,
															onClick: () => setSelected(document),
														},
														{
															key: "duplicate",
															label: "Nhân bản",
															icon: <Copy size={15} />,
															hidden: !canManage,
															onClick: () => duplicate(document),
														},
														{
															key: "print",
															label: "In phiếu",
															icon: <Printer size={15} />,
															onClick: () => setPrintTarget(document),
														},
														{
															key: "post",
															label: "Lưu",
															icon: <CheckCircle2 size={15} />,
															tone: "success",
															hidden: !canManage || document.status !== "DRAFT",
															onClick: () => act(document, "post"),
														},
														{
															key: "cancel",
															label: "Hủy lưu",
															icon: <Undo2 size={15} />,
															tone: "danger",
															hidden:
																!canManage || document.status !== "POSTED",
															onClick: () => act(document, "cancel"),
														},
													]}
												/>
											</td>
										</tr>
									);
								})}
							</tbody>
						</table>
					</div>
					<TablePagination
						total={visiblePaymentRows.length}
						page={paymentPagination.page}
						pageSize={paymentPagination.pageSize}
						onPageChange={paymentPagination.setPage}
						onPageSizeChange={paymentPagination.setPageSize}
						itemLabel="phiếu"
					/>
				</div>
			)}
			{open && (
				<div className="erp-modal-backdrop">
					<div className="erp-modal max-w-5xl">
						<div className="erp-modal-header">
							<div>
								<h2>
									{editing
										? `Sửa ${editing.code}`
										: paymentKind === "RECEIPT"
											? "Lập phiếu thu"
											: "Lập phiếu chi"}
								</h2>
								<p>Phân bổ một phiếu cho nhiều chứng từ còn dư nợ.</p>
							</div>
							<button onClick={() => setOpen(false)}>
								<X />
							</button>
						</div>
						<form
							onSubmit={event => {
								event.preventDefault();
								saveMutation.mutate();
							}}
						>
							<div className="erp-modal-body space-y-5">
								<div className="grid gap-4 md:grid-cols-4">
									<label>
										Ngày phiếu
										<DateInput
											value={paymentDate}
											onChange={value => setPaymentDate(value)}
										/>
									</label>
									<label>
										Đối tác
										<Combobox
											required
											value={partnerId}
											onChange={event => {
												setPartnerId(+event.target.value);
												setAllocations([]);
											}}
										>
											<option value={0}>Chọn đối tác</option>
											{partners.map(partner => (
												<option key={partner.id} value={partner.id}>
													{partner.code} - {partner.name}
												</option>
											))}
										</Combobox>
									</label>
									<label>
										Phương thức
										<Combobox
											value={method}
											onChange={event => setMethod(event.target.value as any)}
										>
											<option value="CASH">Tiền mặt</option>
											<option value="BANK">Chuyển khoản</option>
											<option value="OTHER">Khác</option>
										</Combobox>
									</label>
									<label>
										Tổng phiếu
										<input readOnly value={formatNumber(amount)} />
									</label>
								</div>
								<div className="max-h-[45vh] overflow-auto rounded border">
									<table className="erp-table">
										<thead>
											<tr>
												<th className="w-12 text-center">STT</th>
												<th></th>
												<th>Chứng từ</th>
												<th>Hạn</th>
												<th className="text-right">Còn nợ</th>
												<th className="text-right">Phân bổ</th>
											</tr>
										</thead>
										<tbody>
											{openDocuments.map((document, index) => {
												const allocation = allocations.find(
													row => row.documentId === document.documentId,
												);
												return (
													<tr key={document.documentId}>
														<td className="text-center">{index + 1}</td>
														<td>
															<input
																type="checkbox"
																checked={Boolean(allocation)}
																onChange={event =>
																	setAllocation(
																		document.documentId,
																		event.target.checked,
																		document.outstanding,
																	)
																}
															/>
														</td>
														<td>
															<b>{document.documentCode}</b>
															<small>{formatDate(document.documentDate)}</small>
														</td>
														<td>
															{document.dueDate
																? formatDate(document.dueDate)
																: "-"}
														</td>
														<td className="text-right">
															{formatNumber(document.outstanding)} ₫
														</td>
														<td className="text-right">
															<input
																className="w-36 text-right"
																type="number"
																min="0.01"
																max={document.outstanding}
																step="0.01"
																disabled={!allocation}
																value={allocation?.amount || 0}
																onChange={event =>
																	updateAllocation(
																		document.documentId,
																		+event.target.value,
																	)
																}
															/>
														</td>
													</tr>
												);
											})}
										</tbody>
									</table>
								</div>
								<label>
									Diễn giải
									<textarea
										rows={3}
										maxLength={500}
										value={note}
										onChange={event => setNote(event.target.value)}
									/>
								</label>
							</div>
							<div className="erp-modal-footer">
								<button
									type="button"
									className="erp-btn"
									onClick={() => setOpen(false)}
								>
									Đóng
								</button>
								<button
									className="erp-btn erp-btn-primary"
									disabled={saveMutation.isPending}
								>
									{saveMutation.isPending ? "Đang lưu..." : "Lưu nháp"}
								</button>
							</div>
						</form>
					</div>
				</div>
			)}
			{selected && (
				<div className="erp-modal-backdrop">
					<div className="erp-modal max-w-3xl">
						<div className="erp-modal-header">
							<div>
								<h2>{selected.code}</h2>
								<p>
									{selected.partnerName} · {formatDate(selected.paymentDate)}
								</p>
							</div>
							<button onClick={() => setSelected(null)}>
								<X />
							</button>
						</div>
						<div className="erp-modal-body space-y-4">
							<div className="flex flex-wrap items-center gap-2">
								<span className={`erp-badge ${statusMeta[selected.status].css}`}>
									{statusMeta[selected.status].label}
								</span>
								<EntityHistoryButton
									entityType={selected.kind === "RECEIPT" ? "DEBT_RECEIPT" : "DEBT_VOUCHER"}
									entityId={selected.id}
									entityCode={selected.code}
								/>
							</div>
							<table className="erp-table">
								<thead>
									<tr>
										<th className="w-12 text-center">STT</th>
										<th>Chứng từ</th>
										<th className="text-right">Phân bổ</th>
									</tr>
								</thead>
								<tbody>
									{selected.allocations.map((row, index) => (
										<tr
											key={row.id}
											className="cursor-pointer hover:bg-slate-50"
											onClick={() => setAllocationDocId(row.documentId)}
										>
											<td className="text-center">{index + 1}</td>
											<td className="flex items-center gap-2">
												<Eye size={14} className="text-slate-400" />
												{row.documentCode}
											</td>
											<td className="text-right font-bold">
												{formatNumber(row.amount)} ₫
											</td>
										</tr>
									))}
								</tbody>
							</table>
							{selected.cancelReason && (
								<div className="rounded bg-red-50 p-3 text-red-700">
									Lý do hủy: {selected.cancelReason}
								</div>
							)}
							<div className="flex justify-end gap-2">
								<DetailOptionsMenu
									actions={[
										{
											key: "print",
											label: "In",
											icon: <Printer size={15} />,
											onClick: () => setPrintTarget(selected),
										},
										{
											key: "duplicate",
											label: "Nhân bản",
											icon: <Copy size={15} />,
											onClick: () => duplicate(selected),
										},
									]}
								/>
								{(selected.kind === "RECEIPT" ? canReceive : canPay) && (
									<button
										className="erp-btn"
										disabled={selected.status !== "DRAFT"}
										title={
											selected.status === "DRAFT"
												? "Sửa phiếu"
												: "Phiếu đã lưu — hủy lưu để khôi phục công nợ trước khi sửa"
										}
										onClick={() => {
											setSelected(null);
											edit(selected);
										}}
									>
										<Edit size={16} /> Sửa
									</button>
								)}
								{(selected.kind === "RECEIPT" ? canReceive : canPay) &&
									selected.status === "DRAFT" && (
										<button
											className="erp-btn erp-btn-post"
											onClick={() => act(selected, "post")}
										>
											<CheckCircle2 size={16} /> Lưu
										</button>
									)}
								{(selected.kind === "RECEIPT" ? canReceive : canPay) &&
									selected.status === "POSTED" && (
										<button
											className="erp-btn erp-btn-unpost"
											disabled={actionMutation.isPending}
											onClick={() => act(selected, "cancel")}
										>
											<Undo2 size={16} /> Hủy lưu
										</button>
									)}
							</div>
						</div>
					</div>
				</div>
			)}
			{allocationDoc && (
				<div className="erp-modal-backdrop" style={{ zIndex: 300 }}>
					<div className="erp-modal max-w-4xl">
						<div className="erp-modal-header">
							<div>
								<h2>{allocationDoc.code}</h2>
								<p>
									{paymentKind === "RECEIPT"
										? `${allocationDoc.customerName || ""} · ${formatDate(allocationDoc.orderDate)}`
										: `${allocationDoc.supplierName || ""} · ${formatDate(allocationDoc.documentDate)}`}
								</p>
							</div>
							<button
								onClick={() => {
									setAllocationDocId(null);
									setAllocationDoc(null);
								}}
							>
								<X />
							</button>
						</div>
						<div className="erp-modal-body space-y-4">
							<span
								className={`erp-badge ${
									allocationDoc.status
										? ["POSTED", "FULFILLED"].includes(allocationDoc.status)
											? "bg-emerald-100 text-emerald-700"
											: allocationDoc.status === "CANCELLED"
												? "bg-red-100 text-red-700"
												: "bg-slate-100 text-slate-700"
										: "bg-slate-100 text-slate-700"
								}`}
							>
								{allocationDoc.status || "—"}
							</span>
							<div className="grid gap-4 md:grid-cols-3">
								<div>
									<small>Mã</small>
									<b className="block">{allocationDoc.code}</b>
								</div>
								<div>
									<small>Ngày</small>
									<b className="block">
										{formatDate(
											allocationDoc.orderDate || allocationDoc.documentDate,
										)}
									</b>
								</div>
								<div>
									<small>Tổng tiền</small>
									<b className="block text-emerald-700">
										{formatNumber(allocationDoc.totalAmount)} ₫
									</b>
								</div>
								<div>
									<small>Đã thanh toán</small>
									<b className="block text-blue-700">
										{formatNumber(allocationDoc.paidAmount || 0)} ₫
									</b>
								</div>
								<div>
									<small>Còn nợ</small>
									<b className="block text-amber-700">
										{formatNumber(
											(allocationDoc.totalAmount || 0) -
												(allocationDoc.paidAmount || 0),
										)}{" "}
										₫
									</b>
								</div>
							</div>
							{allocationDoc.details && allocationDoc.details.length > 0 && (
								<div>
									<b>Chi tiết mặt hàng</b>
									<div className="overflow-x-auto">
										<table className="erp-table">
											<thead>
												<tr>
													<th className="w-12 text-center">STT</th>
													<th>Hàng hóa / Quy cách</th>
													<th className="text-right">Số lượng</th>
													<th className="text-right">Đơn giá</th>
													<th className="text-right">Thành tiền</th>
												</tr>
											</thead>
											<tbody>
												{allocationDoc.details.map((line: any, idx: number) => (
													<tr key={idx}>
														<td className="text-center">{idx + 1}</td>
														<td>
															{formatProductName(
																line.productName,
																line.packagingName,
															)}
															{line.sku && (
																<small className="text-slate-400">
																	{" "}
																	| {line.sku}
																</small>
															)}
														</td>
														<td className="text-right">
															{formatNumber(line.quantity)} {line.unit || ""}
														</td>
														<td className="text-right">
															{formatNumber(line.unitPrice || line.price || 0)}
														</td>
														<td className="text-right font-semibold">
															{formatNumber(
																(line.quantity || 0) *
																	(line.unitPrice || line.price || 0),
															)}{" "}
															₫
														</td>
													</tr>
												))}
											</tbody>
										</table>
									</div>
								</div>
							)}
						</div>
						<div className="erp-modal-footer">
							<button
								type="button"
								className="erp-btn"
								onClick={() => {
									setAllocationDocId(null);
									setAllocationDoc(null);
								}}
							>
								Đóng
							</button>
						</div>
					</div>
				</div>
			)}
			{cancelTarget && (
				<div className="erp-modal-backdrop" style={{ zIndex: 300 }}>
					<div className="erp-modal max-w-xl">
						<div className="erp-modal-header">
							<div>
								<h2>Hủy khoản thu {cancelTarget.code}</h2>
								<p>
									Hủy để đủ điều kiện hủy lưu đơn bán, công nợ được hoàn nguyên
								</p>
							</div>
							<button onClick={() => setCancelTarget(null)}>
								<X />
							</button>
						</div>
						<div className="erp-modal-body space-y-4">
							<div className="rounded bg-slate-50 p-3 text-sm">
								Phiếu thu <b>{cancelTarget.code}</b> cho{" "}
								<b>{cancelTarget.partnerName}</b> ·{" "}
								<b>{formatNumber(cancelTarget.amount)} ₫</b>
							</div>
							<label>
								Lý do hủy (tối thiểu 3 ký tự)
								<textarea
									rows={3}
									value={cancelReason}
									onChange={event => setCancelReason(event.target.value)}
									placeholder="Hủy khoản thu để hủy lưu đơn bán..."
								/>
							</label>
						</div>
						<div className="erp-modal-footer">
							<button
								type="button"
								className="erp-btn"
								onClick={() => setCancelTarget(null)}
							>
								Đóng
							</button>
							<button
								type="button"
								className="erp-btn erp-btn-primary"
								disabled={
									cancelReason.trim().length < 3 || actionMutation.isPending
								}
								onClick={() => {
									actionMutation.mutate(
										{
											document: cancelTarget,
											action: "cancel",
											reason: cancelReason.trim(),
										},
										{ onSuccess: () => setCancelTarget(null) },
									);
								}}
							>
								Xác nhận hủy khoản thu
							</button>
						</div>
					</div>
				</div>
			)}
			<PrintPreview
				open={!!printTarget}
				title={
					printTarget
						? `Xem trước ${printTarget.kind === "RECEIPT" ? "phiếu thu" : "phiếu chi"} ${printTarget.code}`
						: "Xem trước in"
				}
				fill={
					printTarget
						? (worksheet, company) => {
								fillGenericDocument(
									worksheet,
									company as CompanyPrintProfile | null,
									GENERIC_LAYOUTS.payment,
									{
										title:
											printTarget.kind === "RECEIPT"
												? "PHIẾU THU"
												: "PHIẾU CHI",
										code: printTarget.code,
										documentDate: printTarget.paymentDate,
										partner: printTarget.partnerName || "",
										dienGiai: printTarget.note || "",
										total: Number(printTarget.amount || 0),
										rows: printTarget.allocations.map((row, index) => ({
											stt: index + 1,
											document: row.documentCode,
											note: "",
											amount: Number(row.amount || 0),
										})),
									},
								);
							}
						: null
				}
				onClose={() => setPrintTarget(null)}
			/>
		</div>
	);
}
