import React, { useEffect, useRef, useState } from "react";
import { useNavigate, useLocation } from "react-router-dom";
import { cn } from "../lib/utils";
import { getModuleAccess } from "../lib/permissions";
import { useDevToolsAccess } from "../hooks/useDevToolsAccess";
import {
	LayoutDashboard,
	Settings,
	Store,
	BarChart3,
	Warehouse,
	Factory,
	ShoppingCart,
	ShoppingBag,
	Wrench,
	Terminal,
	ChevronDown,
	ChevronRight,
} from "lucide-react";

interface SidebarProps {
	sidebarOpen: boolean;
	setSidebarOpen: (arg: boolean) => void;
	role?: string;
	permissions?: string[];
	onLogout: () => void;
}

type NavLeaf = {
	label: string;
	path: string;
	icon?: React.FC<any>;
	exact?: boolean;
};

type NavGroup = {
	key: string;
	label: string;
	icon: React.FC<any>;
	items: NavLeaf[];
	defaultOpen?: boolean;
};

const isActivePath = (pathname: string, path: string, exact?: boolean) =>
	exact
		? pathname === path
		: pathname === path || pathname.startsWith(path + "/");

const NavItem = ({
	item,
	child = false,
	onNavigate,
}: {
	item: NavLeaf;
	child?: boolean;
	onNavigate?: () => void;
}) => {
	const location = useLocation();
	const navigate = useNavigate();
	const active = isActivePath(location.pathname, item.path, item.exact);
	const Icon = item.icon;
	return (
		<button
			type="button"
			data-tour={item.path}
			aria-current={active ? "page" : undefined}
			onClick={() => {
				navigate(item.path);
				onNavigate?.();
			}}
			className={cn(
				"group flex w-full items-center rounded-lg text-left transition-colors",
				child
					? "gap-2.5 px-3 py-2 text-[13px] font-semibold"
					: "gap-3 px-3 py-2.5 text-[13.5px] font-semibold",
				active
					? "sidebar-active font-semibold text-[#2563eb]"
					: "text-[#374151] hover:bg-[#f6f8fc] hover:text-[#111827]",
			)}
		>
			{child ? (
				<span
					className={cn(
						"mt-[1px] h-1.5 w-1.5 shrink-0 rounded-full transition-colors",
						active ? "bg-[#2563eb]" : "bg-[#c7ced9] group-hover:bg-[#94a3b8]",
					)}
				/>
			) : Icon ? (
				<Icon size={18} strokeWidth={1.7} className="shrink-0" />
			) : null}
			<span className="truncate">{item.label}</span>
		</button>
	);
};

const NavGroupItem = ({
	group,
	onNavigate,
}: {
	group: NavGroup;
	onNavigate?: () => void;
}) => {
	const location = useLocation();
	const active = group.items.some(item =>
		isActivePath(location.pathname, item.path, item.exact),
	);
	const [open, setOpen] = useState(active || Boolean(group.defaultOpen));
	const Icon = group.icon;

	useEffect(() => {
		if (active) setOpen(true);
	}, [active]);

	return (
		<div>
			<button
				type="button"
				onClick={() => setOpen(value => !value)}
				aria-expanded={open}
				className={cn(
					"flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left text-[13.5px] font-semibold transition-colors hover:bg-[#f6f8fc]",
					active ? "text-[#111827]" : "text-[#374151]",
				)}
			>
				<Icon size={18} strokeWidth={1.7} className="shrink-0" />
				<span className="truncate">{group.label}</span>
				<span className="ml-auto flex items-center gap-2">
					{open ? (
						<ChevronDown size={15} className="text-[#98a2b3]" />
					) : (
						<ChevronRight size={15} className="text-[#98a2b3]" />
					)}
				</span>
			</button>
			<div className={cn("mt-1 space-y-0.5 pl-11", !open && "hidden")}>
				{group.items.map(item => (
					<NavItem key={item.path} item={item} child onNavigate={onNavigate} />
				))}
			</div>
		</div>
	);
};

const SectionLabel = ({ children }: { children: React.ReactNode }) => (
	<p className="mb-2 mt-6 px-3 text-[10px] font-semibold uppercase tracking-[0.16em] text-[#6b7280]">
		{children}
	</p>
);

export default function Sidebar({
	sidebarOpen,
	setSidebarOpen,
	role,
	permissions,
	onLogout,
}: SidebarProps) {
	const sidebarRef = useRef<HTMLDivElement>(null);
	const location = useLocation();

	useEffect(() => {
		setSidebarOpen(false);
	}, [location.pathname, setSidebarOpen]);

	useEffect(() => {
		const handle = (event: MouseEvent) => {
			if (
				sidebarOpen &&
				sidebarRef.current &&
				!sidebarRef.current.contains(event.target as Node)
			)
				setSidebarOpen(false);
		};
		if (sidebarOpen) document.addEventListener("mousedown", handle);
		return () => document.removeEventListener("mousedown", handle);
	}, [sidebarOpen, setSidebarOpen]);

	const access = getModuleAccess(role, permissions);
	const showSales = access.sales;
	const showPromotions = access.promotions;
	const showSalesReturns = access.salesReturns;
	const showCustomers = access.customers;
	const showDebt = access.debt;
	const showOnline = access.online;
	const showPurchases = access.purchases;
	const showSuppliers = access.suppliers;
	const showWarehouses = access.warehouses;
	const showImport = access.import;
	const showExport = access.export;
	const showTransfers = access.transfers;
	const showStocktake = access.stocktake;
	const showCatalog = access.catalog;
	const showPriceBooks = access.priceBooks;
	const showOpening = access.opening;
	const showProduction = access.production;
	const showProductionMgmt = access.productionMgmt;
	const showAssembly = access.assembly;
	const showCosting = access.costing;
	const showTechnical = access.technical;
	const showKiotviet = access.kiotviet;
	const showReports = access.reports;
	const showUsers = access.users;
	const showRoles = access.roles;
	const showAuditLogs = access.auditLogs;
	const showCompany = access.company;
	const canUseDevTools = access.devTools;
	const devToolsAccess = useDevToolsAccess(canUseDevTools);
	const showDevTools =
		canUseDevTools && devToolsAccess.data?.data.allowed !== false;

	const topItems: NavLeaf[] = [];
	if (access.dashboard) {
		topItems.push({
			label: "Tổng quan",
			path: "/dashboard",
			icon: LayoutDashboard,
		});
	}
	if (showReports) {
		topItems.push({
			label: "Báo cáo",
			path: "/reports",
			icon: BarChart3,
		});
	}

	const salesItems: NavLeaf[] = [];
	if (showSales) salesItems.push({ label: "Bán hàng", path: "/sales-orders" });
	if (showPromotions)
		salesItems.push({ label: "Khuyến mãi", path: "/promotions" });
	if (showSalesReturns) {
		salesItems.push({ label: "Trả hàng bán", path: "/sales-returns" });
	}
	if (showCustomers)
		salesItems.push({ label: "Khách hàng", path: "/customers" });
	if (showDebt) salesItems.push({ label: "Công nợ", path: "/debt" });

	const purchaseItems: NavLeaf[] = [];
	if (showPurchases)
		purchaseItems.push({ label: "Mua hàng", path: "/purchases" });
	if (showSuppliers) {
		purchaseItems.push({ label: "Nhà cung cấp", path: "/suppliers" });
	}

	const warehouseItems: NavLeaf[] = [];
	if (showWarehouses) {
		warehouseItems.push({ label: "Danh sách kho", path: "/warehouses" });
	}
	if (showImport)
		warehouseItems.push({ label: "Nhập kho", path: "/inventory-import" });
	if (showExport)
		warehouseItems.push({ label: "Xuất kho", path: "/inventory-export" });
	if (showTransfers) {
		warehouseItems.push({ label: "Chuyển kho", path: "/warehouse-transfers" });
	}
	if (showStocktake) {
		warehouseItems.push({ label: "Kiểm kê", path: "/stock-take" });
	}
	if (showCatalog) {
		warehouseItems.push({ label: "Danh mục hàng hóa", path: "/products" });
	}
	if (showPriceBooks) {
		warehouseItems.push({
			label: "Thiết lập bảng giá",
			path: "/price-books",
		});
	}
	if (showOpening) {
		warehouseItems.push({
			label: "Tồn kho đầu kỳ",
			path: "/opening-inventory",
		});
	}

	const productionItems: NavLeaf[] = [];
	if (showProduction) {
		productionItems.push({
			label: "Lệnh sản xuất",
			path: "/production",
			exact: true,
		});
	}
	if (showProductionMgmt) {
		productionItems.push({
			label: "Quản lý sản xuất",
			path: "/production-mgmt",
		});
	}
	if (showAssembly) {
		productionItems.push({
			label: "Lắp ráp & Tháo dỡ",
			path: "/assembly",
		});
	}
	if (showCosting) {
		productionItems.push({
			label: "Chi phí & giá thành",
			path: "/production/costing",
		});
	}

	const technicalItems: NavLeaf[] = [];
	if (showTechnical) {
		technicalItems.push({
			label: "Sự cố kỹ thuật",
			path: "/technical-incidents",
		});
	}

	const channelItems: NavLeaf[] = [];
	if (showOnline) {
		channelItems.push({ label: "Đơn online", path: "/online-orders" });
	}
	if (showKiotviet) channelItems.push({ label: "KiotViet", path: "/kiotviet" });

	const adminItems: NavLeaf[] = [];
	if (showUsers || showRoles) {
		adminItems.push({
			label: "Tài khoản & phân quyền",
			path: "/users",
		});
	}
	if (showAuditLogs) {
		adminItems.push({ label: "Nhật ký hoạt động", path: "/audit-logs" });
	}
	if (showCompany) {
		adminItems.push({
			label: "Cấu hình doanh nghiệp",
			path: "/company-settings",
		});
	}

	const devItems: NavLeaf[] = [];
	if (showDevTools) {
		devItems.push(
			{ label: "Tổng quan VPS", path: "/dev-tools/overview" },
			{ label: "Cơ sở dữ liệu", path: "/dev-tools/database" },
			{ label: "Script", path: "/dev-tools/scripts" },
			{ label: "Kiểm kê kho", path: "/dev-tools/stocktake" },
			{ label: "Bảo trì", path: "/dev-tools/maintenance" },
		);
	}

	const businessGroups: NavGroup[] = [];
	if (salesItems.length) {
		businessGroups.push({
			key: "sales",
			label: "Bán hàng",
			icon: ShoppingCart,
			items: salesItems,
		});
	}
	if (purchaseItems.length) {
		businessGroups.push({
			key: "purchase",
			label: "Mua hàng",
			icon: ShoppingBag,
			items: purchaseItems,
		});
	}
	if (warehouseItems.length) {
		businessGroups.push({
			key: "warehouse",
			label: "Kho",
			icon: Warehouse,
			items: warehouseItems,
		});
	}
	if (productionItems.length) {
		businessGroups.push({
			key: "production",
			label: "Sản xuất",
			icon: Factory,
			items: productionItems,
		});
	}
	if (technicalItems.length) {
		businessGroups.push({
			key: "technical",
			label: "Kỹ thuật",
			icon: Wrench,
			items: technicalItems,
		});
	}
	if (channelItems.length) {
		businessGroups.push({
			key: "channels",
			label: "Kênh bán",
			icon: Store,
			items: channelItems,
		});
	}

	const closeOnNavigate = () => setSidebarOpen(false);

	return (
		<>
			{sidebarOpen && (
				<div
					className="fixed inset-0 z-40 bg-black/40 backdrop-blur-sm md:hidden"
					onClick={() => setSidebarOpen(false)}
				/>
			)}

			<aside
				ref={sidebarRef}
				data-tour="sidebar"
				className={cn(
					"erp-sidebar fixed inset-y-0 left-0 z-50 flex h-full w-[288px] flex-shrink-0 flex-col bg-white transition-transform duration-300 ease-in-out md:relative md:translate-x-0",
					sidebarOpen ? "translate-x-0" : "-translate-x-full",
				)}
			>
				<div className="flex h-[76px] flex-shrink-0 items-center gap-2.5 px-5 justify-center">
					<img
						src="/images/logo.png"
						alt="Challenge ERP"
						className="h-12 w-auto object-contain"
					/>
					{/* <div>
						<span className="px-2 py-0.5 text-[12px] font-bold uppercase tracking-[0.14em] text-[#98a2b3]">
							ERP
							<br />
							v. 1.0
						</span>
					</div> */}
				</div>

				<nav className="custom-scrollbar flex-1 overflow-y-auto px-3.5 py-3">
					<div className="space-y-0.5">
						{topItems.map(item => (
							<NavItem
								key={item.path}
								item={item}
								onNavigate={closeOnNavigate}
							/>
						))}
					</div>

					{businessGroups.length ? (
						<>
							<SectionLabel>NGHIỆP VỤ</SectionLabel>
							<div className="space-y-0.5">
								{businessGroups.map(group => (
									<NavGroupItem
										key={group.key}
										group={group}
										onNavigate={closeOnNavigate}
									/>
								))}
							</div>
						</>
					) : null}

					{adminItems.length || devItems.length ? (
						<>
							<SectionLabel>HỆ THỐNG</SectionLabel>
							<div className="space-y-0.5">
								{adminItems.length ? (
									<NavGroupItem
										group={{
											key: "admin",
											label: "Quản trị",
											icon: Settings,
											items: adminItems,
										}}
										onNavigate={closeOnNavigate}
									/>
								) : null}
								{devItems.length ? (
									<NavGroupItem
										group={{
											key: "dev",
											label: "Dev",
											icon: Terminal,
											items: devItems,
											defaultOpen: true,
										}}
										onNavigate={closeOnNavigate}
									/>
								) : null}
							</div>
						</>
					) : null}
				</nav>
			</aside>
		</>
	);
}
