import "dotenv/config";
import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { prisma } from "../packages/database/src/index";
import { syncOrderMaterialsFromIssue } from "../apps/api/src/modules/production/production.service";

/**
 * Khôi phục định mức NVL đã bị ghi đè về BOM cho lệnh sản xuất.
 *
 * Nguồn khôi phục: phiếu xuất kho NVL đã POSTED và còn liên kết với lệnh.
 * Không ghi vào BOM chuẩn; chỉ cập nhật production_order_materials_v1 của lệnh.
 *
 * Xem trước:
 *   npx tsx scripts/restore-production-materials-from-issues.ts --month=2026-11
 *
 * Áp dụng:
 *   npx tsx scripts/restore-production-materials-from-issues.ts --month=2026-11 --apply --yes
 *
 * Tùy chọn:
 *   --month=YYYY-MM   Tháng của lệnh sản xuất (bắt buộc)
 *   --order=LSX...    Chỉ xử lý một mã lệnh
 *   --apply --yes     Ghi dữ liệu thật
 */

type CliOptions = {
	month: string;
	orderCode: string;
	apply: boolean;
	yes: boolean;
};

const args = process.argv.slice(2);
const valueOf = (name: string) => {
	const prefix = `--${name}=`;
	const hit = args.find(arg => arg.startsWith(prefix));
	return hit ? hit.slice(prefix.length) : undefined;
};
const has = (name: string) => args.includes(`--${name}`);

const options: CliOptions = {
	month: (valueOf("month") || "").trim(),
	orderCode: (valueOf("order") || "").trim(),
	apply: has("apply"),
	yes: has("yes"),
};

const monthRange = (month: string) => {
	const match = /^(\d{4})-(\d{2})$/.exec(month);
	if (!match) throw new Error("Tháng không hợp lệ. Định dạng đúng là YYYY-MM.");
	const year = Number(match[1]);
	const monthNumber = Number(match[2]);
	if (monthNumber < 1 || monthNumber > 12) throw new Error("Tháng không hợp lệ.");
	const pad = (value: number) => String(value).padStart(2, "0");
	const start = `${year}-${pad(monthNumber)}-01`;
	const next = new Date(Date.UTC(year, monthNumber, 1));
	return {
		start,
		next: `${next.getUTCFullYear()}-${pad(next.getUTCMonth() + 1)}-01`,
		label: `T${pad(monthNumber)}.${year}`,
	};
};

const ask = async (message: string) => {
	if (!process.stdin.isTTY) return false;
	const readline = await import("node:readline/promises");
	const rl = readline.createInterface({
		input: process.stdin,
		output: process.stdout,
	});
	const answer = await rl.question(message);
	rl.close();
	return /^(y|yes|c|co|có)$/i.test(answer.trim());
};

const round2 = (value: number) => Math.round(value * 100) / 100;
const n = (value: unknown) => {
	const num = Number(value || 0);
	return Number.isFinite(num) ? num : 0;
};

async function main() {
	if (!options.month) {
		console.log(
			"Thiếu --month=YYYY-MM. Ví dụ: npx tsx scripts/restore-production-materials-from-issues.ts --month=2026-11",
		);
		process.exit(1);
	}
	const range = monthRange(options.month);

	const orders = await prisma.productionorders.findMany({
		where: {
			sourceModule: "PRODUCTION_V1",
			order_date: { gte: range.start, lt: range.next },
			...(options.orderCode ? { code: options.orderCode } : {}),
		},
		include: {
			production_order_materials_v1: true,
			production_order_document_links_v1: true,
		},
		orderBy: [{ order_date: "asc" }, { id: "asc" }],
	});

	const plans: Array<{
		orderId: number;
		code: string | null;
		linkCode: string | null;
		issueId: number | null;
		issueStatus: string | null;
		current: Array<{ packagingId: number; quantity: number; totalValue: number }>;
		fromIssue: Array<{ packagingId: number; quantity: number; totalValue: number }>;
		canRestore: boolean;
		reason: string;
	}> = [];

	for (const order of orders) {
		const link = order.production_order_document_links_v1.find(
			item => item.linkType === "INVENTORY_ISSUE",
		);
		const current = order.production_order_materials_v1
			.map(material => ({
				packagingId: Number(material.packagingId),
				quantity: n(material.plannedQuantity),
				totalValue: n(material.totalValue),
			}))
			.sort((a, b) => a.packagingId - b.packagingId);

		if (!link) {
			plans.push({
				orderId: order.id,
				code: order.code,
				linkCode: null,
				issueId: null,
				issueStatus: null,
				current,
				fromIssue: [],
				canRestore: false,
				reason: "Lệnh chưa liên kết phiếu xuất kho",
			});
			continue;
		}

		const issue = await prisma.inventorytransactions.findUnique({
			where: { id: Number(link.linkedId) },
			include: { inventorytransactiondetails: true },
		});
		if (!issue) {
			plans.push({
				orderId: order.id,
				code: order.code,
				linkCode: link.linkedCode || String(link.linkedId),
				issueId: Number(link.linkedId),
				issueStatus: "NOT_FOUND",
				current,
				fromIssue: [],
				canRestore: false,
				reason: "Không tìm thấy phiếu xuất kho liên kết",
			});
			continue;
		}

		const fromIssue = issue.inventorytransactiondetails
			.filter(line => line.packagingId)
			.map(line => ({
				packagingId: Number(line.packagingId),
				quantity: n(line.quantity),
				totalValue: n(line.totalValue),
			}))
			.sort((a, b) => a.packagingId - b.packagingId);

		const cancelled = Boolean(issue.cancelledAt);
		const canRestore = issue.documentStatus === "POSTED" && !cancelled;
		plans.push({
			orderId: order.id,
			code: order.code,
			linkCode: issue.code || link.linkedCode || String(link.linkedId),
			issueId: issue.id,
			issueStatus: cancelled ? "CANCELLED" : issue.documentStatus,
			current,
			fromIssue,
			canRestore,
			reason: canRestore
				? "Có phiếu xuất kho POSTED"
				: "Phiếu xuất kho chưa POSTED hoặc đã hủy",
		});
	}

	console.log("\n=== KHÔI PHỤC ĐỊNH MỨC NVL TỪ PHIẾU XUẤT KHO ===");
	console.log(`Kỳ: ${range.label}`);
	console.log(`Số lệnh: ${plans.length}`);

	for (const plan of plans) {
		const currentQty = plan.current.reduce((sum, item) => sum + item.quantity, 0);
		const issueQty = plan.fromIssue.reduce((sum, item) => sum + item.quantity, 0);
		const currentValue = plan.current.reduce(
			(sum, item) => sum + item.totalValue,
			0,
		);
		const issueValue = plan.fromIssue.reduce(
			(sum, item) => sum + item.totalValue,
			0,
		);
		const differs =
			plan.current.length !== plan.fromIssue.length ||
			plan.current.some((item, index) => {
				const other = plan.fromIssue[index];
				return (
					!other ||
					item.packagingId !== other.packagingId ||
					Math.abs(item.quantity - other.quantity) > 0.0001 ||
					Math.abs(item.totalValue - other.totalValue) > 0.01
				);
			});
		console.log(
			[
				plan.code || `#${plan.orderId}`,
				plan.linkCode || "—",
				plan.issueStatus || "—",
				`NVL hiện tại: ${currentQty} / ${round2(currentValue)}`,
				`Phiếu xuất: ${issueQty} / ${round2(issueValue)}`,
				differs ? "LỆCH" : "khớp",
				plan.canRestore ? "" : `(${plan.reason})`,
			].join(" | "),
		);
	}

	const restorable = plans.filter(plan => plan.canRestore);
	console.log(
		`\nCó thể khôi phục: ${restorable.length}/${plans.length} lệnh (chỉ các lệnh có phiếu xuất kho POSTED).`,
	);

	if (!options.apply) {
		console.log("\nĐây là chạy thử. Thêm --apply --yes để ghi dữ liệu.");
		return;
	}
	if (!options.yes && !(await ask("Xác nhận khôi phục các lệnh trên? Gõ y để tiếp tục: "))) {
		console.log("Đã hủy.");
		return;
	}

	const backupDir = resolve(process.cwd(), "backups");
	mkdirSync(backupDir, { recursive: true });
	const stamp = new Date().toISOString().replace(/[:.]/g, "-");
	const backupPath = resolve(
		backupDir,
		`restore-production-materials-${options.month}-${stamp}.json`,
	);
	writeFileSync(
		backupPath,
		JSON.stringify(
			{ createdAt: new Date().toISOString(), options, plans },
			null,
			2,
		),
		"utf8",
	);
	console.log(`\nĐã sao lưu: ${backupPath}`);

	let restored = 0;
	for (const plan of restorable) {
		try {
			await prisma.$transaction(async tx => {
				await syncOrderMaterialsFromIssue(
					tx,
					Number(plan.issueId),
					Number(
						orders.find(order => order.id === plan.orderId)?.createdBy || 1,
					),
					new Date().toISOString(),
					{ markActual: true },
				);
			});
			restored += 1;
			console.log(`Đã khôi phục ${plan.code || plan.orderId}`);
		} catch (error) {
			console.error(
				`Lỗi khôi phục ${plan.code || plan.orderId}:`,
				error instanceof Error ? error.message : error,
			);
		}
	}
	console.log(`\nHoàn tất: ${restored}/${restorable.length} lệnh.`);
}

main()
	.catch(error => {
		console.error(error);
		process.exitCode = 1;
	})
	.finally(async () => {
		await prisma.$disconnect();
	});
