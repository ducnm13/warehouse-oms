import React from "react";
import { cn } from "../../lib/utils";

type Variant = "primary" | "outline" | "ghost" | "danger";
type Size = "sm" | "md";

interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: Variant;
  size?: Size;
}

const variants: Record<Variant, string> = {
  primary: "bg-[#3b82f6] border-[#3b82f6] text-white hover:bg-[#2563eb] hover:border-[#2563eb] shadow-[0_2px_6px_rgba(59,130,246,0.22)]",
  outline: "bg-white border-[#e0e5f2] text-[#2b3674] hover:bg-[#f9fafb] hover:border-[#d0d5dd] shadow-none",
  ghost: "bg-transparent border-transparent text-[#707eae] hover:bg-[#f2f4f7] hover:text-[#1b2559] shadow-none",
  danger: "bg-white border-[#fecdca] text-[#d92d20] hover:bg-[#fef3f2] shadow-none",
};

const sizes: Record<Size, string> = {
  sm: "min-h-[34px] px-3 text-[12.5px] rounded-lg",
  md: "min-h-[40px] px-4 text-[13.5px] rounded-lg",
};

export default function Button({ variant = "outline", size = "md", className, type = "button", ...props }: ButtonProps) {
  return (
    <button
      type={type}
      className={cn(
        "inline-flex items-center justify-center gap-1.5 border font-semibold transition-all active:scale-[.98] disabled:cursor-not-allowed disabled:opacity-50",
        variants[variant],
        sizes[size],
        className,
      )}
      {...props}
    />
  );
}
