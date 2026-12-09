import { useQuery } from "@tanstack/react-query";
import { apiV1 } from "../lib/apiV1";

export const devToolsAccessQueryKey = ["devtools-access"];

/**
 * Kiểm tra tài khoản hiện tại có nằm trong danh sách được phép dùng Dev Tools.
 * Dùng chung cho sidebar và logic bỏ qua chế độ bảo trì.
 */
export function useDevToolsAccess(enabled: boolean) {
	return useQuery({
		queryKey: devToolsAccessQueryKey,
		queryFn: () => apiV1<{ allowed: boolean }>("/api/v1/devtools/access"),
		enabled,
		staleTime: 5 * 60_000,
		retry: false,
	});
}
