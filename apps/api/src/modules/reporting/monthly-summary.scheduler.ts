import { promises as fs } from "node:fs";
import path from "node:path";
import {
	MONTHLY_REPORT_DIR,
	cleanupMonthlyReports,
	getPreviousReportMonth,
	saveMonthlyReport,
} from "./monthly-summary.builder";

const CHECK_INTERVAL_MS = 6 * 60 * 60 * 1000;
let timer: NodeJS.Timeout | null = null;

const reportFileName = (month: string) => {
	const [year, monthNumber] = month.split("-");
	return `Bao_cao_tong_hop_T${monthNumber}.${year}.xlsx`;
};

async function ensurePreviousMonthReport() {
	const month = getPreviousReportMonth();
	const filePath = path.join(MONTHLY_REPORT_DIR, reportFileName(month));
	try {
		await fs.access(filePath);
		return;
	} catch {
		// Chưa có file của tháng trước, tạo mới.
	}
	const report = await saveMonthlyReport(month);
	console.log(`[monthly-report] Đã tạo ${report.path}`);
}

export function startMonthlySummaryScheduler() {
	if (timer) return;
	if (process.env.MONTHLY_REPORT_ENABLED === "false") {
		console.log("[monthly-report] scheduler disabled by MONTHLY_REPORT_ENABLED=false");
		return;
	}
	const run = () => {
		void ensurePreviousMonthReport()
			.then(() => cleanupMonthlyReports())
			.then(result => {
				if (result.deleted.length) {
					console.log(
						`[monthly-report] Đã dọn ${result.deleted.length} file cũ, còn ${result.kept} file ` +
							`(giữ ${result.retentionMonths} tháng / tối đa ${result.maxFiles} file).`,
					);
				}
			})
			.catch((error: any) => {
				console.error("[monthly-report] error:", error?.message || error);
			});
	};
	run();
	timer = setInterval(run, CHECK_INTERVAL_MS);
	timer.unref?.();
}
