import Combobox from "../Combobox";
import { DateInput } from "../DateRangeCalendar";
import React, { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useReactToPrint } from "react-to-print";
import {
	ChevronLeft,
	ChevronRight,
	Eye,
	Pencil,
	Plus,
	Printer,
	RefreshCw,
	Search,
	Trash2,
	X,
} from "lucide-react";
import { apiV1 } from "../../lib/apiV1";
import toast from "../ui/toast";
import { confirm } from "../ui/confirm";
import { useEscapeKey } from "../../hooks/useEscapeKey";
import { money, qty } from "../reports/ReportKit";

export type KiotVietResourceMeta = {
	key: string;
	label: string;
	group: string;
	groupLabel: string;
	path: string;
	capabilities: string[];
	supported: boolean;
	webhook: boolean;
	filters: {
		branchField?: string;
		dateField?: string;
		statusField?: string;
		searchFields?: string[];
	} | null;
};

export type KiotVietBranchOption = {
	id: number;
	name: string;
	address?: string | null;
	phone?: string | null;
	isActive?: boolean;
};

type FieldType = "text" | "code" | "number" | "money" | "qty" | "bool" | "date";

type Field = {
	key: string;
	label: string;
	type?: FieldType;
	align?: "right";
};

type ResourceSchema = { fields: Field[]; order?: Array<{ key: string; dir: "asc" | "desc" }> };

/** Metadata cột hiển thị cho 26 phân hệ — dùng chung cho bảng và form 2 chiều. */
const RESOURCE_SCHEMAS: Record<string, ResourceSchema> = {
	branches: {
		fields: [
			{ key: "code", label: "Mã", type: "code" },
			{ key: "name", label: "Tên chi nhánh" },
			{ key: "phone", label: "Điện thoại" },
			{ key: "address", label: "Địa chỉ" },
			{ key: "isActive", label: "Trạng thái", type: "bool" },
		],
	},
	users: {
		fields: [
			{ key: "username", label: "Tài khoản", type: "code" },
			{ key: "fullName", label: "Họ tên" },
			{ key: "phone", label: "Điện thoại" },
			{ key: "email", label: "Email" },
			{ key: "branchName", label: "Chi nhánh" },
			{ key: "isActive", label: "Trạng thái", type: "bool" },
		],
	},
	bankAccounts: {
		fields: [
			{ key: "accountNumber", label: "Số tài khoản", type: "code" },
			{ key: "accountName", label: "Chủ tài khoản" },
			{ key: "bankName", label: "Ngân hàng" },
			{ key: "branchName", label: "Chi nhánh" },
			{ key: "isActive", label: "Trạng thái", type: "bool" },
		],
	},
	saleChannels: {
		fields: [
			{ key: "code", label: "Mã", type: "code" },
			{ key: "name", label: "Kênh bán" },
			{ key: "isActive", label: "Trạng thái", type: "bool" },
		],
	},
	locations: {
		fields: [
			{ key: "name", label: "Địa bàn" },
			{ key: "branchName", label: "Chi nhánh" },
		],
	},
	settings: {
		fields: [
			{ key: "branchId", label: "Chi nhánh", type: "number", align: "right" },
			{ key: "syncedAt", label: "Đồng bộ lúc", type: "date" },
		],
	},
	trademarks: { fields: [{ key: "name", label: "Thương hiệu" }] },
	categories: {
		fields: [
			{ key: "code", label: "Mã", type: "code" },
			{ key: "name", label: "Nhóm hàng" },
			{ key: "parentName", label: "Nhóm cha" },
			{ key: "sortOrder", label: "Thứ tự", type: "number", align: "right" },
			{ key: "isActive", label: "Trạng thái", type: "bool" },
		],
	},
	products: {
		fields: [
			{ key: "code", label: "Mã", type: "code" },
			{ key: "name", label: "Hàng hóa / Món" },
			{ key: "unitName", label: "ĐVT" },
			{ key: "price", label: "Giá bán", type: "money", align: "right" },
			{ key: "cost", label: "Giá vốn", type: "money", align: "right" },
			{ key: "isCombo", label: "Combo", type: "bool" },
			{ key: "isActive", label: "Trạng thái", type: "bool" },
		],
	},
	productAttributes: {
		fields: [
			{ key: "code", label: "Mã", type: "code" },
			{ key: "name", label: "Thuộc tính" },
			{ key: "dataType", label: "Kiểu dữ liệu" },
		],
	},
	productInventories: {
		fields: [
			{ key: "productName", label: "Hàng hóa" },
			{ key: "productCode", label: "Mã hàng", type: "code" },
			{ key: "branchName", label: "Chi nhánh" },
			{ key: "onHand", label: "Tồn", type: "qty", align: "right" },
			{ key: "reserved", label: "Đặt trước", type: "qty", align: "right" },
			{ key: "available", label: "Khả dụng", type: "qty", align: "right" },
		],
	},
	pricebooks: {
		fields: [
			{ key: "code", label: "Mã", type: "code" },
			{ key: "name", label: "Bảng giá" },
			{ key: "branchName", label: "Chi nhánh" },
			{ key: "isActive", label: "Trạng thái", type: "bool" },
		],
	},
	pricebookDetails: {
		fields: [
			{ key: "pricebookName", label: "Bảng giá" },
			{ key: "productName", label: "Hàng hóa" },
			{ key: "productCode", label: "Mã hàng", type: "code" },
			{ key: "price", label: "Giá", type: "money", align: "right" },
		],
	},
	customers: {
		fields: [
			{ key: "code", label: "Mã", type: "code" },
			{ key: "name", label: "Khách hàng" },
			{ key: "phone", label: "Điện thoại" },
			{ key: "email", label: "Email" },
			{ key: "branchName", label: "Chi nhánh" },
			{ key: "debt", label: "Công nợ", type: "money", align: "right" },
			{ key: "totalRevenue", label: "Doanh thu", type: "money", align: "right" },
		],
	},
	customerGroups: {
		fields: [
			{ key: "name", label: "Nhóm khách hàng" },
			{ key: "description", label: "Mô tả" },
		],
	},
	suppliers: {
		fields: [
			{ key: "code", label: "Mã", type: "code" },
			{ key: "name", label: "Nhà cung cấp" },
			{ key: "phone", label: "Điện thoại" },
			{ key: "email", label: "Email" },
			{ key: "debt", label: "Công nợ", type: "money", align: "right" },
		],
	},
	orders: {
		fields: [
			{ key: "code", label: "Mã đặt hàng", type: "code" },
			{ key: "purchaseDate", label: "Thời gian", type: "date" },
			{ key: "customerName", label: "Khách hàng" },
			{ key: "status", label: "Trạng thái" },
			{ key: "total", label: "Tổng tiền", type: "money", align: "right" },
		],
	},
	invoices: {
		fields: [
			{ key: "code", label: "Mã hóa đơn", type: "code" },
			{ key: "purchaseDate", label: "Thời gian", type: "date" },
			{ key: "branchName", label: "Chi nhánh" },
			{ key: "customerName", label: "Khách hàng" },
			{ key: "status", label: "Trạng thái" },
			{ key: "total", label: "Tổng tiền", type: "money", align: "right" },
			{ key: "paidAmount", label: "Đã thu", type: "money", align: "right" },
			{ key: "debtAmount", label: "Còn nợ", type: "money", align: "right" },
		],
	},
	returns: {
		fields: [
			{ key: "code", label: "Mã trả hàng", type: "code" },
			{ key: "returnDate", label: "Thời gian", type: "date" },
			{ key: "customerName", label: "Khách hàng" },
			{ key: "status", label: "Trạng thái" },
			{ key: "total", label: "Tổng tiền", type: "money", align: "right" },
		],
	},
	purchaseOrders: {
		fields: [
			{ key: "code", label: "Mã nhập hàng", type: "code" },
			{ key: "orderDate", label: "Ngày nhập", type: "date" },
			{ key: "supplierName", label: "Nhà cung cấp" },
			{ key: "purchaseName", label: "Người nhập" },
			{ key: "statusValue", label: "Trạng thái" },
			{ key: "totalTax", label: "Thuế", type: "money", align: "right" },
			{ key: "total", label: "Tổng tiền", type: "money", align: "right" },
		],
	},
	transfers: {
		fields: [
			{ key: "code", label: "Mã chuyển", type: "code" },
			{ key: "transferDate", label: "Ngày chuyển", type: "date" },
			{ key: "fromBranchName", label: "Từ chi nhánh" },
			{ key: "toBranchName", label: "Đến chi nhánh" },
			{ key: "createdByName", label: "Người tạo" },
			{ key: "statusValue", label: "Trạng thái" },
			{ key: "total", label: "Tổng tiền", type: "money", align: "right" },
		],
	},
	cashflows: {
		fields: [
			{ key: "code", label: "Mã phiếu", type: "code" },
			{ key: "cashflowDate", label: "Thời gian", type: "date" },
			{ key: "type", label: "Loại" },
			{ key: "method", label: "Phương thức" },
			{ key: "partnerName", label: "Đối tượng" },
			{ key: "amount", label: "Số tiền", type: "money", align: "right" },
		],
	},
	surcharges: {
		fields: [
			{ key: "name", label: "Khoản thu" },
			{ key: "value", label: "Giá trị", type: "money", align: "right" },
			{ key: "isActive", label: "Trạng thái", type: "bool" },
		],
	},
	coupons: {
		fields: [
			{ key: "code", label: "Mã coupon", type: "code" },
			{ key: "name", label: "Tên" },
			{ key: "value", label: "Giá trị", type: "money", align: "right" },
			{ key: "status", label: "Trạng thái" },
		],
	},
	vouchers: {
		fields: [
			{ key: "code", label: "Mã voucher", type: "code" },
			{ key: "name", label: "Tên" },
			{ key: "branchName", label: "Chi nhánh" },
			{ key: "value", label: "Giá trị", type: "money", align: "right" },
			{ key: "status", label: "Trạng thái" },
			{ key: "issuedAt", label: "Phát hành", type: "date" },
			{ key: "expiredAt", label: "Hết hạn", type: "date" },
		],
	},
	qrTransactions: {
		fields: [
			{ key: "id", label: "Mã giao dịch", type: "code" },
			{ key: "invoiceId", label: "Hóa đơn", type: "number", align: "right" },
			{ key: "amount", label: "Số tiền", type: "money", align: "right" },
			{ key: "status", label: "Trạng thái" },
			{ key: "paidAt", label: "Thanh toán lúc", type: "date" },
		],
	},
};

const FALLBACK_SCHEMA: ResourceSchema = {
	fields: [{ key: "id", label: "ID", type: "code" }],
};

const SCALAR_SKIP = new Set([
	"rawData",
	"comboItems",
	"createdAt",
	"updatedAt",
	"isDeleted",
	"items",
	"payments",
	"children",
	"parent",
]);

const PAGE_SIZE = 50;

const pad = (value: number) => String(value).padStart(2, "0");

const dateOnly = (date: Date) =>
	`${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;

const formatDateTime = (value: unknown) => {
	if (!value) return "—";
	const date = new Date(String(value));
	if (Number.isNaN(date.getTime())) return "—";
	return date.toLocaleString("vi-VN", {
		hour: "2-digit",
		minute: "2-digit",
		day: "2-digit",
		month: "2-digit",
		year: "numeric",
	});
};

const toDateInput = (value: unknown) => {
	if (!value) return "";
	const date = new Date(String(value));
	if (Number.isNaN(date.getTime())) return "";
	return dateOnly(date);
};

const toNumberText = (value: unknown) => {
	if (value === null || value === undefined || value === "") return "";
	const number = Number(value);
	return Number.isFinite(number) ? String(number) : "";
};

function renderCell(field: Field, row: Record<string, any>): React.ReactNode {
	const value = row[field.key];
	switch (field.type) {
		case "code":
			return value ? (
				<span className="font-semibold text-[#3b82f6]">{String(value)}</span>
			) : (
				"—"
			);
		case "money":
			return money(value);
		case "qty":
			return qty(value);
		case "number":
			return value === null || value === undefined || value === "" ? "—" : qty(value);
		case "bool":
			return (
				<span
					className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-semibold ${
						value
							? "border-emerald-200 bg-emerald-50 text-emerald-700"
							: "border-slate-200 bg-slate-100 text-slate-500"
					}`}
				>
					{value ? "Đang dùng" : "Ngừng"}
				</span>
			);
		case "date":
			return formatDateTime(value);
		default:
			if (field.key === "status") {
				return (
					<span className="inline-flex items-center rounded-full border border-slate-200 bg-slate-50 px-2 py-0.5 text-[11.5px] font-semibold text-slate-600">
						{row.statusValue || (value === null || value === undefined ? "—" : String(value))}
					</span>
				);
			}
			return value === null || value === undefined || value === "" ? "—" : String(value);
	}
}

function initialFormValue(field: Field, row: Record<string, any> | null) {
	if (!row) return field.type === "bool" ? false : "";
	const value = row[field.key];
	if (field.type === "bool") return Boolean(value);
	if (field.type === "date") return toDateInput(value);
	if (field.type === "money" || field.type === "qty" || field.type === "number")
		return toNumberText(value);
	return value === null || value === undefined ? "" : String(value);
}

function isTruthy(value: unknown) {
	return value === true || value === "true" || value === 1 || value === "1";
}

export default function KiotVietResourceBrowser({
	resources,
	branches,
	description,
}: {
	resources: KiotVietResourceMeta[];
	branches: KiotVietBranchOption[];
	description?: string;
}) {
	const queryClient = useQueryClient();
	const [selectedKey, setSelectedKey] = useState(resources[0]?.key || "");
	const [page, setPage] = useState(1);
	const [q, setQ] = useState("");
	const [branchId, setBranchId] = useState("");
	const [fromDate, setFromDate] = useState("");
	const [toDate, setToDate] = useState("");
	const [detail, setDetail] = useState<Record<string, any> | null>(null);
	const [form, setForm] = useState<{
		mode: "create" | "update";
		row: Record<string, any> | null;
	} | null>(null);
	const [formValues, setFormValues] = useState<Record<string, any>>({});

	const billRef = useRef<HTMLDivElement>(null);
	const handlePrintBill = useReactToPrint({
		contentRef: billRef,
		documentTitle: detail?.code ? `Hoa-don-${detail.code}` : "Hoa-don-KiotViet",
		pageStyle: "@page { size: 80mm auto; margin: 4mm; }",
	});

	useEscapeKey(Boolean(detail), () => setDetail(null));
	useEscapeKey(Boolean(form), () => setForm(null));

	// Chọn phân hệ mặc định khi danh sách metadata tải xong.
	useEffect(() => {
		if (resources.length && !resources.some(resource => resource.key === selectedKey))
			setSelectedKey(resources[0].key);
	}, [resources, selectedKey]);

	// Đổi phân hệ thì đưa bộ lọc và phân trang về mặc định.
	useEffect(() => {
		setPage(1);
		setQ("");
		setBranchId("");
		setFromDate("");
		setToDate("");
	}, [selectedKey]);

	const meta = useMemo(
		() => resources.find(resource => resource.key === selectedKey) || null,
		[resources, selectedKey],
	);
	const schema = (selectedKey && RESOURCE_SCHEMAS[selectedKey]) || FALLBACK_SCHEMA;
	const supported = meta?.supported !== false;
	const canUpdate = supported && Boolean(meta?.capabilities.includes("update"));
	const canDelete = supported && Boolean(meta?.capabilities.includes("delete"));
	const canCreate = supported && Boolean(meta?.capabilities.includes("create"));
	const hasBranchFilter = Boolean(meta?.filters?.branchField);
	const hasDateFilter = Boolean(meta?.filters?.dateField);
	const canSearch = Boolean(meta?.filters?.searchFields?.length);

	const queryString = useMemo(() => {
		const params = new URLSearchParams({ page: String(page), pageSize: String(PAGE_SIZE) });
		if (canSearch && q) params.set("q", q);
		if (hasBranchFilter && branchId) params.set("branchId", branchId);
		if (hasDateFilter && fromDate) params.set("fromDate", fromDate);
		if (hasDateFilter && toDate) params.set("toDate", toDate);
		return params.toString();
	}, [page, q, branchId, fromDate, toDate, canSearch, hasBranchFilter, hasDateFilter]);

	const listQuery = useQuery({
		queryKey: ["kiotviet-resource", selectedKey, queryString],
		queryFn: () =>
			apiV1<{ items: Record<string, any>[]; total: number; page: number; pageSize: number }>(
				`/api/v1/kiotviet/${selectedKey}?${queryString}`,
			),
		enabled: Boolean(selectedKey),
		placeholderData: previous => previous,
		// Giao dịch QR cần cập nhật gần thời gian thực khi webhook payment.qr.update tới.
		refetchInterval: selectedKey === "qrTransactions" ? 15_000 : undefined,
	});

	const items = listQuery.data?.data?.items || [];
	const total = listQuery.data?.data?.total || 0;
	const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));

	const invalidate = () =>
		queryClient.invalidateQueries({ queryKey: ["kiotviet-resource", selectedKey] });

	const syncMutation = useMutation({
		mutationFn: () =>
			apiV1<{ label: string; processed: number; failed: number; skipped?: boolean }>(
				`/api/v1/kiotviet/sync-resource/${selectedKey}`,
				{ method: "POST", body: JSON.stringify({}) },
			),
		onSuccess: response => {
			const result = response.data;
			toast.success(
				`Đã đồng bộ ${result.label}: ${qty(result.processed)} bản ghi${
					result.failed ? `, ${qty(result.failed)} lỗi` : ""
				}`,
			);
			invalidate();
		},
		onError: (error: any) => toast.error(error?.message || "Đồng bộ phân hệ thất bại"),
	});

	const saveMutation = useMutation({
		mutationFn: (payload: Record<string, any>) => {
			if (form?.mode === "create") {
				return apiV1(`/api/v1/kiotviet/${selectedKey}`, {
					method: "POST",
					body: JSON.stringify(payload),
				});
			}
			return apiV1(`/api/v1/kiotviet/${selectedKey}/${form?.row?.id}`, {
				method: "PUT",
				body: JSON.stringify(payload),
			});
		},
		onSuccess: () => {
			toast.success(form?.mode === "create" ? "Đã tạo trên KiotViet" : "Đã cập nhật KiotViet");
			setForm(null);
			invalidate();
		},
		onError: (error: any) => toast.error(error?.message || "Thao tác thất bại"),
	});

	const removeMutation = useMutation({
		mutationFn: (id: unknown) =>
			apiV1(`/api/v1/kiotviet/${selectedKey}/${id}`, { method: "DELETE" }),
		onSuccess: () => {
			toast.success("Đã xóa trên KiotViet");
			invalidate();
		},
		onError: (error: any) => toast.error(error?.message || "Xóa thất bại"),
	});

	const openCreate = () => {
		const values: Record<string, any> = {};
		for (const field of schema.fields) values[field.key] = field.type === "bool" ? true : "";
		setFormValues(values);
		setForm({ mode: "create", row: null });
	};

	const openUpdate = (row: Record<string, any>) => {
		const values: Record<string, any> = {};
		for (const field of schema.fields) values[field.key] = initialFormValue(field, row);
		setFormValues(values);
		setForm({ mode: "update", row });
	};

	const submitForm = () => {
		const payload: Record<string, any> = {};
		for (const field of schema.fields) {
			const value = formValues[field.key];
			if (field.type === "bool") {
				payload[field.key] = isTruthy(value);
				continue;
			}
			if (value === "" || value === null || value === undefined) continue;
			if (field.type === "money" || field.type === "qty" || field.type === "number") {
				const number = Number(value);
				if (Number.isFinite(number)) payload[field.key] = number;
				continue;
			}
			payload[field.key] = value;
		}
		if (!Object.keys(payload).length) {
			toast.error("Chưa có dữ liệu để gửi");
			return;
		}
		saveMutation.mutate(payload);
	};

	const handleDelete = async (row: Record<string, any>) => {
		const label = row.name || row.code || row.id;
		if (!(await confirm({ message: `Xóa "${label}" trên KiotViet?`, tone: "danger" }))) return;
		removeMutation.mutate(row.id);
	};

	const detailEntries = useMemo(() => {
		if (!detail) return [];
		return Object.entries(detail).filter(
			([key, value]) =>
				!SCALAR_SKIP.has(key) &&
				value !== null &&
				value !== undefined &&
				typeof value !== "object",
		);
	}, [detail]);

	const childItems: Record<string, any>[] = Array.isArray(detail?.items) ? detail.items : [];

	const isInvoiceBill = selectedKey === "invoices";
	const isPurchaseOrder = selectedKey === "purchaseOrders";
	const isTransfer = selectedKey === "transfers";
	const detailBranch = detail
		? branches.find(branch => String(branch.id) === String(detail.branchId))
		: undefined;
	const invoiceItems: Record<string, any>[] = isInvoiceBill ? childItems : [];
	const invoicePayments: Record<string, any>[] = Array.isArray(detail?.payments)
		? detail.payments
		: [];
	const orderPayments: Record<string, any>[] = isPurchaseOrder && Array.isArray(detail?.payments)
		? detail.payments
		: [];
	const orderPaymentsTotal = orderPayments.reduce(
		(sum, payment) => sum + Number(payment.amount || 0),
		0,
	);
	// Một số hóa đơn FnB có subTotal = 0 dù vẫn có dòng hàng; tính lại từ items.
	const invoiceItemsTotal = invoiceItems.reduce(
		(sum, item) => sum + Number(item.total || 0),
		0,
	);
	const billSubTotal = Number(detail?.subTotal) || invoiceItemsTotal || Number(detail?.total) || 0;

	return (
		<div className="grid gap-4 lg:grid-cols-[240px_1fr]">
			<div className="erp-card h-fit p-2">
				<p className="px-2 pb-2 pt-1 text-[11px] font-bold uppercase tracking-wide text-slate-400">
					{resources[0]?.groupLabel || "Phân hệ"}
				</p>
				<div className="space-y-0.5">
					{resources.map(resource => (
						<button
							key={resource.key}
							type="button"
							onClick={() => setSelectedKey(resource.key)}
							className={`flex w-full items-center justify-between rounded-lg px-3 py-2 text-left text-[13px] font-semibold transition ${
								resource.key === selectedKey
									? "bg-[#eff6ff] text-[#3b82f6]"
									: "text-slate-600 hover:bg-slate-50"
							}`}
						>
							<span className="truncate">{resource.label}</span>
							{!resource.supported ? (
								<span className="ml-2 shrink-0 rounded bg-amber-50 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-amber-600">
									chưa hỗ trợ
								</span>
							) : !resource.capabilities.includes("create") ? (
								<span className="ml-2 shrink-0 rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-slate-400">
									chỉ đọc
								</span>
							) : null}
						</button>
					))}
				</div>
			</div>

			<div className="min-w-0 space-y-4">
				<div className="erp-card space-y-3 p-4">
					<div className="flex flex-wrap items-center justify-between gap-2">
						<div>
							<h2 className="text-[15px] font-bold text-slate-800">{meta?.label || "—"}</h2>
							<p className="text-[12px] text-slate-500">
								{description || `Đồng bộ 2 chiều với KiotViet · ${qty(total)} bản ghi`}
							</p>
						</div>
						<div className="flex flex-wrap items-center gap-2">
							<button
								type="button"
								className="erp-btn"
								onClick={() => syncMutation.mutate()}
								disabled={syncMutation.isPending || !supported}
								title={!supported ? "KiotViet FnB chưa mở endpoint này cho tenant hiện tại" : undefined}
							>
								<RefreshCw size={16} className={syncMutation.isPending ? "animate-spin" : ""} />
								{syncMutation.isPending ? "Đang đồng bộ..." : "Đồng bộ phân hệ"}
							</button>
							{canCreate ? (
								<button type="button" className="erp-btn erp-btn-primary" onClick={openCreate}>
									<Plus size={16} /> Thêm mới
								</button>
							) : null}
						</div>
					</div>

					{!supported ? (
						<div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-[12.5px] text-amber-800">
							<b>KiotViet FnB chưa mở endpoint {meta?.label}.</b> Bảng dữ liệu và xử lý
							webhook đã sẵn sàng; dữ liệu sẽ xuất hiện khi KiotViet gửi sự kiện hoặc khi
							endpoint được mở cho tenant.
						</div>
					) : null}

					<div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
						{canSearch ? (
							<label className="block">
								<span className="mb-1 block text-[12px] font-semibold text-slate-500">Tìm kiếm</span>
								<div className="relative">
									<Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
									<input
										className="pl-8"
										value={q}
										onChange={event => {
											setQ(event.target.value);
											setPage(1);
										}}
										placeholder="Mã, tên..."
									/>
								</div>
							</label>
						) : null}
						{hasBranchFilter ? (
							<label className="block">
								<span className="mb-1 block text-[12px] font-semibold text-slate-500">Chi nhánh</span>
								<Combobox
									value={branchId}
									onChange={event => {
										setBranchId(event.target.value);
										setPage(1);
									}}
								>
									<option value="">Tất cả chi nhánh</option>
									{branches.map(branch => (
										<option key={branch.id} value={String(branch.id)}>
											{branch.name}
										</option>
									))}
								</Combobox>
							</label>
						) : null}
						{hasDateFilter ? (
							<>
								<label className="block">
									<span className="mb-1 block text-[12px] font-semibold text-slate-500">Từ ngày</span>
									<DateInput
										value={fromDate}
										onChange={value => {
											setFromDate(value);
											setPage(1);
										}}
									/>
								</label>
								<label className="block">
									<span className="mb-1 block text-[12px] font-semibold text-slate-500">Đến ngày</span>
									<DateInput
										value={toDate}
										onChange={value => {
											setToDate(value);
											setPage(1);
										}}
									/>
								</label>
							</>
						) : null}
					</div>
				</div>

				<div className="erp-card overflow-hidden">
					<div className="overflow-x-auto">
						<table className="erp-table">
							<thead>
								<tr>
									{schema.fields.map(field => (
										<th key={field.key} className={field.align === "right" ? "text-right" : undefined}>
											{field.label}
										</th>
									))}
									<th className="text-right">Thao tác</th>
								</tr>
							</thead>
							{listQuery.isLoading ? (
								<tbody>
									<tr>
										<td colSpan={schema.fields.length + 1} className="py-12 text-center text-slate-500">
											Đang tải dữ liệu...
										</td>
									</tr>
								</tbody>
							) : listQuery.isError ? (
								<tbody>
									<tr>
										<td colSpan={schema.fields.length + 1} className="py-12 text-center text-red-600">
											{(listQuery.error as Error).message}
										</td>
									</tr>
								</tbody>
							) : !items.length ? (
								<tbody>
									<tr>
										<td colSpan={schema.fields.length + 1} className="py-12 text-center text-slate-400">
											Không có dữ liệu. Hãy bấm “Đồng bộ phân hệ” để tải từ KiotViet.
										</td>
									</tr>
								</tbody>
							) : (
								<tbody>
									{items.map(row => (
										<tr key={String(row.id)}>
											{schema.fields.map(field => (
												<td key={field.key} className={field.align === "right" ? "text-right" : undefined}>
													{renderCell(field, row)}
												</td>
											))}
											<td>
												<div className="flex items-center justify-end gap-1">
													<button
														type="button"
														className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-[#3b82f6]"
														onClick={() => setDetail(row)}
														title="Xem chi tiết"
													>
														<Eye size={15} />
													</button>
													{canUpdate ? (
														<button
															type="button"
															className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-[#3b82f6]"
															onClick={() => openUpdate(row)}
															title="Cập nhật lên KiotViet"
														>
															<Pencil size={15} />
														</button>
													) : null}
													{canDelete ? (
														<button
															type="button"
															className="rounded-lg p-1.5 text-slate-400 hover:bg-red-50 hover:text-red-600"
															onClick={() => handleDelete(row)}
															title="Xóa trên KiotViet"
														>
															<Trash2 size={15} />
														</button>
													) : null}
												</div>
											</td>
										</tr>
									))}
								</tbody>
							)}
						</table>
					</div>

					<div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 px-4 py-3 text-[12.5px] text-slate-500">
						<span>
							Tổng {qty(total)} bản ghi · Trang {page}/{totalPages}
						</span>
						<div className="flex items-center gap-1">
							<button
								type="button"
								className="rounded-lg border border-slate-200 p-1.5 text-slate-500 disabled:opacity-40"
								onClick={() => setPage(current => Math.max(1, current - 1))}
								disabled={page <= 1}
							>
								<ChevronLeft size={15} />
							</button>
							<button
								type="button"
								className="rounded-lg border border-slate-200 p-1.5 text-slate-500 disabled:opacity-40"
								onClick={() => setPage(current => Math.min(totalPages, current + 1))}
								disabled={page >= totalPages}
							>
								<ChevronRight size={15} />
							</button>
						</div>
					</div>
				</div>
			</div>

			{detail
				? createPortal(
				<div
					className="fixed inset-0 z-[500] bg-slate-900/45"
					onClick={() => setDetail(null)}
				>
					<div
						className="erp-detail-drawer absolute right-0 top-0 flex h-full w-full max-w-[560px] flex-col bg-white shadow-2xl"
						onClick={event => event.stopPropagation()}
					>
						<div className="flex shrink-0 items-start justify-between gap-4 border-b border-slate-100 px-5 py-4">
							<div>
								<h2 className="text-[16px] font-bold text-slate-800">
									{isInvoiceBill
										? `Hóa đơn · ${String(detail.code || detail.id)}`
										: `${meta?.label} · ${String(detail.name || detail.code || detail.id)}`}
								</h2>
								<p className="mt-0.5 text-[12.5px] text-slate-500">
									{isInvoiceBill
										? `${formatDateTime(detail.purchaseDate)} · ${detail.branchName || detailBranch?.name || "—"}`
										: `Bản ghi đồng bộ từ KiotViet (id: ${String(detail.id)})`}
								</p>
							</div>
							<div className="flex items-center gap-1">
								{isInvoiceBill ? (
									<button
										type="button"
										className="erp-btn"
										onClick={() => handlePrintBill()}
										title="In phiếu tính tiền"
									>
										<Printer size={15} /> In bill
									</button>
								) : null}
								<button
									type="button"
									className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
									onClick={() => setDetail(null)}
									aria-label="Đóng"
								>
									<X size={18} />
								</button>
							</div>
						</div>

						<div className="flex-1 overflow-y-auto">
						{isInvoiceBill ? (
							<>
								<div className="bg-slate-50 px-5 py-6">
									<div
										ref={billRef}
										className="mx-auto w-full max-w-[420px] bg-white px-6 py-8 text-slate-900 shadow-sm"
										style={{ fontFamily: '"Courier New", ui-monospace, monospace' }}
									>
										<div className="text-center">
											<p className="text-[13px] font-black uppercase tracking-wider">
												{detailBranch?.name || detail.branchName || "KiotViet"}
											</p>
											{detailBranch?.address ? (
												<p className="mt-1 text-[12px] leading-snug text-slate-600">
													ĐC: {detailBranch.address}
												</p>
											) : null}
											{detailBranch?.phone ? (
												<p className="text-[12px] text-slate-600">ĐT: {detailBranch.phone}</p>
											) : null}
											<p className="mt-4 text-[19px] font-black uppercase tracking-wide">
												Phiếu tính tiền
											</p>
											<p className="mt-0.5 text-[14px] font-bold">{detail.code}</p>
										</div>

										<div className="mt-4 flex items-center justify-between text-[12px]">
											<span>Giờ vào: {formatDateTime(detail.purchaseDate)}</span>
											<span>Giờ in: {formatDateTime(new Date())}</span>
										</div>
										<div className="mt-1 flex items-center justify-between text-[12px] text-slate-600">
											<span>Kênh bán: {detail.saleChannel || "—"}</span>
											<span>Trạng thái: {detail.statusValue || "—"}</span>
										</div>
										{detail.customerName ? (
											<p className="mt-1 text-[12px]">
												Khách hàng: {detail.customerName}
												{detail.customerPhone ? ` · ${detail.customerPhone}` : ""}
											</p>
										) : null}

										<div className="my-3 border-t border-dashed border-slate-400" />

										<table className="w-full text-[12px]">
											<thead>
												<tr className="border-b border-dashed border-slate-400 text-left">
													<th className="py-1.5 pr-1 font-bold">Tên hàng</th>
													<th className="py-1.5 text-right font-bold">Đ.Giá</th>
													<th className="py-1.5 text-right font-bold">SL</th>
													<th className="py-1.5 text-right font-bold">Thành tiền</th>
												</tr>
											</thead>
											<tbody>
												{invoiceItems.map((item, index) => (
													<tr key={String(item.id ?? index)} className="align-top">
														<td className="py-1.5 pr-1">
															{item.productName || "—"}
															{item.unitName ? (
																<span className="text-slate-500"> ({item.unitName})</span>
															) : null}
														</td>
														<td className="py-1.5 text-right">{money(item.price)}</td>
														<td className="py-1.5 text-right">{qty(item.quantity)}</td>
														<td className="py-1.5 text-right font-semibold">{money(item.total)}</td>
													</tr>
												))}
												{!invoiceItems.length ? (
													<tr>
														<td colSpan={4} className="py-2 text-center text-slate-400">
															Chưa có dòng hàng
														</td>
													</tr>
												) : null}
											</tbody>
										</table>

										<div className="my-3 border-t border-dashed border-slate-400" />

										<div className="space-y-1.5 text-[12.5px]">
											<div className="flex justify-between">
												<span>Tổng tiền hàng:</span>
												<b>{money(billSubTotal)}</b>
											</div>
											{Number(detail.discount) ? (
												<div className="flex justify-between">
													<span>Chiết khấu:</span>
													<span>{money(detail.discount)}</span>
												</div>
											) : null}
											<div className="flex justify-between text-[16px]">
												<b>Tổng cộng:</b>
												<b>{money(detail.total)}</b>
											</div>
											<div className="flex justify-between">
												<span>Đã thu:</span>
												<span>{money(detail.paidAmount)}</span>
											</div>
											{Number(detail.debtAmount) ? (
												<div className="flex justify-between">
													<span>Còn nợ:</span>
													<span>{money(detail.debtAmount)}</span>
												</div>
											) : null}
										</div>

										<div className="my-3 border-t border-dashed border-slate-400" />

										<div className="space-y-0.5 text-[12px]">
											<p className="font-bold">Thanh toán</p>
											{invoicePayments.length ? (
												invoicePayments.map((payment, index) => (
													<div
														key={String(payment.id ?? index)}
														className="flex justify-between"
													>
														<span>
															{payment.methodName || payment.paymentMethod || "Thanh toán"}
														</span>
														<span>{money(payment.amount)}</span>
													</div>
												))
											) : (
												<div className="flex justify-between">
													<span>Đã thanh toán</span>
													<span>{money(detail.paidAmount)}</span>
												</div>
											)}
										</div>

										{detail.note ? (
											<p className="mt-2 text-[11.5px] italic text-slate-600">Ghi chú: {detail.note}</p>
										) : null}

										<div className="my-3 border-t border-dashed border-slate-400" />
										<p className="text-center text-[12px] italic">
											Cảm ơn quý khách và hẹn gặp lại!!!
										</p>
										<p className="mt-1 text-center text-[10.5px] uppercase tracking-wider text-slate-400">
											Mã hóa đơn: {detail.code}
										</p>
									</div>
								</div>

								<details className="border-t border-slate-100 px-5 py-4">
									<summary className="cursor-pointer text-[12.5px] font-semibold text-slate-500">
										Thông tin kỹ thuật
									</summary>
									<div className="mt-3 grid gap-3 sm:grid-cols-2">
										{detailEntries.map(([key, value]) => (
											<div key={key} className="rounded-xl bg-[#f4f7fe] px-4 py-3">
												<p className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">
													{key}
												</p>
												<p className="mt-1 break-words text-[13px] font-semibold text-slate-800">
													{typeof value === "boolean"
														? value
															? "Có"
															: "Không"
														: String(value)}
												</p>
											</div>
										))}
									</div>
								</details>
							</>
						) : (
							<>
								<div className="grid gap-3 px-5 py-4 sm:grid-cols-2">
									{detailEntries.map(([key, value]) => (
										<div key={key} className="rounded-xl bg-[#f4f7fe] px-4 py-3">
											<p className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">
												{key}
											</p>
											<p className="mt-1 break-words text-[13.5px] font-semibold text-slate-800">
												{typeof value === "boolean"
													? value
														? "Có"
														: "Không"
													: String(value)}
											</p>
										</div>
									))}
								</div>

								{isPurchaseOrder && orderPayments.length ? (
									<div className="px-5 pb-5">
										<div className="mb-2 flex items-center justify-between">
											<h3 className="text-[13px] font-bold text-slate-700">Thanh toán</h3>
											<span className="text-[12.5px] font-semibold text-slate-600">
												Tổng: {money(orderPaymentsTotal)}
											</span>
										</div>
										<div className="overflow-x-auto rounded-xl border border-slate-100">
											<table className="erp-table">
												<thead>
													<tr>
														<th>Phương thức</th>
														<th>Ngày</th>
														<th className="text-right">Số tiền</th>
														<th>Trạng thái</th>
													</tr>
												</thead>
												<tbody>
													{orderPayments.map((payment, index) => (
														<tr key={String(payment.id ?? index)}>
															<td>{payment.paymentMethod || payment.methodName || "—"}</td>
															<td>{payment.paidDate ? formatDateTime(payment.paidDate) : "—"}</td>
															<td className="text-right font-semibold">{money(payment.amount)}</td>
															<td>{payment.statusValue || "—"}</td>
														</tr>
													))}
												</tbody>
											</table>
										</div>
									</div>
								) : null}

								{childItems.length ? (
									<div className="px-5 pb-5">
										<h3 className="mb-2 text-[13px] font-bold text-slate-700">
											{isTransfer ? "Hàng hóa chuyển" : "Dòng chi tiết"}
										</h3>
										<div className="overflow-x-auto rounded-xl border border-slate-100">
											<table className="erp-table">
												<thead>
													{isTransfer ? (
														<tr>
															<th>Hàng hóa</th>
															<th className="text-right">SL chuyển</th>
															<th className="text-right">SL nhận</th>
															<th className="text-right">Đơn giá</th>
															<th className="text-right">Tổng chuyển</th>
															<th className="text-right">Tổng nhận</th>
														</tr>
													) : isPurchaseOrder ? (
														<tr>
															<th>Hàng hóa</th>
															<th className="text-right">SL</th>
															<th className="text-right">Đơn giá</th>
															<th className="text-right">Chiết khấu</th>
															<th className="text-right">Thuế</th>
															<th className="text-right">Thành tiền</th>
														</tr>
													) : (
														<tr>
															<th>Hàng hóa</th>
															<th className="text-right">SL</th>
															<th className="text-right">Đơn giá</th>
															<th className="text-right">Thành tiền</th>
														</tr>
													)}
												</thead>
												<tbody>
													{childItems.map((item, index) => (
														<tr key={String(item.id ?? index)}>
															<td>
																<b>{item.productName || "—"}</b>
																{item.unitName ? (
																	<span className="text-slate-400"> · {item.unitName}</span>
																) : null}
																{item.serialNumbers ? (
																	<span className="block text-[11px] text-slate-400">
																		IMEI: {item.serialNumbers}
																	</span>
																) : null}
																{item.batchName ? (
																	<span className="block text-[11px] text-slate-400">
																		Lô: {item.batchName}
																	</span>
																) : null}
															</td>
															{isTransfer ? (
																<>
																	<td className="text-right">{qty(item.sendQuantity || item.quantity)}</td>
																	<td className="text-right">{qty(item.receiveQuantity || item.quantity)}</td>
																	<td className="text-right">{money(item.price)}</td>
																	<td className="text-right">{money(item.totalTransfer || item.total)}</td>
																	<td className="text-right font-semibold">{money(item.totalReceive || item.total)}</td>
																</>
															) : isPurchaseOrder ? (
																<>
																	<td className="text-right">{qty(item.quantity)}</td>
																	<td className="text-right">{money(item.price)}</td>
																	<td className="text-right">{money(item.discount)}</td>
																	<td className="text-right">{money(item.taxAmount)}</td>
																	<td className="text-right font-semibold">{money(item.total)}</td>
																</>
															) : (
																<>
																	<td className="text-right">{qty(item.quantity)}</td>
																	<td className="text-right">{money(item.price)}</td>
																	<td className="text-right font-semibold">{money(item.total)}</td>
																</>
															)}
														</tr>
													))}
												</tbody>
											</table>
										</div>
									</div>
								) : null}
							</>
						)}
						</div>
					</div>
				</div>,
				document.body,
			) : null}

			{form ? (
				<div
					className="fixed inset-0 z-[500] flex items-center justify-center bg-slate-900/55 p-4"
					onClick={() => setForm(null)}
				>
					<div
						className="max-h-[88vh] w-full max-w-xl overflow-y-auto rounded-2xl bg-white shadow-2xl"
						onClick={event => event.stopPropagation()}
					>
						<div className="flex items-center justify-between gap-4 border-b border-slate-100 px-5 py-4">
							<h2 className="text-[15.5px] font-bold text-slate-800">
								{form.mode === "create" ? `Thêm mới ${meta?.label}` : `Cập nhật ${meta?.label}`}
							</h2>
							<button
								type="button"
								className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
								onClick={() => setForm(null)}
								aria-label="Đóng"
							>
								<X size={18} />
							</button>
						</div>

						<div className="grid gap-3 px-5 py-4 sm:grid-cols-2">
							{schema.fields.map(field => (
								<label key={field.key} className="block">
									<span className="mb-1 block text-[12px] font-semibold text-slate-500">
										{field.label}
									</span>
									{field.type === "bool" ? (
										<span className="flex h-[38px] items-center gap-2 rounded-lg border border-slate-200 px-3">
											<input
												type="checkbox"
												checked={Boolean(formValues[field.key])}
												onChange={event =>
													setFormValues(previous => ({
														...previous,
														[field.key]: event.target.checked,
													}))
												}
											/>
											<span className="text-[12.5px] text-slate-600">
												{formValues[field.key] ? "Đang dùng" : "Ngừng"}
											</span>
										</span>
									) : (
										<input
											type={
												field.type === "money" || field.type === "qty" || field.type === "number"
													? "number"
													: field.type === "date"
														? "date"
														: "text"
											}
											value={formValues[field.key] ?? ""}
											onChange={event =>
												setFormValues(previous => ({
													...previous,
													[field.key]: event.target.value,
												}))
											}
										/>
									)}
								</label>
							))}
						</div>

						<div className="flex items-center justify-end gap-2 border-t border-slate-100 px-5 py-4">
							<button type="button" className="erp-btn" onClick={() => setForm(null)}>
								Hủy
							</button>
							<button
								type="button"
								className="erp-btn erp-btn-primary"
								onClick={submitForm}
								disabled={saveMutation.isPending}
							>
								{saveMutation.isPending ? "Đang gửi..." : "Gửi lên KiotViet"}
							</button>
						</div>
					</div>
				</div>
			) : null}
		</div>
	);
}
