import { useEffect, useMemo, useState } from "react";

/**
 * Phân trang phía client cho các bảng tải toàn bộ dữ liệu về một lần.
 * Các bảng phân trang phía server chỉ cần dùng component TablePagination.
 */
export function useClientPagination<T>(rows: T[], initialPageSize = 10) {
	const [page, setPage] = useState(1);
	const [pageSize, setPageSize] = useState(initialPageSize);
	const totalPages = Math.max(1, Math.ceil(rows.length / pageSize));

	useEffect(() => {
		if (page > totalPages) setPage(totalPages);
	}, [page, totalPages]);

	const pagedRows = useMemo(() => {
		const start = (page - 1) * pageSize;
		return rows.slice(start, start + pageSize);
	}, [rows, page, pageSize]);

	return {
		page,
		setPage,
		pageSize,
		setPageSize,
		totalPages,
		pagedRows,
	};
}
