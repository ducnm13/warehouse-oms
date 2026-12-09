import Combobox from "../components/Combobox";
import React, { useEffect, useState } from "react";
import { CircleDollarSign, Scale } from "lucide-react";
import {
	Bar,
	BarChart,
	CartesianGrid,
	Legend,
	ResponsiveContainer,
	Tooltip,
	XAxis,
	YAxis,
} from "recharts";
import toast from "../components/ui/toast";
import { useMemo } from "react";
import {
	Card,
	CardContent,
	CardHeader,
	CardTitle,
} from "../components/ui/card";
import { currentMonthKey, formatNumber } from "../lib/utils";
import { useCanViewMoney } from "../hooks/useCanViewMoney";
import TablePagination from "../components/TablePagination";
import MonthPicker from "../components/MonthPicker";
import KpiCard from "../components/KpiCard";
import { useClientPagination } from "../hooks/useClientPagination";

type Data = {
	revenue: number;
	expense: number;
	profit: number;
	receivables: number;
	payables: number;
	inventoryValue: number;
	monthly: Array<{ monthKey: string; revenue: number; expense: number }>;
	chart: Array<{ monthKey: string; revenue: number; expense: number }>;
	customerDebts: Array<{
		id: number;
		code: string;
		name: string;
		debt: number;
	}>;
	lowStock: Array<{
		id: number;
		sku: string;
		productName: string;
		packagingName: string;
		stock: number;
		minStock: number;
	}>;
};
const initial: Data = {
	revenue: 0,
	expense: 0,
	profit: 0,
	receivables: 0,
	payables: 0,
	inventoryValue: 0,
	monthly: [],
	chart: [],
	customerDebts: [],
	lowStock: [],
};
export default function FinancialDashboard() {
	console.debug("[FinancialDashboard] component rendered");
	const showMoney = useCanViewMoney();
	const [data, setData] = useState<Data>(initial),
		[loading, setLoading] = useState(true),
		[month, setMonth] = useState(currentMonthKey()),
		[period, setPeriod] = useState<"week" | "month" | "year">("month");
	useEffect(() => {
		const token = localStorage.getItem("token");
		setLoading(true);
		fetch(
			`/api/dashboard/financial?month=${encodeURIComponent(month)}&period=${period}`,
			{
				headers: { Authorization: `Bearer ${token}` },
			},
		)
			.then(async r => {
				const d = await r.json();
				if (!r.ok) throw new Error(d.error);
				setData(d);
			})
			.catch(e => toast.error(e.message))
			.finally(() => setLoading(false));
	}, [month, period]);
	const monthlySeries = useMemo(
		() =>
			[...(data.monthly || [])].sort((a, b) =>
				String(a.monthKey).localeCompare(String(b.monthKey)),
			),
		[data.monthly],
	);
	const previousMonthKey = useMemo(() => {
		const [year, monthNumber] = month.split("-").map(Number);
		const date = new Date(year, monthNumber - 2, 1);
		return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
	}, [month]);
	const previousMonthRow = monthlySeries.find(
		row => row.monthKey === previousMonthKey,
	);
	const kpiCards = useMemo(() => {
		const revenue = Number(data.revenue || 0);
		const expense = Number(data.expense || 0);
		const profit = Number(data.profit || 0);
		const previousRevenue = previousMonthRow
			? Number(previousMonthRow.revenue || 0)
			: null;
		const previousExpense = previousMonthRow
			? Number(previousMonthRow.expense || 0)
			: null;
		const previousProfit = previousMonthRow
			? Number(previousMonthRow.revenue || 0) -
				Number(previousMonthRow.expense || 0)
			: null;
		return [
			{
				label: "Doanh thu",
				value: revenue,
				previousValue: previousRevenue,
				series: monthlySeries.map(row => Number(row.revenue || 0)),
				tone: "emerald" as const,
				goodWhen: "up" as const,
			},
			{
				label: "Chi phí",
				value: expense,
				previousValue: previousExpense,
				series: monthlySeries.map(row => Number(row.expense || 0)),
				tone: "red" as const,
				goodWhen: "down" as const,
			},
			{
				label: "Lợi nhuận tạm tính",
				value: profit,
				previousValue: previousProfit,
				series: monthlySeries.map(
					row => Number(row.revenue || 0) - Number(row.expense || 0),
				),
				tone: "emerald" as const,
				goodWhen: "up" as const,
			},
			{
				label: "Công nợ phải thu",
				value: Number(data.receivables || 0),
				tone: "amber" as const,
			},
			{
				label: "Công nợ phải trả",
				value: Number(data.payables || 0),
				tone: "violet" as const,
			},
			{
				label: "Giá trị tồn kho",
				value: Number(data.inventoryValue || 0),
				tone: "cyan" as const,
			},
		];
	}, [data, monthlySeries, previousMonthRow]);
	const chartData = useMemo(() => {
		const rows = data.chart || [];
		return rows.map(item => {
			let label = String(item.monthKey || "");
			if (period === "month") {
				const [year, monthNumber] = label.split("-");
				label =
					monthNumber && year
						? `T${Number(monthNumber)}/${year.slice(2)}`
						: label;
			} else if (period === "week") {
				const date = new Date(`${label}T12:00:00`);
				if (!Number.isNaN(date.getTime())) {
					label = ["CN", "T2", "T3", "T4", "T5", "T6", "T7"][
						date.getDay()
					];
				}
			}
			return {
				...item,
				label,
				revenue: Number(item.revenue || 0),
				expense: Number(item.expense || 0),
				profit:
					Number(item.revenue || 0) - Number(item.expense || 0),
			};
		});
	}, [data.chart, period]);
	const lowStockPagination = useClientPagination(data.lowStock);
	return (
		<div className="erp-page">
			<div className="erp-page-header">
				<div>
					<h1>Tổng quan tài chính</h1>
					<p>
						{showMoney
							? `Doanh thu, chi phí tháng ${Number(month.slice(5))}/${month.slice(0, 4)}; công nợ và tồn kho hiện tại`
							: "Tình trạng tồn kho hiện tại"}
					</p>
				</div>
				<MonthPicker
					value={month}
					onChange={value => setMonth(value || currentMonthKey())}
				/>
			</div>
			{loading ? (
				<div className="erp-card p-10 text-center">
					Đang tổng hợp dữ liệu...
				</div>
			) : (
				<>
					{showMoney && (
						<>
					<div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
						{kpiCards.map(card => (
							<KpiCard key={card.label} {...card} />
						))}
					</div>
					<div className="grid gap-4 xl:grid-cols-3">
						<Card className="xl:col-span-2">
							<CardHeader className="items-start">
								<div className="min-w-0 flex-1">
									<CardTitle>Doanh thu và chi phí</CardTitle>
									<p className="mt-1 text-[12.5px] text-[#a3aed0]">
										So sánh doanh thu, chi phí và lợi nhuận theo{" "}
										{period === "week"
											? "tuần"
											: period === "year"
												? "năm"
												: "tháng"}
									</p>
								</div>
								<div className="ml-auto flex shrink-0 items-center gap-4">
									<div className="flex shrink-0 items-center gap-3 text-[12px] font-medium text-[#475467]">
										<span className="inline-flex items-center gap-1.5">
											<span className="h-2.5 w-2.5 rounded-full bg-[#3b82f6]" />{" "}
											Doanh thu
										</span>
										<span className="inline-flex items-center gap-1.5">
											<span className="h-2.5 w-2.5 rounded-full bg-[#f59e0b]" />{" "}
											Chi phí
										</span>
										<span className="inline-flex items-center gap-1.5">
											<span className="h-2.5 w-2.5 rounded-full bg-[#12b76a]" />{" "}
											Lợi nhuận
										</span>
									</div>
									<Combobox
										value={period}
										onChange={event =>
											setPeriod(
												event.target.value as "week" | "month" | "year",
											)
										}
										className="w-[140px] shrink-0"
										aria-label="Chọn kỳ xem biểu đồ"
									>
										<option value="week">Theo tuần</option>
										<option value="month">Theo tháng</option>
										<option value="year">Theo năm</option>
									</Combobox>
								</div>
							</CardHeader>
							<CardContent>
								<div className="h-80">
									{chartData.length ? (
										<ResponsiveContainer width="100%" height="100%">
											<BarChart
												data={chartData}
												barCategoryGap="28%"
												margin={{ top: 8, right: 8, bottom: 0, left: 0 }}
											>
												<CartesianGrid
													stroke="#e9edf7"
													strokeDasharray="4 4"
													vertical={false}
												/>
												<XAxis
													dataKey="label"
													tickLine={false}
													axisLine={{ stroke: "#e9edf7" }}
													tick={{ fontSize: 12, fill: "#a3aed0" }}
												/>
												<YAxis
													tickLine={false}
													axisLine={false}
													width={56}
													tick={{ fontSize: 12, fill: "#a3aed0" }}
													tickFormatter={v => `${Math.round(v / 1000000)}tr`}
												/>
												<Tooltip
													cursor={{ fill: "rgba(70,95,255,0.08)" }}
													contentStyle={{
														borderRadius: 12,
														border: "1px solid #e9edf7",
														boxShadow: "0 12px 32px -8px rgba(16,24,40,.18)",
														fontSize: 12,
													}}
													formatter={(v: any, name: any) => [
														`${formatNumber(Number(v))} ₫`,
														name,
													]}
													labelStyle={{ fontWeight: 600, marginBottom: 4 }}
												/>
												<Bar
													dataKey="revenue"
													name="Doanh thu"
													fill="#3b82f6"
													radius={[6, 6, 0, 0]}
													maxBarSize={28}
												/>
												<Bar
													dataKey="expense"
													name="Chi phí"
													fill="#f59e0b"
													radius={[6, 6, 0, 0]}
													maxBarSize={28}
												/>
												<Bar
													dataKey="profit"
													name="Lợi nhuận"
													fill="#12b76a"
													radius={[6, 6, 0, 0]}
													maxBarSize={28}
												/>
											</BarChart>
										</ResponsiveContainer>
									) : (
										<div className="flex h-full items-center justify-center rounded-lg bg-[#f4f7fe] text-sm text-[#a3aed0]">
											Chưa có dữ liệu 6 tháng gần nhất
										</div>
									)}
								</div>
							</CardContent>
						</Card>
						<div className="erp-card p-5">
							<h2 className="mb-4 flex items-center gap-2 font-bold">
								<CircleDollarSign size={18} /> Công nợ khách hàng lớn
							</h2>
							<div className="space-y-3">
								{data.customerDebts.length ? (
									data.customerDebts.map(c => (
										<div key={c.id} className="border-b pb-3">
											<div className="flex justify-between gap-2">
												<b>{c.name}</b>
												<b className="text-amber-700">
													{formatNumber(c.debt)} ₫
												</b>
											</div>
											<small className="text-slate-400">{c.code}</small>
										</div>
									))
								) : (
									<p className="text-sm text-slate-400">
										Không có công nợ phải thu.
									</p>
								)}
							</div>
						</div>
					</div>
						</>
					)}
					<div className="erp-card overflow-hidden">
						<div className="p-4">
							<h2 className="flex items-center gap-2 font-bold">
								<Scale size={18} /> Cảnh báo tồn kho
							</h2>
						</div>
						<table className="erp-table">
							<thead>
								<tr>
									<th>Mã hàng</th>
									<th>Hàng hóa / Quy cách</th>
									<th className="text-right">Tồn hiện tại</th>
									<th className="text-right">Tồn tối thiểu</th>
									<th>Trạng thái</th>
								</tr>
							</thead>
							<tbody>
								{lowStockPagination.pagedRows.map(x => (
									<tr key={x.id}>
										<td>{x.sku}</td>
										<td>{x.productName}</td>
										<td className="text-right font-bold">
											{formatNumber(Number(x.stock || 0))}
										</td>
										<td className="text-right">
											{formatNumber(Number(x.minStock || 0))}
										</td>
										<td>
											<span
												className={`erp-badge ${Number(x.stock) <= 0 ? "bg-red-100 text-red-700" : "bg-amber-100 text-amber-700"}`}
											>
												{Number(x.stock) <= 0 ? "Hết hàng" : "Sắp hết"}
											</span>
										</td>
									</tr>
								))}
							</tbody>
						</table>
						<TablePagination
							total={data.lowStock.length}
							page={lowStockPagination.page}
							pageSize={lowStockPagination.pageSize}
							onPageChange={lowStockPagination.setPage}
							onPageSizeChange={lowStockPagination.setPageSize}
							itemLabel="mặt hàng"
						/>
					</div>
				</>
			)}
		</div>
	);
}
