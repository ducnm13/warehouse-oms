/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

export type Role =
	| "ADMIN"
	| "W_MANAGER"
	| "P_MANAGER"
	| "S_SALES"
	| "QD"
	| "O_SALES"
	| "FULL_ACCESS";

export interface User {
	id: number;
	username: string;
	role: Role;
	roleName?: string;
	fullName: string;
	roles?: string[];
	permissions?: string[];
	gender?: "MALE" | "FEMALE" | null;
	avatarUrl?: string | null;
}

export interface Product {
	id: number;
	sku: string;
	name: string;
	category?: string;
	netWeight: number;
	shelfLifeMonths: number;
	isActive: number;
	totalStock: number;
	packagings: ProductPackaging[];
}

export interface ProductPackaging {
	id: number;
	productId: number;
	name: string;
	sku?: string;
	unit?: string;
	packCount: number;
	shelfLifeMonths?: number;
	defaultRatio: number;
	initial_stock?: number;
	min_stock?: number;
	stock?: number;
	price?: number;
	boms?: { materialPackagingId: number; quantity: number; unit?: string }[];
}

export interface Warehouse {
	id: number;
	name: string;
	type: "MAIN" | "SUB";
	location: string;
}

export interface TransactionDetail {
	id: number;
	transactionId: number;
	packagingId: number;
	quantity: number;
	packagingName?: string;
	sku?: string;
	unit?: string;
	productName?: string;
	note?: string;
}

export interface Customer {
	id: number;
	code?: string;
	name: string;
	phone?: string;
	address?: string;
	email?: string;
	taxCode?: string;
	groupName?: string;
	groupId?: number;
	priceBookId?: number;
	isSupplier?: number | boolean;
	createdAt?: string;
	debt?: number;
	overdueDebt?: number;
	paidLast30Days?: number;
}

export interface Transaction {
	id: number;
	code: string;
	type: "IMPORT" | "EXPORT" | "CONVERT";
	transaction_date: string;
	entry_date?: string;
	exit_date?: string;
	warehouseId: number;
	warehouseName?: string;
	note: string;
	recipient?: string; // Still useful for manual entry or legacy
	customerId?: number; // New field linking to customers table
	customerName?: string;
	reason?: string;
	createdBy: number;
	creatorName?: string;
	createdAt: string;
	details: TransactionDetail[];
}

export type InventoryDocumentStatus = "DRAFT" | "POSTED" | "CANCELLED";
export interface InventoryDocumentV1 {
	id: number;
	code: string;
	type: "IMPORT" | "EXPORT";
	transactionDate: string;
	warehouseId: number;
	warehouseName?: string;
	documentStatus: InventoryDocumentStatus;
	version: number;
	recipient?: string;
	reason?: string;
	note?: string;
	sourceModule?: string;
	postedAt?: string;
	cancelledAt?: string;
	cancelReason?: string;
	creatorName?: string;
	details: Array<{
		id: number;
		packagingId: number;
		quantity: number;
		unitCost: number;
		totalValue: number;
		note?: string;
		sku?: string;
		unit?: string;
		packagingName?: string;
		productName?: string;
	}>;
}
export interface InventoryBalanceV1 {
	packagingId: number;
	warehouseId: number;
	quantity: number;
	sku?: string;
	unit?: string;
	packagingName: string;
	productName: string;
	warehouseName: string;
}
export interface InventoryReconciliationV1 {
	packagingId: number;
	warehouseId: number;
	sku?: string;
	packagingName: string;
	productName: string;
	warehouseName: string;
	actualQuantity: number;
	expectedQuantity: number;
	difference: number;
}
export interface StocktakeV1 {
	id: number;
	code: string;
	date: string;
	status: "DRAFT" | "COMPLETED" | "CANCELLED";
	warehouseId: number;
	warehouseName?: string;
	version: number;
	note?: string;
	completedAt?: string;
	cancelledAt?: string;
	cancelReason?: string;
	creatorName?: string;
	details: Array<{
		id: number;
		packagingId: number;
		expectedQuantity: number;
		actualQuantity: number;
		difference: number;
		sku?: string;
		unit?: string;
		packagingName?: string;
		productName?: string;
	}>;
	links?: Array<{
		id: string;
		linkType: string;
		linkedId: string;
		linkedCode?: string;
	}>;
}

export type WarehouseTransferStatusV1 =
	| "DRAFT"
	| "IN_TRANSIT"
	| "RECEIVED"
	| "CANCELLED";
export interface WarehouseTransferV1 {
	id: number;
	code: string;
	transferDate: string;
	fromWarehouseId: number;
	toWarehouseId: number;
	fromWarehouseName?: string;
	toWarehouseName?: string;
	status: WarehouseTransferStatusV1;
	version: number;
	note?: string;
	sourceModule?: string;
	shippedAt?: string;
	receivedAt?: string;
	cancelledAt?: string;
	cancelReason?: string;
	creatorName?: string;
	details: Array<{
		id: number;
		packagingId: number;
		quantity: number;
		unitCost: number;
		totalValue: number;
		note?: string;
		sku?: string;
		unit?: string;
		packagingName?: string;
		productName?: string;
	}>;
	links: Array<{
		id: string;
		linkType: string;
		linkedId: string;
		linkedCode?: string;
	}>;
}

export type DebtKind = "RECEIPT" | "VOUCHER";
export interface DebtAgingRow {
	documentId: number;
	documentCode: string;
	partnerId: number;
	partnerCode?: string;
	partnerName: string;
	documentDate: string;
	dueDate?: string;
	totalAmount: number;
	outstanding: number;
	daysOverdue: number;
	bucket: "CURRENT" | "1_30" | "31_60" | "61_90" | "OVER_90";
}
export interface DebtAgingResult {
	rows: DebtAgingRow[];
	summary: {
		total: number;
		current: number;
		days1To30: number;
		days31To60: number;
		days61To90: number;
		over90: number;
	};
}
export interface DebtPaymentV1 {
	id: string;
	code: string;
	kind: DebtKind;
	partnerId: number;
	partnerCode?: string;
	partnerName?: string;
	paymentDate: string;
	method: "CASH" | "BANK" | "OTHER";
	amount: number;
	direction: string;
	status: "DRAFT" | "POSTED" | "CANCELLED";
	version: number;
	sourceModule?: string;
	note?: string;
	postedAt?: string;
	cancelledAt?: string;
	cancelReason?: string;
	allocations: Array<{
		id: string;
		documentId: number;
		documentCode: string;
		amount: number;
		totalAmount: number;
		paidAmount: number;
	}>;
}

export interface ProductionOrder {
	id: number;
	code: string;
	productId: number;
	productName?: string;
	total_powder_kg: number;
	total_sachets: number;
	mfg_date: string;
	exp_date: string;
	status: "DRAFT" | "COMPLETED";
	loss_percent: number;
	details: ProductionDetail[];
	batch_number?: string;
	target_sachets?: number;
	order_date?: string;
	createdAt?: string;
}

export interface ProductionOrderV1 {
	id: number;
	code: string;
	productId: number;
	productName?: string;
	warehouseId: number;
	orderDate: string;
	mfgDate: string;
	expDate: string;
	batchNumber: string;
	totalPowderKg: number;
	targetSachets: number;
	totalSachets: number;
	lossPercent: number;
	note?: string;
	status: "DRAFT" | "IN_PROGRESS" | "COMPLETED" | "CANCELLED";
	documentStatus: "DRAFT" | "WAITING_RECEIPT" | "FULL";
	version: number;
	startedAt?: string;
	completedAt?: string;
	cancelledAt?: string;
	cancelReason?: string;
	outputs: Array<{
		id: number;
		packagingId: number;
		packagingName?: string;
		sku?: string;
		unit?: string;
		packCount?: number;
		shelfLifeMonths?: number;
		plannedQuantity: number;
		actualQuantity: number;
		allocationPercent: number;
		unitCost: number;
		totalValue: number;
		note?: string;
	}>;
	materials: Array<{
		id: string;
		packagingId: number;
		productName?: string;
		packagingName?: string;
		sku?: string;
		unit?: string;
		bomUnit?: string;
		plannedQuantity: number;
		actualQuantity: number;
		unitCost: number;
		totalValue: number;
	}>;
	links: Array<{
		id: string;
		linkType: string;
		linkedId: string;
		linkedCode?: string;
	}>;
}

export interface AssemblyBomV1 {
	id: number;
	code: string;
	packagingId: number;
	packagingName?: string;
	productName?: string;
	sku?: string;
	unit?: string;
	version: number;
	outputQuantity: number;
	status: "ACTIVE" | "INACTIVE";
	note?: string;
	updatedAt: string;
	lines: Array<{
		id: number;
		packagingId: number;
		packagingName?: string;
		productName?: string;
		sku?: string;
		unit?: string;
		quantity: number;
		allocationWeight: number;
		note?: string;
	}>;
}
export interface AssemblyLineV1 {
	id: number;
	packagingId: number;
	packagingName?: string;
	productName?: string;
	sku?: string;
	unit?: string;
	plannedQuantity: number;
	actualQuantity: number;
	allocationWeight: number;
	unitCost: number;
	totalValue: number;
	lossQuantity: number;
	note?: string;
}
export interface AssemblyOrderV1 {
	id: number;
	code: string;
	orderDate: string;
	output: {
		packagingId: number;
		packagingName?: string;
		productName?: string;
		sku?: string;
		unit?: string;
	};
	plannedQuantity: number;
	actualQuantity: number;
	componentWarehouseId: number;
	componentWarehouseName?: string;
	outputWarehouseId: number;
	outputWarehouseName?: string;
	bomId: number;
	bomCode: string;
	bomVersion: number;
	assemblyCost: number;
	outputUnitCost: number;
	outputTotalValue: number;
	status: "DRAFT" | "POSTED" | "COMPLETED" | "CANCELLED";
	note?: string;
	version: number;
	postedAt?: string;
	cancelledAt?: string;
	cancelReason?: string;
	lines: AssemblyLineV1[];
	links: Array<{
		id: string;
		linkType: string;
		linkedId: string;
		linkedCode?: string;
	}>;
}
export interface DisassemblyOrderV1 {
	id: number;
	code: string;
	orderDate: string;
	source: {
		packagingId: number;
		packagingName?: string;
		productName?: string;
		sku?: string;
		unit?: string;
	};
	plannedQuantity: number;
	actualQuantity: number;
	sourceWarehouseId: number;
	sourceWarehouseName?: string;
	recoveryWarehouseId: number;
	recoveryWarehouseName?: string;
	bomId: number;
	bomCode: string;
	bomVersion: number;
	sourceUnitCost: number;
	sourceTotalValue: number;
	lossValue: number;
	status: "DRAFT" | "POSTED" | "COMPLETED" | "CANCELLED";
	note?: string;
	version: number;
	postedAt?: string;
	cancelledAt?: string;
	cancelReason?: string;
	lines: AssemblyLineV1[];
	links: Array<{
		id: string;
		linkType: string;
		linkedId: string;
		linkedCode?: string;
	}>;
}

export interface InventorySummaryReportV1 {
	rows: Array<{
		packagingId: number;
		productId: number;
		warehouseId: number;
		sku?: string;
		packagingName: string;
		unit?: string;
		productName: string;
		category?: string;
		warehouseName: string;
		openingQuantity: number;
		inboundQuantity: number;
		outboundQuantity: number;
		closingQuantity: number;
		openingValue: number;
		inboundValue: number;
		outboundValue: number;
		closingValue: number;
		projectionQuantity: number;
		projectionDifference: number;
		valueCoverageComplete: boolean;
	}>;
	summary: {
		openingQuantity: number;
		inboundQuantity: number;
		outboundQuantity: number;
		closingQuantity: number;
		openingValue: number;
		inboundValue: number;
		outboundValue: number;
		closingValue: number;
		projectionDifference: number;
	};
	valueByCategory: {
		PRODUCT: number;
		MATERIAL: number;
		PACKAGING: number;
	};
	valueCoverageComplete: boolean;
}
export interface InventoryByProductReportV1 {
	rows: Array<{
		packagingId: number;
		productId: number;
		sku?: string;
		productSku?: string;
		packagingName: string;
		unit?: string;
		productName: string;
		category?: string;
		openingQuantity: number;
		inboundQuantity: number;
		inboundAssemblyQuantity: number;
		outboundQuantity: number;
		outboundAssemblyQuantity: number;
		outboundSaleQuantity: number;
		closingQuantity: number;
	}>;
	summary: {
		items: number;
		inboundQuantity: number;
		inboundAssemblyQuantity: number;
		outboundQuantity: number;
		outboundAssemblyQuantity: number;
		outboundSaleQuantity: number;
		closingQuantity: number;
	};
}
export interface ItemLedgerReportV1 {
	packaging: {
		id: number;
		sku?: string;
		name: string;
		unit?: string;
		productName?: string;
	};
	openingQuantity: number;
	openingValue: number;
	closingQuantity: number;
	closingValue: number;
	valueCoverageComplete: boolean;
	rows: Array<{
		id: string;
		occurredAt: string;
		documentCode: string;
		sourceType: string;
		sourceId: number;
		sourceLineId?: number;
		sourceModule?: string;
		description?: string;
		direction: "IN" | "OUT";
		warehouseId: number;
		warehouseName: string;
		inboundQuantity: number;
		outboundQuantity: number;
		unitCost: number;
		inboundValue: number;
		outboundValue: number;
		runningQuantity: number;
		runningValue: number;
	}>;
}
export interface AssemblyIssueReportV1 {
	rows: Array<{
		id: string;
		bomCode: string;
		bomVersion: number;
		outputPackagingId: number;
		outputSku?: string;
		outputPackagingName: string;
		outputProductName?: string;
		componentPackagingId: number;
		componentSku?: string;
		componentPackagingName: string;
		componentProductName: string;
		unit?: string;
		warehouseId: number;
		warehouseName: string;
		orders: number;
		orderCodes: string;
		plannedQuantity: number;
		issuedQuantity: number;
		avgUnitCost: number;
		totalValue: number;
		lastIssuedAt: string;
		documentCodes: string;
	}>;
	summary: {
		orders: number;
		components: number;
		documents: number;
		totalValue: number;
	};
}
export interface LedgerDocumentReportV1 {
	code: string;
	documentType: string;
	documentDate?: string;
	status?: string;
	warehouseName?: string;
	partnerName?: string;
	note?: string;
	cancelReason?: string;
	lines: Array<{
		id: string;
		packagingId: number;
		sku?: string;
		packagingName?: string;
		productName?: string;
		unit?: string;
		quantity: number;
		plannedQuantity?: number;
		actualQuantity?: number;
		expectedQuantity?: number;
		difference?: number;
		unitCost?: number;
		totalValue?: number;
		note?: string;
	}>;
}
export interface SalesProfitReportV1 {
	rows: Array<{
		id: number;
		code: string;
		orderDate: string;
		customerId: number;
		customerCode?: string;
		customerName: string;
		warehouseId: number;
		warehouseName: string;
		grossSales: number;
		discountAmount: number;
		netRevenue: number;
		taxAmount: number;
		cogs: number;
		grossProfit: number;
		grossMarginPercent: number;
	}>;
	summary: {
		grossSales: number;
		discountAmount: number;
		netRevenue: number;
		taxAmount: number;
		cogs: number;
		grossProfit: number;
	};
}
export interface OperationsReportV1 {
	rows: Array<{
		id: number;
		type: "PRODUCTION" | "ASSEMBLY" | "DISASSEMBLY";
		code: string;
		occurredAt: string;
		itemName?: string;
		plannedQuantity: number;
		actualQuantity: number;
		inputValue: number;
		outputValue: number;
		lossQuantity: number;
	}>;
	summary: {
		orders: number;
		plannedQuantity: number;
		actualQuantity: number;
		inputValue: number;
		outputValue: number;
		lossQuantity: number;
	};
}
export interface ProductionVarianceReportV1 {
	rows: Array<{
		orderId: number;
		code: string;
		completedAt: string;
		warehouseId: number;
		warehouseName: string;
		productId: number;
		productName: string;
		plannedOutput: number;
		actualOutput: number;
		outputVariance: number;
		outputVariancePercent: number;
		materialId: string;
		packagingId: number;
		sku?: string;
		packagingName: string;
		unit?: string;
		materialName: string;
		plannedMaterialQuantity: number;
		actualMaterialQuantity: number;
		materialQuantityVariance: number;
		materialVariancePercent: number;
		unitCost: number;
		plannedMaterialValue: number;
		actualMaterialValue: number;
		materialValueVariance: number;
	}>;
	summary: {
		orders: number;
		plannedOutput: number;
		actualOutput: number;
		outputVariance: number;
		plannedMaterialValue: number;
		actualMaterialValue: number;
		materialValueVariance: number;
		materialLines: number;
		overConsumedLines: number;
		underConsumedLines: number;
	};
}

export interface FinancialSummaryReportV1 {
	revenue: number;
	returnsTotal: number;
	netRevenue: number;
	taxAmount: number;
	cogs: number;
	grossProfit: number;
	grossMarginPercent: number;
	purchases: number;
	purchasesPaid: number;
	purchasesOutstanding: number;
	receivables: number;
	payables: number;
	inventoryValue: number;
	monthly: Array<{
		monthKey: string;
		revenue: number;
		cogs: number;
		purchases: number;
		profit: number;
	}>;
	topCustomerDebts: Array<{
		id: number;
		code?: string;
		name: string;
		debt: number;
	}>;
}
export interface PurchaseBySupplierReportV1 {
	rows: Array<{
		supplierId: number;
		supplierCode?: string;
		supplierName: string;
		documents: number;
		goodsAmount: number;
		taxAmount: number;
		totalAmount: number;
		paidAmount: number;
		outstanding: number;
	}>;
	summary: {
		documents: number;
		goodsAmount: number;
		taxAmount: number;
		totalAmount: number;
		paidAmount: number;
		outstanding: number;
	};
}
export interface PurchaseByProductReportV1 {
	rows: Array<{
		packagingId: number;
		sku?: string;
		packagingName: string;
		unit?: string;
		productName: string;
		documents: number;
		quantity: number;
		goodsAmount: number;
		taxAmount: number;
		totalAmount: number;
		avgUnitPrice: number;
	}>;
	summary: {
		documents: number;
		quantity: number;
		goodsAmount: number;
		taxAmount: number;
		totalAmount: number;
	};
}
export interface SalesReturnReportV1 {
	rows: Array<{
		id: number;
		code: string;
		returnDate: string;
		status: string;
		reason: string;
		settlementType: string;
		customerId: number;
		customerCode?: string;
		customerName: string;
		warehouseName: string;
		originalOrderCode: string;
		lineCount: number;
		subtotal: number;
		taxAmount: number;
		totalAmount: number;
		costAmount: number;
	}>;
	summary: {
		documents: number;
		posted: number;
		subtotal: number;
		taxAmount: number;
		totalAmount: number;
		costAmount: number;
	};
}
export interface StockOnHandReportV1 {
	rows: Array<{
		packagingId: number;
		sku?: string;
		packagingName: string;
		unit?: string;
		productId: number;
		productName: string;
		category?: string;
		stockQuantity: number;
		minStock: number;
		unitCost: number;
		stockValue: number;
		lowStock: boolean;
	}>;
	summary: {
		items: number;
		stockValue: number;
		lowStock: number;
		outOfStock: number;
	};
}

export interface ProductionDetail {
	id: number;
	orderId: number;
	packagingId: number;
	packagingName?: string;
	quantity: number; // Planned
	actual_quantity: number; // Actual
	allocation_percent: number;
	note?: string;
}

// --- BỔ SUNG CHO TÍNH NĂNG KIỂM KÊ KHO ---

export interface Stocktake {
	id: number;
	code: string;
	date: string;
	status: "DRAFT" | "COMPLETED";
	note?: string;
	createdBy: number;
	createdAt: string;
}

export interface StocktakeDetail {
	id: number;
	stocktakeId: number;
	packagingId: number;
	expected_qty: number; // Tồn sổ sách
	actual_qty: number; // Tồn thực tế do bạn nhập
	difference: number; // Chênh lệch
}

export type SalesOrderStatus =
	| "DRAFT"
	| "PENDING"
	| "APPROVED"
	| "REJECTED"
	| "POSTED"
	| "CANCELLED"
	| "FULFILLED";

export interface SalesOrderDetail {
	id?: number;
	orderId?: number;
	packagingId: number;
	quantity: number;
	unitPrice: number;
	discountRate: number;
	lineTotal?: number;
	unitCost?: number;
	costAmount?: number;
	note?: string;
	lineType?: "SALE" | "PROMOTION";
	promotionProgramId?: number;
	promotionCode?: string;
	promotionName?: string;
	packagingName?: string;
	productName?: string;
	sku?: string;
	unit?: string;
}

export interface PromotionProgramV1 {
	id: number;
	code: string;
	name: string;
	startDate: string;
	endDate: string;
	customerScope: "ALL" | "GROUP";
	customerGroup?: string;
	priority: number;
	status: "DRAFT" | "ACTIVE" | "INACTIVE";
	version: number;
	note?: string;
	condition: {
		id: number;
		packagingId: number;
		minimumQuantity: number;
		packagingName?: string;
		productName?: string;
		sku?: string;
		unit?: string;
	};
	reward: {
		id: number;
		packagingId: number;
		rewardQuantity: number;
		warehouseId?: number;
		warehouseName?: string;
		packagingName?: string;
		productName?: string;
		sku?: string;
		unit?: string;
	};
}
export interface SalesReturnV1 {
	id: number;
	code: string;
	originalSalesOrderId: number;
	originalSalesOrderCode?: string;
	customerId: number;
	customerCode?: string;
	customerName?: string;
	warehouseId: number;
	warehouseName?: string;
	returnDate: string;
	status: "DRAFT" | "POSTED" | "CANCELLED";
	reason: string;
	settlementType: "REDUCE_DEBT";
	subtotal: number;
	taxAmount: number;
	totalAmount: number;
	costAmount: number;
	version: number;
	postedAt?: string;
	cancelledAt?: string;
	cancelReason?: string;
	lines: Array<{
		id: number;
		originalSalesOrderLineId: number;
		packagingId: number;
		lineType: "SALE" | "PROMOTION";
		quantity: number;
		soldQuantity: number;
		unitPrice: number;
		lineTotal: number;
		taxAmount: number;
		unitCost: number;
		costAmount: number;
		note?: string;
		sku?: string;
		unit?: string;
		packagingName?: string;
		productName?: string;
	}>;
	links: Array<{
		id: string;
		linkType: string;
		linkedId: string;
		linkedCode?: string;
	}>;
}

export interface SalesOrder {
	customerCode: string | number | readonly string[] | undefined;
	id: number;
	code: string;
	orderDate: string;
	deliveryDate?: string;
	customerId: number;
	customerName?: string;
	customerPhone?: string;
	customerAddress?: string;
	customerTaxCode?: string;
	warehouseId: number;
	warehouseName?: string;
	status: SalesOrderStatus;
	note?: string;
	rejectionReason?: string;
	subtotal: number;
	discountAmount: number;
	taxAmount: number;
	totalAmount: number;
	creatorName?: string;
	approverName?: string;
	approvedAt?: string;
	fulfilledAt?: string;
	dueDate?: string;
	paidAmount?: number;
	paymentStatus?: "UNPAID" | "PARTIAL" | "PAID";
	paymentIntent?: "UNPAID" | "PAID";
	paymentMethod?: "CASH" | "BANK";
	version: number;
	postedAt?: string;
	cancelledAt?: string;
	cancelReason?: string;
	createdAt: string;
	details: SalesOrderDetail[];
	links?: Array<{
		id: string;
		linkType: string;
		linkedId: string;
		linkedCode?: string;
	}>;
}

export interface WarehouseTransfer {
	id: number;
	code: string;
	transferDate: string;
	fromWarehouseId: number;
	toWarehouseId: number;
	fromWarehouseName?: string;
	toWarehouseName?: string;
	status: "COMPLETED";
	note?: string;
	creatorName?: string;
	createdAt: string;
	details: Array<{
		packagingId: number;
		quantity: number;
		note?: string;
		packagingName?: string;
		productName?: string;
		sku?: string;
		unit?: string;
	}>;
}

export interface Supplier {
	id: number;
	code: string;
	name: string;
	taxCode?: string;
	phone?: string;
	email?: string;
	address?: string;
	contactPerson?: string;
	paymentTermDays: number;
	debt?: number;
	overdueDebt?: number;
	paidLast30Days?: number;
}

export type PurchaseDocumentType =
	| "DOMESTIC_INVENTORY"
	| "DOMESTIC_NO_INVENTORY";
export type PurchasePaymentStatus = "UNPAID" | "PARTIAL" | "PAID";

export interface PurchaseDocumentDetail {
	discountRate?: number;
	lineTotal?: number;
	id?: number;
	packagingId: number;
	warehouseId?: number;
	quantity: number;
	unitPrice: number;
	taxRate: number;
	lineAmount?: number;
	taxAmount?: number;
	note?: string;
	sku?: string;
	productName?: string;
	packagingName?: string;
	unit?: string;
	warehouseName?: string;
}

export interface PurchaseDocument {
	subtotal: number;
	id: number;
	code: string;
	documentDate: string;
	dueDate?: string;
	type: PurchaseDocumentType;
	paymentStatus: PurchasePaymentStatus;
	paymentIntent?: "UNPAID" | "PAID";
	documentStatus?: "DRAFT" | "POSTED" | "CANCELLED";
	paymentMethod?: "CASH" | "BANK";
	invoiceOption: "WITH_INVOICE" | "NO_INVOICE";
	supplierId: number;
	supplierCode?: string;
	supplierName?: string;
	supplierPhone?: string;
	supplierAddress?: string;
	supplierTaxCode?: string;
	deliveryPerson?: string;
	buyerName?: string;
	description?: string;
	goodsAmount: number;
	taxAmount: number;
	purchaseCost: number;
	totalAmount: number;
	inventoryValue: number;
	paidAmount: number;
	version?: number;
	postedAt?: string;
	cancelledAt?: string;
	cancelReason?: string;
	creatorName?: string;
	createdAt: string;
	details: PurchaseDocumentDetail[];
	inventoryLinks?: Array<{
		inventoryTransactionId: number;
		inventoryCode: string;
		warehouseId: number;
		warehouseName: string;
	}>;
	links?: Array<{
		id: string;
		linkType: string;
		linkedId: string;
		linkedCode?: string;
	}>;
}

export type TechnicalIncidentCategory =
	| "REPAIR"
	| "MAINTENANCE"
	| "INSPECTION"
	| "OTHER";
export type TechnicalIncidentSeverity =
	| "LOW"
	| "MEDIUM"
	| "HIGH"
	| "CRITICAL";
export type TechnicalIncidentStatus =
	| "OPEN"
	| "IN_PROGRESS"
	| "RESOLVED"
	| "CANCELLED";

export interface TechnicalIncidentImageV1 {
	id?: number;
	fileName: string;
	mimeType: string;
	size: number;
	createdAt?: string;
	dataUrl?: string;
}

export interface TechnicalIncidentV1 {
	id: number;
	code: string;
	title: string;
	equipmentName: string | null;
	location: string | null;
	category: TechnicalIncidentCategory;
	severity: TechnicalIncidentSeverity;
	status: TechnicalIncidentStatus;
	occurredAt: string;
	assigneeId: number | null;
	assigneeName: string | null;
	assigneeCode: string | null;
	assigneeJobTitle: string | null;
	assigneeWorkUnit: string | null;
	cause: string | null;
	solution: string | null;
	cost: number;
	note: string | null;
	resolvedAt: string | null;
	createdBy: number;
	creatorName: string | null;
	createdAt: string;
	updatedAt: string;
	version: number;
	imageCount: number;
	images: TechnicalIncidentImageV1[];
}

export interface TechnicalIncidentAssigneeV1 {
	id: number;
	code: string;
	fullName: string;
	jobTitle: string | null;
	workUnit: string | null;
}

export interface TechnicalIncidentSummaryV1 {
	total: number;
	open: number;
	inProgress: number;
	resolved: number;
	cancelled: number;
	critical: number;
	high: number;
}

export type CostCenterCategory =
	| "ELECTRIC_WATER"
	| "LABOR"
	| "PACKAGING"
	| "EQUIPMENT"
	| "MAINTENANCE"
	| "PURCHASING"
	| "OTHER";

export type CostAllocationMethod =
	| "BY_ACTUAL_QTY"
	| "BY_POWDER_KG"
	| "BY_MATERIAL_VALUE"
	| "MANUAL";

export type CostEntryStatus = "DRAFT" | "POSTED" | "CANCELLED";
export type CostSheetStatus = "DRAFT" | "POSTED";
export type CostTier = "PACK" | "ASSEMBLY";

export interface CostCenterV1 {
	id: number;
	code: string;
	name: string;
	category: CostCenterCategory;
	defaultAllocationMethod: CostAllocationMethod;
	description: string | null;
	isActive: boolean;
	createdAt: string;
	updatedAt: string;
}

export interface CostEntryV1 {
	id: number;
	code: string;
	costDate: string;
	periodMonth: string | null;
	costCenterId: number;
	costCenterCode: string | null;
	costCenterName: string | null;
	costCenterCategory: CostCenterCategory | null;
	warehouseId: number | null;
	warehouseName: string | null;
	productionOrderId: number | null;
	productionOrderCode: string | null;
	assemblyOrderId: number | null;
	assemblyOrderCode: string | null;
	costTier: CostTier;
	incidentId: number | null;
	incidentCode: string | null;
	incidentTitle: string | null;
	amount: number;
	allocationMethod: CostAllocationMethod | null;
	note: string | null;
	status: CostEntryStatus;
	createdBy: number;
	creatorName: string | null;
	createdAt: string;
	updatedAt: string;
}

export interface CostBreakdownItemV1 {
	costCenterId: number;
	code: string;
	name: string;
	category: CostCenterCategory;
	amount: number;
}

export interface CostSheetLineV1 {
	id: number;
	packagingId: number;
	packagingSku: string | null;
	packagingName: string | null;
	productName: string | null;
	unit: string | null;
	costCenterId: number | null;
	costCenterCode: string | null;
	costCenterName: string | null;
	costComponent: string;
	tier: CostTier;
	actualQty: number;
	allocatedAmount: number;
	unitCost: number;
}

export interface CostSheetV1 {
	id: number;
	code: string;
	fromDate: string;
	toDate: string;
	warehouseId: number | null;
	warehouseName: string | null;
	status: CostSheetStatus;
	note: string | null;
	createdBy: number;
	creatorName: string | null;
	createdAt: string;
	postedAt: string | null;
	lineCount: number;
	totalCost: number;
	totalPackCost: number;
	totalAssemblyCost: number;
	lines?: CostSheetLineV1[];
}

export interface UnbilledIncidentV1 {
	id: number;
	code: string;
	title: string;
	equipmentName: string | null;
	location: string | null;
	status: TechnicalIncidentStatus;
	occurredAt: string | null;
	resolvedAt: string | null;
	cost: number;
	assigneeName: string | null;
}

export type PackagingCostTier = "PACK" | "BOX" | "CARTON";

export interface PackagingOptionV1 {
	id: number;
	sku: string | null;
	name: string;
	unit: string | null;
	packCount: number;
	productId: number | null;
	productSku: string | null;
	productName: string;
	category: string;
	costPrice: number;
}

export interface PackagingCostComponentV1 {
	role: "INNER" | "FILM" | "BAG" | "BOX" | "CARTON" | "GLUE";
	packagingId: number;
	name: string;
	unit: string | null;
	quantity: number;
	unitCost: number;
	amount: number;
}

export interface PackagingCostRowV1 {
	packagingId: number;
	sku: string | null;
	name: string;
	unit: string | null;
	productName: string;
	packCount: number;
	tier: PackagingCostTier;
	hasSpec: boolean;
	materialCost: number;
	overheadCost: number;
	packagingCost: number;
	totalCost: number;
	source: "CURRENT" | "PREVIOUS" | "NONE";
	components: PackagingCostComponentV1[];
}

export interface PackagingCostSpecComponentV1 {
	packagingId: number;
	role: string;
	quantity: number;
	unitsPerInput: number;
	lossPercent: number;
}

export interface PackagingCostSpecV1 {
	id: number;
	packagingId: number;
	tier: PackagingCostTier;
	innerPackagingId: number | null;
	innerQty: number;
	filmPackagingId: number | null;
	filmUnitsPerRoll: number;
	filmLossPercent: number;
	bagPackagingId: number | null;
	boxPackagingId: number | null;
	cartonPackagingId: number | null;
	boxesPerCarton: number;
	gluePackagingId: number | null;
	glueQtyPerUnit: number;
	components?: PackagingCostSpecComponentV1[] | null;
	note: string | null;
	packaging?: {
		id: number;
		sku: string | null;
		name: string;
		unit: string | null;
		productName: string;
	} | null;
}
