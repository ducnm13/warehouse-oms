import React, { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Download, FileSpreadsheet, Loader2, RefreshCw, Trash2 } from "lucide-react";
import TablePagination from "../../components/TablePagination";
import MonthPicker from "../../components/MonthPicker";
import { useClientPagination } from "../../hooks/useClientPagination";
import { apiV1, downloadV1 } from "../../lib/apiV1";
import toast from "../../components/ui/toast";
import { confirm } from "../../components/ui/confirm";
import {
	ExportButton,
	FilterBar,
	ReportCard,
	ReportShell,
	TableState,
} from "../../components/reports/ReportKit";

interface GeneratedFile {
	name: string;
	sizeBytes: number;
	modifiedAt: string;
}

interface CleanupResult {
	deleted: string[];
	kept: number;
	retentionMonths: number;
	maxFiles: number;
	cutoffMonth: string;
	directory: string;
}


const previousMonth = () => {
	const date = new Date();
	date.setMonth(date.getMonth() - 1);
	return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
};

const formatBytes = (value: number) => {
	if (!value) return "0 B";
	const units = ["B", "KB", "MB", "GB"];
	const index = Math.min(Math.floor(Math.log(value) / Math.log(1024)), units.length - 1);
	return `${(value / 1024 ** index).toFixed(index ? 1 : 0)} ${units[index]}`;
};

const monthLabel = (month: string) => {
	const [year, monthNumber] = month.split("-");
	return `T${monthNumber}.${year}`;
};

const sheetDescriptions = [
	["BG", "Bảng giá sản phẩm: Cost, MiniMart, Công ty, NPP, Tài xế"],
	["XNT Kho TP", "Nhập – xuất – tồn kho thành phẩm, có cột số lượng lắp ráp"],
	["XNT Kho NVL", "Nhập – xuất – tồn kho nguyên vật liệu"],
	["Xuất mẫu", "Danh sách phiếu xuất mẫu kèm lý do, diễn giải, người nhận"],
	["QUÀ TẶNG", "Bán hàng cho khách QUÀ TẶNG"],
	["CÀ PHÊ BẢO MINH", "Bán hàng cho khách CÀ PHÊ BẢO MINH"],
	["TMĐT - Shopee", "Bán hàng cho khách TMĐT - Shopee"],
	["Tài xế", "Bán hàng cho nhóm khách Tài xế"],
	["PHÒNG KINH DOANH - CHALLENGE", "Bán hàng cho PHÒNG KINH DOANH"],
	["Sampling", "Đơn có ghi chú SAMPLING"],
	["Đại lý-NPP", "Cộng số lượng khách thuộc nhóm Đại lý/NPP (trừ Sampling)"],
	["KHO TRUNG TÂM - CÀ PHÊ BẢO MINH", "Bán hàng cho KHO TRUNG TÂM"],
	["Khách lẻ", "Bán hàng cho khách Khách lẻ"],
	["Xuất hủy", "Phiếu xuất lý do hết date / bể vỡ / hủy"],
];

export default function MonthlySummaryReport() {
	const [month, setMonth] = useState(previousMonth());
	const [exporting, setExporting] = useState(false);
	const [downloading, setDownloading] = useState<string | null>(null);
	const [cleaning, setCleaning] = useState(false);
	const files = useQuery({
		queryKey: ["monthly-summary-files"],
		queryFn: () =>
			apiV1<GeneratedFile[]>("/api/v1/reports/monthly-summary/files"),
		staleTime: 10_000,
	});
	const generatedFiles = files.data?.data || [];
	const sortedFiles = useMemo(
		() => [...generatedFiles].sort((a, b) => b.modifiedAt.localeCompare(a.modifiedAt)),
		[generatedFiles],
	);
	const pagination = useClientPagination(sortedFiles);

	const onExport = async () => {
		setExporting(true);
		try {
			await downloadV1(
				`/api/v1/reports/monthly-summary/export?month=${encodeURIComponent(month)}`,
				`Bao_cao_tong_hop_${monthLabel(month)}.xlsx`,
			);
			toast.success(`Đã tạo báo cáo ${monthLabel(month)}`);
			void files.refetch();
		} catch (error) {
			toast.error((error as Error).message);
		} finally {
			setExporting(false);
		}
	};

	const onDownload = async (file: GeneratedFile) => {
		setDownloading(file.name);
		try {
			await downloadV1(
				`/api/v1/reports/monthly-summary/files/${encodeURIComponent(file.name)}`,
				file.name,
			);
		} catch (error) {
			toast.error((error as Error).message);
		} finally {
			setDownloading(null);
		}
	};

	const onCleanup = async () => {
		const ok = await confirm({
			title: "Dọn file báo cáo cũ",
			message:
				"Hệ thống sẽ xóa các file ngoài thời gian lưu giữ (mặc định 12 tháng gần nhất, tối đa 24 file). Tiếp tục?",
			tone: "danger",
			confirmText: "Dọn file",
		});
		if (!ok) return;
		setCleaning(true);
		try {
			const response = await apiV1<CleanupResult>(
				"/api/v1/reports/monthly-summary/cleanup",
				{ method: "POST" },
			);
			toast.success(
				`Đã xóa ${response.data.deleted.length} file cũ, còn ${response.data.kept} file`,
			);
			void files.refetch();
		} catch (error) {
			toast.error((error as Error).message);
		} finally {
			setCleaning(false);
		}
	};

	return (
		<ReportShell
			title="Báo cáo tổng hợp tháng"
			description="Xuất file Excel 14 sheet theo mẫu báo cáo tổng hợp tháng"
			actions={
				<ExportButton
					onClick={() => {
						if (exporting) return;
						void onExport();
					}}
				/>
			}
		>
			<FilterBar>
				<label>
					Tháng báo cáo
					<MonthPicker value={month} onChange={setMonth} />
				</label>
				<div className="flex items-end gap-2">
					<button
						type="button"
						className="erp-btn erp-btn-primary"
						onClick={() => void onExport()}
						disabled={exporting}
					>
						{exporting ? (
							<Loader2 className="animate-spin" size={16} />
						) : (
							<FileSpreadsheet size={16} />
						)}
						{exporting ? "Đang tạo file…" : `Xuất Excel ${monthLabel(month)}`}
					</button>
				</div>
			</FilterBar>

			<div className="erp-card p-4 text-[12.5px] text-slate-600">
				<p className="font-semibold text-slate-800">File xuất gồm 14 sheet:</p>
				<div className="mt-2 grid gap-1.5 md:grid-cols-2">
					{sheetDescriptions.map(([sheet, description]) => (
						<div key={sheet} className="flex gap-2">
							<span className="min-w-[110px] font-semibold text-[#1b2559]">{sheet}</span>
							<span className="text-slate-500">{description}</span>
						</div>
					))}
				</div>
				<p className="mt-2 text-[11.5px] text-slate-400">
					Giá vốn ưu tiên lấy từ bảng tính giá thành đã chốt gần nhất; nếu chưa
					có thì lấy đơn giá nhập gần nhất. Giá bán lấy từ bảng giá gán cho
					nhóm khách hàng. Đơn có ghi chú SAMPLING được tách khỏi NPP.
					Cuối sheet XNT Kho TP có khối đối chiếu số lượng xuất kho với các
					sheet kênh và số lượng xuất lắp ráp.
				</p>
			</div>

			<ReportCard
				title="File đã tạo tự động"
				description="Hệ thống tự tạo báo cáo tháng trước vào đầu mỗi tháng (nếu server đang chạy)."
			>
				<div className="mb-3 flex flex-wrap items-center justify-between gap-2">
					<p className="text-[11.5px] text-slate-500">
						Mặc định giữ 12 tháng gần nhất, tối đa 24 file. File cũ hơn sẽ bị
						xóa khi scheduler chạy hoặc khi bấm “Dọn file cũ”.
					</p>
					<div className="flex items-center gap-2">
						<button
							type="button"
							className="erp-btn erp-btn-danger"
							onClick={() => void onCleanup()}
							disabled={cleaning || !sortedFiles.length}
						>
							{cleaning ? (
								<Loader2 className="animate-spin" size={15} />
							) : (
								<Trash2 size={15} />
							)}
							{cleaning ? "Đang dọn…" : "Dọn file cũ"}
						</button>
						<button
							type="button"
							className="erp-btn"
							onClick={() => void files.refetch()}
							disabled={files.isFetching}
						>
							{files.isFetching ? (
								<Loader2 className="animate-spin" size={15} />
							) : (
								<RefreshCw size={15} />
							)}
							Làm mới
						</button>
					</div>
				</div>
				<div className="overflow-x-auto">
					<table className="erp-table">
						<thead>
							<tr>
								<th>Tên file</th>
								<th className="text-right">Dung lượng</th>
								<th>Thời điểm tạo</th>
								<th className="text-right">Tải</th>
							</tr>
						</thead>
						<TableState
							colSpan={4}
							loading={files.isLoading}
							error={files.isError ? (files.error as Error).message : null}
							empty={!sortedFiles.length}
						>
							{pagination.pagedRows.map(file => (
								<tr key={file.name}>
									<td className="font-mono text-[12px]">{file.name}</td>
									<td className="text-right">{formatBytes(file.sizeBytes)}</td>
									<td>{new Date(file.modifiedAt).toLocaleString("vi-VN")}</td>
									<td className="text-right">
										<button
											type="button"
											className="erp-btn erp-btn-sm"
											onClick={() => void onDownload(file)}
											disabled={downloading === file.name}
										>
											{downloading === file.name ? (
												<Loader2 className="animate-spin" size={14} />
											) : (
												<Download size={14} />
											)}
											Tải
										</button>
									</td>
								</tr>
							))}
						</TableState>
					</table>
				</div>
				<TablePagination total={sortedFiles.length} page={pagination.page} pageSize={pagination.pageSize} onPageChange={pagination.setPage} onPageSizeChange={pagination.setPageSize} itemLabel="dòng" />
			</ReportCard>
		</ReportShell>
	);
}
