import React from "react";
import {
	ChevronLeft,
	ChevronRight,
	ChevronsLeft,
	ChevronsRight,
} from "lucide-react";
import Combobox from "./Combobox";

export interface TablePaginationProps {
	total: number;
	page: number;
	pageSize: number;
	onPageChange: (page: number) => void;
	onPageSizeChange?: (pageSize: number) => void;
	pageSizeOptions?: number[];
	itemLabel?: string;
	className?: string;
}

export default function TablePagination({
	total,
	page,
	pageSize,
	onPageChange,
	onPageSizeChange,
	pageSizeOptions = [10, 20, 50],
	itemLabel = "dòng",
	className = "",
}: TablePaginationProps) {
	const totalPages = Math.max(1, Math.ceil(total / pageSize));
	const currentPage = Math.min(Math.max(1, page), totalPages);
	const from = total === 0 ? 0 : (currentPage - 1) * pageSize + 1;
	const to = total === 0 ? 0 : Math.min(currentPage * pageSize, total);

	return (
		<div className={`erp-table-pagination ${className}`.trim()}>
			<div className="erp-table-pagination-size">
				<span>Số dòng mỗi trang</span>
				{onPageSizeChange ? (
					<Combobox
						value={pageSize}
						onChange={event => {
							onPageSizeChange(Number(event.target.value));
							onPageChange(1);
						}}
						aria-label="Số dòng mỗi trang"
					>
						{pageSizeOptions.map(size => (
							<option key={size} value={size}>
								{size}
							</option>
						))}
					</Combobox>
				) : (
					<span className="erp-table-pagination-fixed-size">{pageSize}</span>
				)}
				<span className="erp-table-pagination-summary">
					{from}-{to} / {total} {itemLabel}
				</span>
			</div>

			<div className="erp-table-pagination-actions">
				<span className="erp-table-pagination-page">
					Trang <b>{currentPage}</b> / {totalPages}
				</span>
				<button
					type="button"
					onClick={() => onPageChange(1)}
					disabled={currentPage <= 1}
					aria-label="Trang đầu"
					title="Trang đầu"
				>
					<ChevronsLeft size={16} />
				</button>
				<button
					type="button"
					onClick={() => onPageChange(currentPage - 1)}
					disabled={currentPage <= 1}
					aria-label="Trang trước"
					title="Trang trước"
				>
					<ChevronLeft size={16} />
				</button>
				<button
					type="button"
					onClick={() => onPageChange(currentPage + 1)}
					disabled={currentPage >= totalPages}
					aria-label="Trang sau"
					title="Trang sau"
				>
					<ChevronRight size={16} />
				</button>
				<button
					type="button"
					onClick={() => onPageChange(totalPages)}
					disabled={currentPage >= totalPages}
					aria-label="Trang cuối"
					title="Trang cuối"
				>
					<ChevronsRight size={16} />
				</button>
			</div>
		</div>
	);
}
