import React, {
	useEffect,
	useLayoutEffect,
	useRef,
	useState,
} from "react";
import { createPortal } from "react-dom";
import { ChevronDown } from "lucide-react";

type ComboboxOption = {
	value: string;
	label: React.ReactNode;
	text: string;
	disabled?: boolean;
};

const nodeText = (node: React.ReactNode): string => {
	if (node === null || node === undefined || typeof node === "boolean") return "";
	if (typeof node === "string" || typeof node === "number") return String(node);
	if (Array.isArray(node)) return node.map(nodeText).join("");
	if (React.isValidElement(node)) {
		if (node.type === React.Fragment) return nodeText((node.props as any).children);
		return nodeText((node.props as any).children);
	}
	return "";
};

const collectOptions = (
	children: React.ReactNode,
	out: ComboboxOption[] = [],
): ComboboxOption[] => {
	React.Children.forEach(children, child => {
		if (!React.isValidElement(child)) return;
		if (child.type === React.Fragment) {
			collectOptions((child.props as any).children, out);
			return;
		}
		if (child.type === "option") {
			const props = child.props as any;
			const text = nodeText(props.children);
			const value =
				props.value !== undefined && props.value !== null
					? String(props.value)
					: text;
			out.push({
				value,
				label: props.children,
				text,
				disabled: Boolean(props.disabled),
			});
			return;
		}
		if (child.type === "optgroup") {
			collectOptions((child.props as any).children, out);
		}
	});
	return out;
};

export interface ComboboxProps
	extends Omit<React.SelectHTMLAttributes<HTMLSelectElement>, "multiple"> {
	placeholder?: string;
}

export default function Combobox({
	children,
	className = "",
	value,
	defaultValue,
	onChange,
	onBlur,
	disabled,
	placeholder,
	name,
	id,
	style,
	required,
	...rest
}: ComboboxProps) {
	const options = collectOptions(children);
	const controlled = value !== undefined;
	const [innerValue, setInnerValue] = useState(() =>
		controlled
			? String(value ?? "")
			: defaultValue !== undefined
				? String(defaultValue)
				: options[0]?.value ?? "",
	);
	const currentValue = controlled ? String(value ?? "") : innerValue;
	const selected = options.find(option => option.value === currentValue);
	const triggerLabel =
		selected?.label ??
		placeholder ??
		options[0]?.label ??
		(currentValue || "Chọn...");

	const [open, setOpen] = useState(false);
	const [position, setPosition] = useState<{
		top?: number;
		bottom?: number;
		left: number;
		width: number;
	} | null>(null);
	const triggerRef = useRef<HTMLButtonElement>(null);
	const menuRef = useRef<HTMLDivElement>(null);

	const updatePosition = () => {
		const trigger = triggerRef.current;
		if (!trigger) return;
		const rect = trigger.getBoundingClientRect();
		if (rect.width <= 0 || rect.height <= 0) {
			setOpen(false);
			return;
		}
		const menuHeight = Math.min(
			menuRef.current?.offsetHeight || options.length * 38 + 12,
			300,
		);
		const spaceBelow = window.innerHeight - rect.bottom;
		const placeAbove = spaceBelow < menuHeight + 10 && rect.top > menuHeight + 10;
		// Không để dropdown rộng theo trigger full-width (toolbar/form kéo dài)
		// và luôn nằm trong viewport.
		const width = Math.min(
			Math.max(rect.width, 180),
			460,
			Math.max(160, window.innerWidth - 16),
		);
		const left = Math.min(
			Math.max(8, rect.left),
			Math.max(8, window.innerWidth - width - 8),
		);
		setPosition(
			placeAbove
				? {
						bottom: window.innerHeight - rect.top + 6,
						left,
						width,
					}
				: {
						top: rect.bottom + 6,
						left,
						width,
					},
		);
	};

	useLayoutEffect(() => {
		if (open) updatePosition();
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [open]);

	useEffect(() => {
		if (!open) return;
		const onPointerDown = (event: PointerEvent) => {
			if (triggerRef.current?.contains(event.target as Node)) return;
			if (menuRef.current?.contains(event.target as Node)) return;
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

	const emitChange = (nextValue: string) => {
		if (!controlled) setInnerValue(nextValue);
		onChange?.({
			target: { value: nextValue, name },
			currentTarget: { value: nextValue, name },
		} as unknown as React.ChangeEvent<HTMLSelectElement>);
	};

	const closeMenu = () => {
		setOpen(false);
		onBlur?.({
			target: { value: currentValue, name },
			currentTarget: { value: currentValue, name },
		} as unknown as React.FocusEvent<HTMLSelectElement>);
	};

	return (
		<div className="relative w-full">
			<button
				ref={triggerRef}
				type="button"
				id={id}
				disabled={disabled}
				title={rest.title}
				aria-label={rest["aria-label"]}
				aria-haspopup="listbox"
				aria-expanded={open}
				aria-required={required}
				onClick={() => setOpen(current => !current)}
				style={style}
				className={`erp-combobox-trigger ${className}`.trim()}
			>
				<span className="min-w-0 flex-1 truncate text-left">
					{triggerLabel}
				</span>
				<ChevronDown
					size={15}
					className={`shrink-0 text-[#98a2b3] transition-transform ${
						open ? "rotate-180" : ""
					}`}
				/>
			</button>

			{open &&
				position &&
				createPortal(
					<div
						ref={menuRef}
						role="listbox"
						aria-label={rest["aria-label"]}
						style={{
							top: position.top,
							bottom: position.bottom,
							left: position.left,
							width: position.width,
						}}
						className="fixed z-[9999] max-h-[300px] overflow-y-auto rounded-lg border border-[#e0e5f2] bg-white py-1 shadow-[0_18px_40px_rgba(27,37,89,0.16)]"
					>
						{options.map((option, index) => {
							const active = option.value === currentValue;
							return (
								<button
									key={`${option.value}-${index}`}
									type="button"
									role="option"
									aria-selected={active}
									disabled={option.disabled}
									onClick={() => {
										if (option.disabled) return;
										emitChange(option.value);
										closeMenu();
									}}
									className={`flex w-full items-center px-3.5 py-2.5 text-left text-[13.5px] transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${
										active
											? "bg-[#eff6ff] font-semibold text-[#2563eb]"
											: "text-[#2b3674] hover:bg-[#f7f9fe]"
									}`}
								>
									<span className="truncate">{option.label}</span>
								</button>
							);
						})}
					</div>,
					document.body,
				)}
		</div>
	);
}
