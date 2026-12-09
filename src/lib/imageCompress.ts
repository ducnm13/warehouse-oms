/**
 * Nén ảnh dán từ clipboard trước khi gửi chat.
 * - Giới hạn cạnh dài 1280px (đủ đọc chữ trong ảnh chụp màn hình).
 * - Ưu tiên WebP, hạ dần chất lượng nếu chuỗi base64 vẫn lớn.
 * - Trả về data URL để gửi lên server.
 */
const MAX_EDGE = 1280;
const MAX_DATA_URL_LENGTH = 900_000; // ~675KB nhị phân

export async function compressImageForChat(file: Blob): Promise<string> {
	const bitmap = await createImageBitmap(file);
	try {
		const scale = Math.min(
			1,
			MAX_EDGE / Math.max(bitmap.width || 1, bitmap.height || 1),
		);
		const width = Math.max(1, Math.round(bitmap.width * scale));
		const height = Math.max(1, Math.round(bitmap.height * scale));
		const canvas = document.createElement("canvas");
		canvas.width = width;
		canvas.height = height;
		const ctx = canvas.getContext("2d");
		if (!ctx) throw new Error("Không xử lý được ảnh");
		ctx.drawImage(bitmap, 0, 0, width, height);

		let quality = 0.65;
		let dataUrl = canvas.toDataURL("image/webp", quality);
		// Trình duyệt không hỗ trợ WebP: dùng JPEG. Nền trắng để ảnh trong suốt
		// không bị đen.
		if (!dataUrl.startsWith("data:image/webp")) {
			ctx.fillStyle = "#fff";
			ctx.fillRect(0, 0, width, height);
			ctx.drawImage(bitmap, 0, 0, width, height);
			dataUrl = canvas.toDataURL("image/jpeg", quality);
		}
		while (dataUrl.length > MAX_DATA_URL_LENGTH && quality > 0.36) {
			quality -= 0.08;
			dataUrl =
				canvas.toDataURL(
					dataUrl.startsWith("data:image/webp") ? "image/webp" : "image/jpeg",
					quality,
				);
		}
		return dataUrl;
	} finally {
		bitmap.close?.();
	}
}
