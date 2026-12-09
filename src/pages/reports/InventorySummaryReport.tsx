import Combobox from "../../components/Combobox";
import React, { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "react-router-dom";
import { Search } from "lucide-react";
import ReportPeriodFilter from "../../components/ReportPeriodFilter";
import TablePagination from "../../components/TablePagination";
import { useClientPagination } from "../../hooks/useClientPagination";
import { apiV1 } from "../../lib/apiV1";
import { useCanViewMoney } from "../../hooks/useCanViewMoney";
import type { InventorySummaryReportV1 } from "../../types";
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
	useReportRefs,
	WarehouseSelect,
} from "../../components/reports/ReportKit";

const today = () => new Date().toISOString().slice(0, 10);
const monthStart = () => `${today().slice(0, 7)}-01`;

export default function InventorySummaryReport() {
	const navigate = useNavigate();
	const showMoney = useCanViewMoney();
	const [from, setFrom] = useState(monthStart());
	const [to, setTo] = useState(today());
	const [warehouseId, setWarehouseId] = useState(0);
	const [category, setCategory] = useState("");
	const [search, setSearch] = useState("");
	const refs = useReportRefs();
	const params = new URLSearchParams({ from, to });
	if (warehouseId) params.set("warehouseId", String(warehouseId));
	if (category) params.set("category", category);
	if (search.trim()) params.set("search", search.trim());
	const query = useQuery({
		queryKey: [
			"report-inventory-summary",
			from,
			to,
			warehouseId,
			category,
			search,
		],
		queryFn: () =>
			apiV1<InventorySummaryReportV1>(
				`/api/v1/reports/inventory-summary?${params.toString()}`,
			),
	});
	const data = query.data?.data;
	const rows = data?.rows || [];
	const pagination = useClientPagination(rows);
	const summary = data?.summary;
	const categoryValues = data?.valueByCategory || {
		PRODUCT: 0,
		MATERIAL: 0,
		PACKAGING: 0,
	};
	const totalInventoryValue =
		categoryValues.PRODUCT +
		categoryValues.MATERIAL +
		categoryValues.PACKAGING;
	const exportExcel = useReportExport();
	const onExport = () =>
		exportExcel(
			`Bao_cao_tong_hop_ton_kho_${from}_${to}.xlsx`,
			"Ton kho",
			[
				{ header: "SKU", value: r => r.sku || "", width: 16 },
				{
					header: "Sản phẩm",
					value: (r: InventorySummaryReportV1["rows"][number]) => r.productName,
					width: 30,
				},
				// { header: "Quy cách", value: r => r.packagingName, width: 24 },
				{ header: "Kho", value: r => r.warehouseName, width: 20 },
				{ header: "ĐVT", value: r => r.unit || "", width: 10 },
				{ header: "Tồn đầu (SL)", value: r => r.openingQuantity, width: 14 },
				...(showMoney
					? [
							{
								header: "Giá trị tồn đầu",
								value: (r: InventorySummaryReportV1["rows"][number]) =>
									r.openingValue,
								width: 18,
							},
						]
					: []),
				{ header: "Nhập (SL)", value: r => r.inboundQuantity, width: 14 },
				...(showMoney
					? [
							{
								header: "Giá trị nhập kho",
								value: (r: InventorySummaryReportV1["rows"][number]) =>
									r.inboundValue,
								width: 18,
							},
						]
					: []),
				{ header: "Xuất (SL)", value: r => r.outboundQuantity, width: 14 },
				...(showMoney
					? [
							{
								header: "Giá trị xuất kho",
								value: (r: InventorySummaryReportV1["rows"][number]) =>
									r.outboundValue,
								width: 18,
							},
						]
					: []),
				{ header: "Tồn cuối (SL)", value: r => r.closingQuantity, width: 14 },
				...(showMoney
					? [
							{
								header: "Giá trị tồn cuối",
								value: (r: InventorySummaryReportV1["rows"][number]) =>
									r.closingValue,
								width: 18,
							},
						]
					: []),
			],
			rows,
		);

	return (
		<ReportShell
			title="Tổng hợp tồn kho"
			description="Tồn đầu – nhập – xuất – tồn cuối theo mặt hàng và kho trong kỳ"
			actions={<ExportButton onClick={onExport} />}
		>
			<FilterBar>
				<div className="md:col-span-2">
					<ReportPeriodFilter
						from={from}
						to={to}
						onChange={(f, t) => {
							setFrom(f);
							setTo(t);
						}}
					/>
				</div>
				<WarehouseSelect
					value={warehouseId}
					onChange={setWarehouseId}
					warehouses={refs.data?.warehouses || []}
				/>
				{/* <label>
					Loại
					<Combobox value={category} onChange={e => setCategory(e.target.value)}>
						<option value="">Tất cả loại</option>
						<option value="PRODUCT">Thành phẩm</option>
						<option value="MATERIAL">Nguyên liệu</option>
						<option value="PACKAGING">Bao bì</option>
					</Combobox>
				</label> */}
				<label>
					Tìm kiếm
					<div className="erp-search mt-1 w-full max-w-none">
						<Search size={16} />
						<input
							value={search}
							onChange={e => setSearch(e.target.value)}
							placeholder="Tên / SKU hàng hóa..."
						/>
					</div>
				</label>
			</FilterBar>

			{/* <StatGrid>
				<StatCard
					label="Tồn đầu kỳ"
					value={showMoney ? money(summary?.openingValue || 0) : `${qty(summary?.openingQuantity || 0)} SL`}
					hint={showMoney ? `${qty(summary?.openingQuantity || 0)} SL` : undefined}
				/>
				<StatCard
					label="Nhập trong kỳ"
					value={showMoney ? money(summary?.inboundValue || 0) : `${qty(summary?.inboundQuantity || 0)} SL`}
					hint={showMoney ? `${qty(summary?.inboundQuantity || 0)} SL` : undefined}
					tone="positive"
				/>
				<StatCard
					label="Xuất trong kỳ"
					value={showMoney ? money(summary?.outboundValue || 0) : `${qty(summary?.outboundQuantity || 0)} SL`}
					hint={showMoney ? `${qty(summary?.outboundQuantity || 0)} SL` : undefined}
					tone="negative"
				/>
				<StatCard
					label="Tồn cuối kỳ"
					value={showMoney ? money(summary?.closingValue || 0) : `${qty(summary?.closingQuantity || 0)} SL`}
					hint={showMoney ? `${qty(summary?.closingQuantity || 0)} SL` : undefined}
					tone="info"
				/>
			</StatGrid> */}

			{showMoney ? (
				<StatGrid>
					<StatCard
						label="Tổng giá trị tồn kho"
						value={money(totalInventoryValue)}
						tone="info"
						hint="Theo tồn hiện tại và đơn giá nhập gần nhất"
					/>
					<StatCard
						label="Thành phẩm"
						value={money(categoryValues.PRODUCT)}
					/>
					<StatCard
						label="Nguyên vật liệu"
						value={money(categoryValues.MATERIAL)}
						tone="positive"
					/>
					<StatCard
						label="Bao bì"
						value={money(categoryValues.PACKAGING)}
						tone="warning"
					/>
				</StatGrid>
			) : null}

			{showMoney ? (
				<p className="text-xs text-slate-500">
					Giá trị tồn kho = tồn hiện tại × đơn giá nhập gần nhất; mặt hàng
					chưa có đơn giá nhập sẽ tạm tính 0.
				</p>
			) : null}

			{data && showMoney && !data.valueCoverageComplete ? (
				<p className="rounded-lg bg-amber-50 px-3 py-2 text-[12.5px] text-amber-700">
					Một số mặt hàng chưa có tồn đầu kỳ (baseline) nên giá trị tồn có thể
					chưa đầy đủ.
				</p>
			) : null}

			<ReportCard title="Chi tiết tồn kho" description={`${rows.length} dòng`}>
				<div className="overflow-x-auto">
					<table className="erp-table">
						<thead>
							<tr>
								<th>Sản phẩm / Quy cách</th>
								<th>Kho</th>
								<th className="text-right">Tồn đầu</th>
								<th className="text-right">Nhập</th>
								<th className="text-right">Xuất</th>
								<th className="text-right">Tồn cuối</th>
							</tr>
						</thead>
						<TableState
							colSpan={6}
							loading={query.isLoading}
							error={query.isError ? (query.error as Error).message : null}
							empty={!rows.length}
						>
							{pagination.pagedRows.map(row => (
								<tr key={`${row.packagingId}-${row.warehouseId}`}>
									<td>
										<button
											type="button"
											className="text-left font-bold text-[#3b82f6] hover:underline"
											title="Mở sổ chi tiết vật tư"
											onClick={() =>
												navigate(
													`/reports/item-ledger?${new URLSearchParams({
														packagingId: String(row.packagingId),
														from,
														to,
													}).toString()}`,
												)
											}
										>
											{row.productName}
										</button>
										<small>
											{row.packagingName} · {row.sku || "-"}
										</small>
									</td>
									<td>{row.warehouseName}</td>
									<td className="text-right">{qty(row.openingQuantity)}</td>
									<td className="text-right text-emerald-600">
										{qty(row.inboundQuantity)}
									</td>
									<td className="text-right text-red-600">
										{qty(row.outboundQuantity)}
									</td>
									<td className="text-right font-bold">
										{qty(row.closingQuantity)} {row.unit || ""}
									</td>
								</tr>
							))}
						</TableState>
					</table>
				</div>
				<TablePagination total={rows.length} page={pagination.page} pageSize={pagination.pageSize} onPageChange={pagination.setPage} onPageSizeChange={pagination.setPageSize} itemLabel="dòng" />
			</ReportCard>
		</ReportShell>
	);
}
