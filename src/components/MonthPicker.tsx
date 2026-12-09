import React, {
	useEffect,
	useLayoutEffect,
	useRef,
	useState,
} from "react";
import { createPortal } from "react-dom";
import {
	CalendarDays,
	ChevronDown,
	ChevronLeft,
	ChevronRight,
} from "lucide-react";

const MONTH_LABELS = [
	"Th1",
	"Th2",
	"Th3",
	"Th4",
	"Th5",
	"Th6",
	"Th7",
	"Th8",
	"Th9",
	"Th10",
	"Th11",
	"Th12",
];

const pad = (value: number) => String(value).padStart(2, "0");

const parseMonth = (value?: string) => {
	const match = /^(\d{4})-(\d{2})$/.exec(value || "");
	if (!match) return null;
	const year = Number(match[1]);
	const month = Number(match[2]) - 1;
	if (month < 0 || month > 11) return null;
	return { year, month };
};

export interface MonthPickerProps {
	value?: string;
	onChange: (value: string) => void;
	placeholder?: string;
	className?: string;
	disabled?: boolean;
	align?: "left" | "right";
}

export default function MonthPicker({
	value,
	onChange,
	placeholder = "Chọn tháng",
	className = "",
	disabled = false,
	align = "left",
}: MonthPickerProps) {
	const selected = parseMonth(value);
	const [open, setOpen] = useState(false);
	const [viewYear, setViewYear] = useState(
		() => selected?.year || new Date().getFullYear(),
	);
	const [position, setPosition] = useState<{
		top?: number;
		bottom?: number;
		left: number;
	} | null>(null);
	const wrapRef = useRef<HTMLDivElement>(null);
	const triggerRef = useRef<HTMLButtonElement>(null);
	const popRef = useRef<HTMLDivElement>(null);

	useEffect(() => {
		if (open && selected) setViewYear(selected.year);
	}, [open, selected?.year]);

	const updatePosition = () => {
		const trigger = triggerRef.current;
		if (!trigger) return;
		const rect = trigger.getBoundingClientRect();
		const width = 280;
		const height = popRef.current?.offsetHeight || 300;
		const spaceBelow = window.innerHeight - rect.bottom;
		const placeAbove = spaceBelow < height + 12 && rect.top > height + 12;
		const left =
			align === "right"
				? Math.max(8, rect.right - width)
				: Math.min(rect.left, Math.max(8, window.innerWidth - width - 8));
		setPosition(
			placeAbove
				? { bottom: window.innerHeight - rect.top + 8, left }
				: {
						top: Math.min(
							rect.bottom + 8,
							Math.max(8, window.innerHeight - height - 8),
						),
						left,
					},
		);
	};

	useLayoutEffect(() => {
		if (open) updatePosition();
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [open]);

	useLayoutEffect(() => {
		if (open && popRef.current) updatePosition();
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [open, position?.top, position?.bottom, position?.left]);

	useEffect(() => {
		if (!open) return;
		const onPointerDown = (event: PointerEvent) => {
			if (wrapRef.current?.contains(event.target as Node)) return;
			if (popRef.current?.contains(event.target as Node)) return;
			setOpen(false);
		};
		const onKeyDown = (event: KeyboardEvent) => {
			if (event.key === "Escape") {
				setOpen(false);
				triggerRef.current?.focus();
			}
		};
		const onScroll = () => updatePosition();
		document.addEventListener("pointerdown", onPointerDown);
		document.addEventListener("keydown", onKeyDown);
		window.addEventListener("scroll", onScroll, true);
		window.addEventListener("resize", onScroll);
		return () => {
			document.removeEventListener("pointerdown", onPointerDown);
			document.removeEventListener("keydown", onKeyDown);
			window.removeEventListener("scroll", onScroll, true);
			window.removeEventListener("resize", onScroll);
		};
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [open]);

	const label = selected
		? `Thg ${selected.month + 1}, ${selected.year}`
		: placeholder;

	return (
		<div ref={wrapRef} className={`relative ${className}`.trim()}>
			<button
				ref={triggerRef}
				type="button"
				disabled={disabled}
				onClick={() => setOpen(current => !current)}
				className="inline-flex h-10 w-full min-w-[168px] items-center gap-2 rounded-[8px] border border-[#e0e5f2] bg-white px-3 text-[13.5px] font-semibold text-[#2b3674] transition-colors hover:border-[#a3aed0] focus:border-[#3b82f6] focus:outline-none focus:ring-2 focus:ring-[#3b82f6]/15 disabled:cursor-not-allowed disabled:opacity-50"
				aria-haspopup="dialog"
				aria-expanded={open}
			>
				<CalendarDays size={16} className="shrink-0 text-[#707eae]" />
				<span className="flex-1 truncate text-left">{label}</span>
				<ChevronDown
					size={15}
					className={`shrink-0 text-[#a3aed0] transition-transform ${
						open ? "rotate-180" : ""
					}`}
				/>
			</button>

			{open &&
				position &&
				createPortal(
					<div
						ref={popRef}
						role="dialog"
						aria-label="Chọn tháng"
						style={{
							top: position.top,
							bottom: position.bottom,
							left: position.left,
						}}
						className="fixed z-[9999] w-[280px] rounded-2xl border border-[#eef2fb] bg-white p-4 shadow-[0_20px_60px_rgba(27,37,89,0.18)]"
					>
						<div className="mb-3 flex items-center justify-between">
							<button
								type="button"
								onClick={() => setViewYear(year => year - 1)}
								className="flex h-8 w-8 items-center justify-center rounded-lg border border-[#e9edf7] text-[#4b5563] transition-colors hover:bg-[#f7f9fe] hover:text-[#1b2559]"
								aria-label="Năm trước"
							>
								<ChevronLeft size={15} />
							</button>
							<span className="text-[15px] font-bold text-[#1b2559]">
								{viewYear}
							</span>
							<button
								type="button"
								onClick={() => setViewYear(year => year + 1)}
								className="flex h-8 w-8 items-center justify-center rounded-lg border border-[#e9edf7] text-[#4b5563] transition-colors hover:bg-[#f7f9fe] hover:text-[#1b2559]"
								aria-label="Năm sau"
							>
								<ChevronRight size={15} />
							</button>
						</div>

						<div className="grid grid-cols-3 gap-1">
							{MONTH_LABELS.map((monthLabel, index) => {
								const active =
									selected?.year === viewYear && selected.month === index;
								return (
									<button
										key={monthLabel}
										type="button"
										onClick={() => {
											onChange(`${viewYear}-${pad(index + 1)}`);
											setOpen(false);
										}}
										className={`h-9 rounded-lg text-[13px] font-medium transition-colors ${
											active
												? "bg-[#eff6ff] font-semibold text-[#2563eb]"
												: "text-[#4b5563] hover:bg-[#f7f9fe] hover:text-[#1b2559]"
										}`}
									>
										{monthLabel}
									</button>
								);
							})}
						</div>
					</div>,
					document.body,
				)}
		</div>
	);
}
