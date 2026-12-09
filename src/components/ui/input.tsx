import React, { useState } from "react";
import {
	Calendar,
	Check,
	Eye,
	EyeOff,
	Search,
	UploadCloud,
} from "lucide-react";
import { cn } from "../../lib/utils";

export const inputClass =
	"h-10 w-full rounded-[8px] border border-[#e0e5f2] bg-white px-3.5 text-[13.5px] text-[#2b3674] outline-none transition placeholder:text-[#a3aed0] hover:border-[#d0d5dd] focus:border-[#3b82f6] disabled:cursor-not-allowed disabled:bg-[#f4f7fe] disabled:text-[#a3aed0]";

export const inputErrorClass = "border-[#f04438] focus:border-[#f04438]";
export const inputSuccessClass = "border-[#12b76a] focus:border-[#12b76a]";

export function Field({
	className,
	children,
	...props
}: React.HTMLAttributes<HTMLDivElement>) {
	return (
		<div className={cn("space-y-1.5", className)} {...props}>
			{children}
		</div>
	);
}

export function FieldLabel({
	className,
	required,
	children,
	...props
}: React.LabelHTMLAttributes<HTMLLabelElement> & { required?: boolean }) {
	return (
		<label
			className={cn("block text-sm font-medium text-[#2b3674]", className)}
			{...props}
		>
			{children}
			{/* {required && <span className="ml-1 text-[#f04438]">*</span>} */}
		</label>
	);
}

export function FieldHint({
	className,
	...props
}: React.HTMLAttributes<HTMLParagraphElement>) {
	return <p className={cn("text-xs text-[#a3aed0]", className)} {...props} />;
}

export function FieldError({
	className,
	...props
}: React.HTMLAttributes<HTMLParagraphElement>) {
	return (
		<p
			className={cn("text-xs font-medium text-[#d92d20]", className)}
			{...props}
		/>
	);
}

export function Input({
	className,
	...props
}: React.InputHTMLAttributes<HTMLInputElement>) {
	return <input className={cn(inputClass, className)} {...props} />;
}

export function Select({
	className,
	children,
	...props
}: React.SelectHTMLAttributes<HTMLSelectElement>) {
	return (
		<select
			className={cn(inputClass, "cursor-pointer pr-10", className)}
			{...props}
		>
			{children}
		</select>
	);
}

export function Textarea({
	className,
	...props
}: React.TextareaHTMLAttributes<HTMLTextAreaElement>) {
	return (
		<textarea
			className={cn(inputClass, "h-auto min-h-[96px] py-3", className)}
			{...props}
		/>
	);
}

export function SearchInput({
	className,
	...props
}: React.InputHTMLAttributes<HTMLInputElement>) {
	return (
		<div className="relative">
			<Search
				size={17}
				className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-[#a3aed0]"
			/>
			<input className={cn(inputClass, "pl-10", className)} {...props} />
		</div>
	);
}

export function InputGroup({
	className,
	prefix,
	suffix,
	children,
	...props
}: React.InputHTMLAttributes<HTMLInputElement> & {
	prefix?: React.ReactNode;
	suffix?: React.ReactNode;
}) {
	return (
		<div
			className={cn(
				"flex items-center overflow-hidden rounded-[10px] border border-[#e0e5f2] bg-white transition hover:border-[#d0d5dd] focus-within:border-[#3b82f6]",
				className,
			)}
		>
			{prefix && (
				<span className="flex shrink-0 items-center pl-3.5 pr-1 text-[13.5px] font-medium text-[#707eae]">
					{prefix}
				</span>
			)}
			<input
				className="h-10 w-full bg-transparent px-3 text-[13.5px] text-[#2b3674] outline-none placeholder:text-[#a3aed0]"
				{...props}
			>
				{children}
			</input>
			{suffix && (
				<span className="flex shrink-0 items-center pl-1 pr-3.5 text-[13.5px] font-medium text-[#707eae]">
					{suffix}
				</span>
			)}
		</div>
	);
}

export function PasswordInput({
	className,
	icon,
	...props
}: React.InputHTMLAttributes<HTMLInputElement> & { icon?: React.ReactNode }) {
	const [show, setShow] = useState(false);
	return (
		<div className="relative">
			{icon && (
				<span className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-[#a3aed0]">
					{icon}
				</span>
			)}
			<input
				type={show ? "text" : "password"}
				className={cn(
					inputClass,
					icon ? "pl-10" : undefined,
					"pr-11",
					className,
				)}
				{...props}
			/>
			<button
				type="button"
				onClick={() => setShow(current => !current)}
				className="absolute right-3 top-1/2 -translate-y-1/2 rounded p-1 text-[#a3aed0] hover:bg-[#eef2fb] hover:text-[#2b3674]"
				title={show ? "Ẩn mật khẩu" : "Hiện mật khẩu"}
			>
				{show ? <EyeOff size={17} /> : <Eye size={17} />}
			</button>
		</div>
	);
}

export function DateInput({
	className,
	...props
}: React.InputHTMLAttributes<HTMLInputElement>) {
	return (
		<div className="relative">
			<input
				type="date"
				className={cn(inputClass, "pr-10", className)}
				{...props}
			/>
			<Calendar
				size={17}
				className="pointer-events-none absolute right-3.5 top-1/2 -translate-y-1/2 text-[#a3aed0]"
			/>
		</div>
	);
}

export function FileInput({
	className,
	accept = ".xlsx,.xls,.csv,.pdf,.png,.jpg,.jpeg",
	hint = "Kéo thả hoặc bấm để chọn tệp",
	...props
}: React.InputHTMLAttributes<HTMLInputElement> & { hint?: string }) {
	return (
		<label
			className={cn(
				"flex cursor-pointer flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-[#e0e5f2] bg-[#fcfcfd] px-6 py-8 text-center transition hover:border-[#3b82f6] hover:bg-[#eff6ff]/40",
				className,
			)}
		>
			<span className="flex h-11 w-11 items-center justify-center rounded-full bg-[#eff6ff] text-[#3b82f6]">
				<UploadCloud size={20} />
			</span>
			<span className="text-sm font-medium text-[#2b3674]">{hint}</span>
			<span className="text-xs text-[#a3aed0]">{accept}</span>
			<input type="file" accept={accept} className="hidden" {...props} />
		</label>
	);
}

export function Checkbox({
	className,
	label,
	...props
}: React.InputHTMLAttributes<HTMLInputElement> & { label?: React.ReactNode }) {
	return (
		<label className="inline-flex cursor-pointer items-center gap-2.5 text-sm text-[#2b3674]">
			<input
				type="checkbox"
				className={cn(
					"h-[18px] w-[18px] cursor-pointer appearance-none rounded-[5px] border border-[#e0e5f2] bg-white transition checked:border-[#3b82f6] checked:bg-[#3b82f6] checked:bg-[url('data:image/svg+xml;utf8,<svg xmlns=%27http://www.w3.org/2000/svg%27 viewBox=%270 0 20 20%27 fill=%27none%27><path d=%27M13.5 6.5 8.75 11.25 6.5 9%27 stroke=%27white%27 stroke-width=%272%27 stroke-linecap=%27round%27 stroke-linejoin=%27round%27/></svg>')] checked:bg-center checked:bg-no-repeat disabled:cursor-not-allowed disabled:bg-[#eef2fb]",
					className,
				)}
				{...props}
			/>
			{label}
		</label>
	);
}

export function Radio({
	className,
	label,
	...props
}: React.InputHTMLAttributes<HTMLInputElement> & { label?: React.ReactNode }) {
	return (
		<label className="inline-flex cursor-pointer items-center gap-2.5 text-sm text-[#2b3674]">
			<input
				type="radio"
				className={cn(
					"h-[18px] w-[18px] cursor-pointer appearance-none rounded-full border border-[#e0e5f2] bg-white transition checked:border-[5px] checked:border-[#3b82f6] disabled:cursor-not-allowed disabled:bg-[#eef2fb]",
					className,
				)}
				{...props}
			/>
			{label}
		</label>
	);
}

export function Toggle({
	checked,
	onChange,
	label,
}: {
	checked: boolean;
	onChange: (value: boolean) => void;
	label?: React.ReactNode;
}) {
	return (
		<label className="inline-flex cursor-pointer items-center gap-2.5 text-sm text-[#2b3674]">
			<button
				type="button"
				role="switch"
				aria-checked={checked}
				onClick={() => onChange(!checked)}
				className={cn(
					"relative h-7 w-12 rounded-full border-2 transition-colors",
					checked
						? "border-[#3b82f6] bg-[#3b82f6]"
						: "border-[#eef2fb] bg-[#f2f4f7]",
				)}
			>
				<span
					className={cn(
						"absolute top-0.5 flex h-5 w-5 items-center justify-center rounded-full bg-white shadow-sm transition-all",
						checked ? "left-[24px]" : "left-0.5",
					)}
				>
					{checked && (
						<Check size={12} strokeWidth={3} className="text-[#3b82f6]" />
					)}
				</span>
			</button>
			{label}
		</label>
	);
}
