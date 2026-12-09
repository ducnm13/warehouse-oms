import { TrendingDown, TrendingUp } from "lucide-react";
import { formatNumber } from "../lib/utils";

const TONE_COLORS: Record<string, string> = {
	emerald: "#12b76a",
	red: "#f04438",
	blue: "#3b82f6",
	amber: "#f59e0b",
	violet: "#7c3aed",
	cyan: "#06b6d4",
	gray: "#98a2b3",
};

function MiniBars({ series, tone }: { series: number[]; tone: string }) {
	const values = series.slice(-9);
	if (!values.length) return null;
	const max = Math.max(...values.map(value => Math.abs(value)), 1);
	const color = TONE_COLORS[tone] || TONE_COLORS.gray;
	return (
		<div className="erp-kpi-bars" aria-hidden="true">
			{values.map((value, index) => (
				<span
					key={index}
					style={{
						height: `${Math.max(10, (Math.abs(value) / max) * 100)}%`,
						backgroundColor: color,
					}}
				/>
			))}
		</div>
	);
}

export interface KpiCardProps {
	label: string;
	value: number;
	previousValue?: number | null;
	series?: number[];
	tone?: keyof typeof TONE_COLORS;
	goodWhen?: "up" | "down";
	unit?: string;
}

export default function KpiCard({
	label,
	value,
	previousValue,
	series = [],
	tone = "blue",
	goodWhen = "up",
	unit = "₫",
}: KpiCardProps) {
	const delta =
		previousValue !== null &&
		previousValue !== undefined &&
		previousValue !== 0
			? ((value - previousValue) / Math.abs(previousValue)) * 100
			: null;
	const up = delta !== null && delta >= 0;
	const positive =
		delta !== null &&
		((up && goodWhen === "up") || (!up && goodWhen === "down"));

	return (
		<div className="erp-stat erp-kpi">
			<div className="erp-kpi-head">
				<span className="erp-kpi-label">{label}</span>
				{delta !== null && (
					<span
						className={`erp-kpi-change ${
							positive ? "positive" : "negative"
						}`}
					>
						{up ? <TrendingUp size={13} /> : <TrendingDown size={13} />}
						{up ? "+" : ""}
						{delta.toFixed(2)}%
					</span>
				)}
			</div>
			<strong>
				{formatNumber(value)} <span className="erp-kpi-unit">{unit}</span>
			</strong>
			<div className="erp-kpi-bottom">
				<span className="erp-kpi-desc">
					{delta === null ? "Số dư hiện tại" : "So với tháng trước"}
				</span>
				<MiniBars series={series} tone={tone} />
			</div>
		</div>
	);
}
