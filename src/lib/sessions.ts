export interface LoginSession {
	id: string;
	ip: string | null;
	userAgent: string | null;
	createdAt: string;
	isCurrent?: boolean;
}

export const isMobileDevice = (userAgent: string | null | undefined) =>
	/mobile|android|iphone|ipad|ipod/i.test(userAgent || "");

export const deviceName = (userAgent: string | null | undefined) => {
	const value = userAgent || "";
	const browser = /edg\//i.test(value)
		? "Edge"
		: /opr\//i.test(value)
			? "Opera"
			: /chrome|crios/i.test(value)
				? "Chrome"
				: /firefox|fxios/i.test(value)
					? "Firefox"
					: /safari/i.test(value)
						? "Safari"
						: "Trình duyệt";
	const os = /windows/i.test(value)
		? "Windows"
		: /iphone|ipad|ipod/i.test(value)
			? "iOS"
			: /mac os x/i.test(value)
				? "macOS"
				: /android/i.test(value)
					? "Android"
					: /linux/i.test(value)
						? "Linux"
						: "Thiết bị";
	return `${browser} trên ${os}`;
};

export const formatSessionTime = (value: string) => {
	const date = new Date(value);
	if (Number.isNaN(date.getTime())) return "";
	return date.toLocaleString("vi-VN", {
		day: "2-digit",
		month: "2-digit",
		year: "numeric",
		hour: "2-digit",
		minute: "2-digit",
	});
};
