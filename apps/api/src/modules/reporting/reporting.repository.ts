import { prisma } from "@challenge/database";

type InventoryQuery = {
	from: Date;
	toExclusive: Date;
	warehouseId?: number;
	search?: string;
	category?: string;
};
const inventoryFilters = (query: InventoryQuery) => {
	const clauses: string[] = [],
		params: unknown[] = [];
	if (query.warehouseId) {
		clauses.push("pw.warehouseId=?");
		params.push(query.warehouseId);
	}
	if (query.category) {
		clauses.push("p.category=?");
		params.push(query.category);
	}
	if (query.search) {
		clauses.push("(p.name LIKE ? OR pp.name LIKE ? OR pp.sku LIKE ?)");
		const value = `%${query.search}%`;
		params.push(value, value, value);
	}
	return {
		sql: clauses.length ? `WHERE ${clauses.join(" AND ")}` : "",
		params,
	};
};

export const reportingRepository = {
	inventorySummary(query: InventoryQuery) {
		const filter = inventoryFilters(query);
		return prisma.$queryRawUnsafe<any[]>(
			`SELECT pw.packagingId,pw.warehouseId,p.id productId,pp.sku,pp.name packagingName,pp.unit,p.name productName,p.category,w.name warehouseName,
      COALESCE(ob.quantity,0)+COALESCE(SUM(CASE WHEN l.occurredAt<? THEN CASE WHEN l.direction='IN' THEN l.quantity ELSE -l.quantity END ELSE 0 END),0) openingQuantity,
      COALESCE(SUM(CASE WHEN l.occurredAt>=? AND l.occurredAt<? AND l.direction='IN' AND rp.ledgerId IS NULL THEN l.quantity ELSE 0 END),0) inboundQuantity,
      COALESCE(SUM(CASE WHEN l.occurredAt>=? AND l.occurredAt<? AND l.direction='OUT' AND rp.ledgerId IS NULL THEN l.quantity ELSE 0 END),0) outboundQuantity,
      COALESCE(SUM(CASE WHEN l.occurredAt<? THEN CASE WHEN l.direction='IN' THEN ABS(l.totalValue) ELSE -ABS(l.totalValue) END ELSE 0 END),0) openingValue,
      COALESCE(SUM(CASE WHEN l.occurredAt>=? AND l.occurredAt<? AND l.direction='IN' AND rp.ledgerId IS NULL THEN ABS(l.totalValue) ELSE 0 END),0) inboundValue,
      COALESCE(SUM(CASE WHEN l.occurredAt>=? AND l.occurredAt<? AND l.direction='OUT' AND rp.ledgerId IS NULL THEN ABS(l.totalValue) ELSE 0 END),0) outboundValue,
      COALESCE(ob.quantity,0) openingBaselineQuantity,pw.stock_quantity projectionQuantity
      FROM productwarehouses pw JOIN productpackagings pp ON pp.id=pw.packagingId JOIN products p ON p.id=pp.productId JOIN warehouses w ON w.id=pw.warehouseId
      LEFT JOIN inventory_ledger_opening_balances ob ON ob.packagingId=pw.packagingId AND ob.warehouseId=pw.warehouseId
      LEFT JOIN inventory_ledger l ON l.packagingId=pw.packagingId AND l.warehouseId=pw.warehouseId AND l.occurredAt<?
      LEFT JOIN (
        SELECT r.id ledgerId FROM inventory_ledger r
        JOIN inventory_ledger o ON o.id=r.reversalOfId
        WHERE r.reversalOfId IS NOT NULL AND r.occurredAt>=? AND r.occurredAt<? AND o.occurredAt>=? AND o.occurredAt<?
        UNION
        SELECT o.id ledgerId FROM inventory_ledger o
        JOIN inventory_ledger r ON r.reversalOfId=o.id
        WHERE r.reversalOfId IS NOT NULL AND r.occurredAt>=? AND r.occurredAt<? AND o.occurredAt>=? AND o.occurredAt<?
      ) rp ON rp.ledgerId=l.id
      ${filter.sql} GROUP BY pw.packagingId,pw.warehouseId,p.id,pp.sku,pp.name,pp.unit,p.name,p.category,w.name,ob.quantity,pw.stock_quantity ORDER BY p.id,pp.id,w.name`,
			query.from,
			query.from,
			query.toExclusive,
			query.from,
			query.toExclusive,
			query.from,
			query.from,
			query.toExclusive,
			query.from,
			query.toExclusive,
			query.toExclusive,
			query.from,
			query.toExclusive,
			query.from,
			query.toExclusive,
			query.from,
			query.toExclusive,
			query.from,
			query.toExclusive,
			...filter.params,
		);
	},
	inventoryValueByCategory(query: { warehouseId?: number }) {
		const params: unknown[] = [];
		const warehouseFilter = query.warehouseId
			? "WHERE pw.warehouseId=?"
			: "";
		if (query.warehouseId) params.push(query.warehouseId);
		return prisma.$queryRawUnsafe<any[]>(
			`SELECT COALESCE(pr.category,'') category,
      COALESCE(SUM(COALESCE(pw.stock_quantity,0)),0) quantity,
      COALESCE(SUM(
        COALESCE(pw.stock_quantity,0) *
        COALESCE(cost.unitCost, price.lastPrice, 0)
      ),0) value
      FROM productwarehouses pw
      JOIN productpackagings pp ON pp.id=pw.packagingId
      JOIN products pr ON pr.id=pp.productId
      LEFT JOIN (
        SELECT l.packagingId, l.unitCost
        FROM inventory_ledger l
        JOIN (
          SELECT packagingId, MAX(id) maxId
          FROM inventory_ledger
          WHERE direction='IN' AND unitCost IS NOT NULL AND unitCost > 0
          GROUP BY packagingId
        ) latest ON latest.maxId=l.id
      ) cost ON cost.packagingId=pp.id
      LEFT JOIN (
        SELECT pdd.packagingId, pdd.unitPrice lastPrice
        FROM purchase_document_details pdd
        JOIN (
          SELECT packagingId, MAX(id) maxId FROM purchase_document_details GROUP BY packagingId
        ) latest ON latest.maxId=pdd.id
      ) price ON price.packagingId=pp.id
      ${warehouseFilter}
      GROUP BY pr.category`,
			...params,
		);
	},
	inventoryByProduct(query: InventoryQuery) {
		const warehouseFilter = query.warehouseId ? " AND warehouseId=?" : "";
		const params: unknown[] = [];
		if (query.warehouseId) params.push(query.warehouseId);
		params.push(
			query.from,
			query.from,
			query.toExclusive,
			query.from,
			query.toExclusive,
			query.from,
			query.toExclusive,
			query.from,
			query.toExclusive,
			query.from,
			query.toExclusive,
			query.toExclusive,
			query.toExclusive,
		);
		if (query.warehouseId) params.push(query.warehouseId);
		const filters: string[] = ["pp.isActive=1"];
		if (query.search) {
			filters.push(
				"(p.name LIKE ? OR pp.name LIKE ? OR pp.sku LIKE ? OR p.sku LIKE ?)",
			);
			const value = `%${query.search}%`;
			params.push(value, value, value, value);
		}
		if (query.category) {
			filters.push("p.category=?");
			params.push(query.category);
		}
		return prisma.$queryRawUnsafe<any[]>(
			`WITH opening AS (
      SELECT packagingId, SUM(quantity) quantity FROM inventory_ledger_opening_balances
      WHERE 1=1${warehouseFilter} GROUP BY packagingId
    ), movements AS (
      SELECT packagingId,
        SUM(CASE WHEN occurredAt<? THEN CASE WHEN direction='IN' THEN quantity ELSE -quantity END ELSE 0 END) openingQuantity,
        SUM(CASE WHEN occurredAt>=? AND occurredAt<? AND direction='IN' THEN quantity ELSE 0 END) inboundQuantity,
        SUM(CASE WHEN occurredAt>=? AND occurredAt<? AND direction='OUT' THEN quantity ELSE 0 END) outboundQuantity,
        SUM(CASE WHEN occurredAt>=? AND occurredAt<? AND (
          sourceType IN ('ASSEMBLY_OUTPUT','ASSEMBLY_OUTPUT_CANCEL')
          OR (sourceType IN ('INVENTORY_DOCUMENT','INVENTORY_DOCUMENT_CANCEL') AND EXISTS (
            SELECT 1 FROM assembly_order_document_links al WHERE al.linkType='INVENTORY_RECEIPT' AND al.linkedId=inventory_ledger.sourceId
          ))
        ) THEN CASE WHEN direction='IN' THEN quantity ELSE -quantity END ELSE 0 END) inboundAssemblyQuantity,
        SUM(CASE WHEN occurredAt>=? AND occurredAt<? AND (
          sourceType IN ('ASSEMBLY_COMPONENT','ASSEMBLY_COMPONENT_CANCEL')
          OR (sourceType IN ('INVENTORY_DOCUMENT','INVENTORY_DOCUMENT_CANCEL') AND EXISTS (
            SELECT 1 FROM assembly_order_document_links al WHERE al.linkType='INVENTORY_ISSUE' AND al.linkedId=inventory_ledger.sourceId
          ))
        ) THEN CASE WHEN direction='OUT' THEN quantity ELSE -quantity END ELSE 0 END) outboundAssemblyQuantity,
        SUM(CASE WHEN occurredAt>=? AND occurredAt<? AND sourceType IN ('SALE','SALE_CANCEL','SALE_UNPOST') THEN CASE WHEN direction='OUT' THEN quantity ELSE -quantity END ELSE 0 END) outboundSaleQuantity,
        SUM(CASE WHEN occurredAt<? THEN CASE WHEN direction='IN' THEN quantity ELSE -quantity END ELSE 0 END) closingQuantity
      FROM inventory_ledger WHERE occurredAt<?${warehouseFilter} GROUP BY packagingId
    )
    SELECT pp.id packagingId,p.id productId,p.sku productSku,pp.sku,pp.name packagingName,pp.unit,p.name productName,p.category,
      COALESCE(o.quantity,0)+COALESCE(m.openingQuantity,0) openingQuantity,
      COALESCE(m.inboundQuantity,0) inboundQuantity,COALESCE(m.outboundQuantity,0) outboundQuantity,
      COALESCE(m.inboundAssemblyQuantity,0) inboundAssemblyQuantity,COALESCE(m.outboundAssemblyQuantity,0) outboundAssemblyQuantity,
      COALESCE(m.outboundSaleQuantity,0) outboundSaleQuantity,
      COALESCE(o.quantity,0)+COALESCE(m.closingQuantity,0) closingQuantity
    FROM productpackagings pp JOIN products p ON p.id=pp.productId
    LEFT JOIN opening o ON o.packagingId=pp.id LEFT JOIN movements m ON m.packagingId=pp.id
    WHERE ${filters.join(" AND ")}
    HAVING ABS(openingQuantity)>0.00005 OR ABS(inboundQuantity)>0.00005 OR ABS(outboundQuantity)>0.00005 OR ABS(closingQuantity)>0.00005
    ORDER BY p.name,pp.name`,
			...params,
		);
	},
	itemLedger(query: {
		from: Date;
		toExclusive: Date;
		packagingId: number;
		warehouseId?: number;
	}) {
		return prisma.$queryRawUnsafe<any[]>(
			`SELECT l.id,l.occurredAt,l.documentCode,l.sourceType,l.sourceId,l.sourceLineId,l.reversalOfId,l.direction,l.quantity,l.unitCost,l.totalValue,l.warehouseId,w.name warehouseName,
      it.sourceModule sourceModule,
      CASE
        WHEN l.sourceType IN ('INVENTORY_DOCUMENT','INVENTORY_DOCUMENT_CANCEL') THEN CONCAT_WS(' · ',NULLIF(it.reason,''),NULLIF(it.note,''))
        WHEN l.sourceType IN ('ASSEMBLY_COMPONENT','ASSEMBLY_COMPONENT_CANCEL','ASSEMBLY_OUTPUT','ASSEMBLY_OUTPUT_CANCEL') THEN (SELECT CONCAT_WS(' · ',NULLIF(a.cancelReason,''),NULLIF(a.note,'')) FROM assembly_orders a WHERE a.id=l.sourceId)
        WHEN l.sourceType IN ('DISASSEMBLY_SOURCE','DISASSEMBLY_SOURCE_CANCEL','DISASSEMBLY_RECOVERY','DISASSEMBLY_RECOVERY_CANCEL') THEN (SELECT CONCAT_WS(' · ',NULLIF(d.cancelReason,''),NULLIF(d.note,'')) FROM disassembly_orders d WHERE d.id=l.sourceId)
        WHEN l.sourceType IN ('SALE','SALE_CANCEL','SALE_UNPOST') THEN (SELECT CONCAT_WS(' · ',NULLIF(so.cancelReason,''),NULLIF(so.note,'')) FROM sales_orders so WHERE so.id=l.sourceId)
        WHEN l.sourceType IN ('PURCHASE','PURCHASE_CANCEL') THEN (SELECT CONCAT_WS(' · ',NULLIF(pd.cancelReason,''),NULLIF(pd.description,'')) FROM purchase_documents pd WHERE pd.id=l.sourceId)
        WHEN l.sourceType IN ('SALES_RETURN','SALES_RETURN_CANCEL') THEN (SELECT CONCAT_WS(' · ',NULLIF(sr.cancelReason,''),NULLIF(sr.reason,'')) FROM sales_returns sr WHERE sr.id=l.sourceId)
        WHEN l.sourceType LIKE 'TRANSFER%' THEN (SELECT CONCAT_WS(' · ',NULLIF(wt.cancelReason,''),NULLIF(wt.note,'')) FROM warehouse_transfers wt WHERE wt.id=l.sourceId)
        WHEN l.sourceType LIKE 'STOCKTAKE%' THEN (SELECT CONCAT_WS(' · ',NULLIF(st.cancelReason,''),NULLIF(st.note,'')) FROM stocktakes st WHERE st.id=l.sourceId)
        WHEN l.sourceType LIKE 'PRODUCTION%' THEN (SELECT CONCAT_WS(' · ',NULLIF(po.cancelReason,''),NULLIF(po.note,'')) FROM productionorders po WHERE po.id=l.sourceId)
        WHEN l.sourceType IN ('OPENING','OPENING_CANCEL') THEN (SELECT CONCAT_WS(' · ',NULLIF(od.cancelReason,''),NULLIF(od.note,'')) FROM opening_inventory_documents od WHERE od.id=l.sourceId)
        ELSE NULL
      END description
      FROM inventory_ledger l JOIN warehouses w ON w.id=l.warehouseId
      LEFT JOIN inventorytransactions it ON it.id=l.sourceId AND l.sourceType IN ('INVENTORY_DOCUMENT','INVENTORY_DOCUMENT_CANCEL')
      WHERE l.packagingId=? AND l.occurredAt>=? AND l.occurredAt<? ${query.warehouseId ? "AND l.warehouseId=?" : ""}
      ORDER BY l.occurredAt,l.id`,
			query.packagingId,
			query.from,
			query.toExclusive,
			...(query.warehouseId ? [query.warehouseId] : []),
		);
	},
	itemOpening(query: {
		from: Date;
		packagingId: number;
		warehouseId?: number;
	}) {
		const warehouseFilter = query.warehouseId ? " AND warehouseId=?" : "";
		const args = [
			query.packagingId,
			...(query.warehouseId ? [query.warehouseId] : []),
			query.packagingId,
			query.from,
			...(query.warehouseId ? [query.warehouseId] : []),
		];
		return prisma.$queryRawUnsafe<any[]>(
			`SELECT
      COALESCE((SELECT SUM(quantity) FROM inventory_ledger_opening_balances WHERE packagingId=?${warehouseFilter}),0)+
      COALESCE((SELECT SUM(CASE WHEN direction='IN' THEN quantity ELSE -quantity END) FROM inventory_ledger WHERE packagingId=? AND occurredAt<?${warehouseFilter}),0) quantity,
      COALESCE((SELECT SUM(CASE WHEN direction='IN' THEN totalValue ELSE -totalValue END) FROM inventory_ledger WHERE packagingId=? AND occurredAt<?${warehouseFilter}),0) totalValue,
      COALESCE((SELECT SUM(quantity) FROM inventory_ledger_opening_balances WHERE packagingId=?${warehouseFilter}),0) baselineQuantity`,
			...args,
			query.packagingId,
			query.from,
			...(query.warehouseId ? [query.warehouseId] : []),
			query.packagingId,
			...(query.warehouseId ? [query.warehouseId] : []),
		);
	},
	async ledgerDocument(sourceType: string, sourceId: number) {
		const base = sourceType.replace(/_(CANCEL|UNPOST)$/, "");
		const packagings = `LEFT JOIN productpackagings pp ON pp.id=%PACKAGING% LEFT JOIN products p ON p.id=pp.productId`;
		const headerRows = async (sql: string, params: any[]) =>
			(await prisma.$queryRawUnsafe<any[]>(sql, ...params))[0] || null;
		const lineRows = (sql: string, packagingColumn: string, params: any[]) =>
			prisma.$queryRawUnsafe<any[]>(
				sql.replace("%PACKAGING%", packagingColumn),
				...params,
			);
		if (base === "OPENING") {
			const header = await headerRows(
				`SELECT od.code,'Tồn đầu kỳ' documentType,od.documentDate documentDate,od.status status,w.name warehouseName,od.note note,od.cancelReason cancelReason FROM opening_inventory_documents od LEFT JOIN warehouses w ON w.id=od.warehouseId WHERE od.id=?`,
				[sourceId],
			);
			if (!header) return null;
			header.lines = await lineRows(
				`SELECT l.packagingId,pp.sku,pp.name packagingName,p.name productName,pp.unit,l.quantity,l.unitCost,l.totalValue,l.note FROM opening_inventory_lines l ${packagings} WHERE l.documentId=? ORDER BY l.id`,
				"l.packagingId",
				[sourceId],
			);
			return header;
		}
		if (base === "INVENTORY_DOCUMENT") {
			const header = await headerRows(
				`SELECT it.code,CASE it.type WHEN 'IMPORT' THEN 'Phiếu nhập kho' ELSE 'Phiếu xuất kho' END documentType,it.transaction_date documentDate,it.documentStatus status,w.name warehouseName,it.recipient partnerName,CONCAT_WS(' · ',NULLIF(it.reason,''),NULLIF(it.note,'')) note,it.cancelReason cancelReason FROM inventorytransactions it LEFT JOIN warehouses w ON w.id=it.warehouseId WHERE it.id=?`,
				[sourceId],
			);
			if (!header) return null;
			header.lines = await lineRows(
				`SELECT l.packagingId,pp.sku,pp.name packagingName,p.name productName,pp.unit,l.quantity,l.unitCost,l.totalValue,l.note FROM inventorytransactiondetails l ${packagings} WHERE l.transactionId=? ORDER BY l.id`,
				"l.packagingId",
				[sourceId],
			);
			return header;
		}
		if (base === "STOCKTAKE") {
			const header = await headerRows(
				`SELECT st.code,'Phiếu kiểm kê' documentType,st.date documentDate,st.status status,w.name warehouseName,st.note note,st.cancelReason cancelReason FROM stocktakes st LEFT JOIN warehouses w ON w.id=st.warehouseId WHERE st.id=?`,
				[sourceId],
			);
			if (!header) return null;
			header.lines = await lineRows(
				`SELECT l.packagingId,pp.sku,pp.name packagingName,p.name productName,pp.unit,l.actual_qty quantity,l.expected_qty expectedQuantity,l.actual_qty actualQuantity,l.difference difference FROM stocktake_details l ${packagings} WHERE l.stocktakeId=? ORDER BY l.id`,
				"l.packagingId",
				[sourceId],
			);
			return header;
		}
		if (base === "PURCHASE") {
			const header = await headerRows(
				`SELECT pd.code,'Phiếu nhập mua hàng' documentType,pd.documentDate documentDate,pd.documentStatus status,s.name partnerName,pd.description note,pd.cancelReason cancelReason FROM purchase_documents pd LEFT JOIN suppliers s ON s.id=pd.supplierId WHERE pd.id=?`,
				[sourceId],
			);
			if (!header) return null;
			header.lines = await lineRows(
				`SELECT l.packagingId,pp.sku,pp.name packagingName,p.name productName,pp.unit,l.quantity,l.unitPrice unitCost,l.lineAmount totalValue,l.note FROM purchase_document_details l ${packagings} WHERE l.documentId=? ORDER BY l.id`,
				"l.packagingId",
				[sourceId],
			);
			return header;
		}
		if (base === "SALE") {
			const header = await headerRows(
				`SELECT so.code,'Đơn bán hàng' documentType,so.orderDate documentDate,so.status status,w.name warehouseName,c.name partnerName,so.note note,so.cancelReason cancelReason FROM sales_orders so LEFT JOIN warehouses w ON w.id=so.warehouseId LEFT JOIN customers c ON c.id=so.customerId WHERE so.id=?`,
				[sourceId],
			);
			if (!header) return null;
			header.lines = await lineRows(
				`SELECT l.packagingId,pp.sku,pp.name packagingName,p.name productName,pp.unit,l.quantity,l.unitPrice unitCost,l.lineTotal totalValue,l.note FROM sales_order_details l ${packagings} WHERE l.orderId=? ORDER BY l.id`,
				"l.packagingId",
				[sourceId],
			);
			return header;
		}
		if (base === "SALES_RETURN") {
			const header = await headerRows(
				`SELECT sr.code,'Phiếu trả hàng bán' documentType,sr.returnDate documentDate,sr.status status,w.name warehouseName,c.name partnerName,sr.reason note,sr.cancelReason cancelReason FROM sales_returns sr LEFT JOIN warehouses w ON w.id=sr.warehouseId LEFT JOIN customers c ON c.id=sr.customerId WHERE sr.id=?`,
				[sourceId],
			);
			if (!header) return null;
			header.lines = await lineRows(
				`SELECT l.packagingId,pp.sku,pp.name packagingName,p.name productName,pp.unit,l.quantity,l.unitPrice unitCost,l.lineTotal totalValue,l.note FROM sales_return_lines l ${packagings} WHERE l.salesReturnId=? ORDER BY l.id`,
				"l.packagingId",
				[sourceId],
			);
			return header;
		}
		if (sourceType.startsWith("TRANSFER")) {
			const header = await headerRows(
				`SELECT wt.code,'Phiếu chuyển kho' documentType,wt.transferDate documentDate,wt.status status,CONCAT(fw.name,' → ',tw.name) partnerName,wt.note note,wt.cancelReason cancelReason FROM warehouse_transfers wt LEFT JOIN warehouses fw ON fw.id=wt.fromWarehouseId LEFT JOIN warehouses tw ON tw.id=wt.toWarehouseId WHERE wt.id=?`,
				[sourceId],
			);
			if (!header) return null;
			header.lines = await lineRows(
				`SELECT l.packagingId,pp.sku,pp.name packagingName,p.name productName,pp.unit,l.quantity,l.unitCost,l.totalValue,l.note FROM warehouse_transfer_details l ${packagings} WHERE l.transferId=? ORDER BY l.id`,
				"l.packagingId",
				[sourceId],
			);
			return header;
		}
		if (sourceType.startsWith("PRODUCTION")) {
			const header = await headerRows(
				`SELECT po.code,'Lệnh sản xuất' documentType,COALESCE(po.order_date,DATE_FORMAT(po.completedAt,'%Y-%m-%d')) documentDate,po.status status,w.name warehouseName,p.name partnerName,po.note note,po.cancelReason cancelReason FROM productionorders po LEFT JOIN warehouses w ON w.id=po.warehouseId LEFT JOIN products p ON p.id=po.productId WHERE po.id=?`,
				[sourceId],
			);
			if (!header) return null;
			header.lines = await lineRows(
				`SELECT l.packagingId,pp.sku,pp.name packagingName,p.name productName,pp.unit,l.actual_quantity quantity,l.quantity plannedQuantity,l.actual_quantity actualQuantity,l.unitCost,l.totalValue,l.note FROM productiondetails l ${packagings} WHERE l.orderId=? ORDER BY l.id`,
				"l.packagingId",
				[sourceId],
			);
			return header;
		}
		if (base === "ASSEMBLY_COMPONENT" || base === "ASSEMBLY_OUTPUT") {
			const header = await headerRows(
				`SELECT a.code,'Lệnh lắp ráp' documentType,a.orderDate documentDate,a.status status,CONCAT(cw.name,' → ',ow.name) partnerName,a.note note,a.cancelReason cancelReason FROM assembly_orders a LEFT JOIN warehouses cw ON cw.id=a.componentWarehouseId LEFT JOIN warehouses ow ON ow.id=a.outputWarehouseId WHERE a.id=?`,
				[sourceId],
			);
			if (!header) return null;
			header.lines =
				base === "ASSEMBLY_COMPONENT"
					? await lineRows(
							`SELECT l.componentPackagingId packagingId,pp.sku,pp.name packagingName,p.name productName,pp.unit,l.actualQuantity quantity,l.plannedQuantity,l.actualQuantity,l.unitCost,l.totalValue,l.note FROM assembly_order_lines l ${packagings} WHERE l.orderId=? ORDER BY l.id`,
							"l.componentPackagingId",
							[sourceId],
						)
					: await lineRows(
							`SELECT l.outputPackagingId packagingId,pp.sku,pp.name packagingName,p.name productName,pp.unit,l.actualQuantity quantity,l.plannedQuantity,l.actualQuantity,l.unitCost,l.totalValue,l.note FROM assembly_order_outputs l ${packagings} WHERE l.orderId=? ORDER BY l.id`,
							"l.outputPackagingId",
							[sourceId],
						);
			return header;
		}
		if (base === "DISASSEMBLY_SOURCE" || base === "DISASSEMBLY_RECOVERY") {
			const header = await headerRows(
				`SELECT d.code,'Lệnh tháo dỡ' documentType,d.orderDate documentDate,d.status status,CONCAT(sw.name,' → ',rw.name) partnerName,d.note note,d.cancelReason cancelReason FROM disassembly_orders d LEFT JOIN warehouses sw ON sw.id=d.sourceWarehouseId LEFT JOIN warehouses rw ON rw.id=d.recoveryWarehouseId WHERE d.id=?`,
				[sourceId],
			);
			if (!header) return null;
			header.lines =
				base === "DISASSEMBLY_SOURCE"
					? await lineRows(
							`SELECT l.sourcePackagingId packagingId,pp.sku,pp.name packagingName,p.name productName,pp.unit,l.actualQuantity quantity,l.plannedQuantity,l.actualQuantity,l.unitCost,l.totalValue,l.note FROM disassembly_order_sources l ${packagings} WHERE l.orderId=? ORDER BY l.id`,
							"l.sourcePackagingId",
							[sourceId],
						)
					: await lineRows(
							`SELECT l.componentPackagingId packagingId,pp.sku,pp.name packagingName,p.name productName,pp.unit,l.actualQuantity quantity,l.plannedQuantity,l.actualQuantity,l.unitCost,l.totalValue,l.note FROM disassembly_order_lines l ${packagings} WHERE l.orderId=? ORDER BY l.id`,
							"l.componentPackagingId",
							[sourceId],
						);
			return header;
		}
		return null;
	},
	assemblyIssues(query: {
		from: Date;
		toExclusive: Date;
		warehouseId?: number;
		search?: string;
	}) {
		const clauses: string[] = [];
		const params: unknown[] = [
			query.from,
			query.toExclusive,
			query.from,
			query.toExclusive,
		];
		if (query.warehouseId) {
			clauses.push("oc.warehouseId=?");
			params.push(query.warehouseId);
		}
		if (query.search) {
			clauses.push(
				"(oc.orderCode LIKE ? OR oc.bomCode LIKE ? OR cp.sku LIKE ? OR cp.name LIKE ? OR cpr.name LIKE ? OR op.sku LIKE ? OR op.name LIKE ? OR opr.name LIKE ?)",
			);
			const value = `%${query.search}%`;
			params.push(value, value, value, value, value, value, value, value);
		}
		return prisma.$queryRawUnsafe<any[]>(
			`WITH issue_movements AS (
      SELECT l.occurredAt,l.documentCode,l.direction,l.quantity,l.totalValue,l.packagingId componentPackagingId,l.warehouseId,
        a.id orderId,a.code orderCode,a.orderDate,a.bomCode,a.bomVersion,a.outputPackagingId,
        COALESCE(line.plannedQuantity,0) plannedQuantity
      FROM inventory_ledger l
      JOIN assembly_orders a ON a.id=l.sourceId AND a.sourceModule='ASSEMBLY_V1'
      LEFT JOIN assembly_order_lines line ON line.id=l.sourceLineId AND line.orderId=a.id
      WHERE l.sourceType IN ('ASSEMBLY_COMPONENT','ASSEMBLY_COMPONENT_CANCEL') AND l.occurredAt>=? AND l.occurredAt<?
      UNION ALL
      SELECT l.occurredAt,l.documentCode,l.direction,l.quantity,l.totalValue,l.packagingId,l.warehouseId,
        a.id,a.code,a.orderDate,a.bomCode,a.bomVersion,a.outputPackagingId,
        COALESCE(line.plannedQuantity,0)
      FROM assembly_order_document_links link
      JOIN assembly_orders a ON a.id=link.orderId AND a.sourceModule='ASSEMBLY_V1'
      JOIN inventory_ledger l ON l.sourceId=link.linkedId AND l.sourceType IN ('INVENTORY_DOCUMENT','INVENTORY_DOCUMENT_CANCEL')
      LEFT JOIN assembly_order_lines line ON line.orderId=a.id AND line.componentPackagingId=l.packagingId
      WHERE link.linkType='INVENTORY_ISSUE' AND l.occurredAt>=? AND l.occurredAt<?
    ), order_components AS (
      SELECT orderId,orderCode,orderDate,bomCode,bomVersion,outputPackagingId,componentPackagingId,warehouseId,
        MAX(plannedQuantity) plannedQuantity,
        SUM(CASE WHEN direction='OUT' THEN quantity ELSE -quantity END) issuedQuantity,
        SUM(CASE WHEN direction='OUT' THEN totalValue ELSE -totalValue END) totalValue,
        MAX(occurredAt) lastIssuedAt,
        GROUP_CONCAT(DISTINCT documentCode ORDER BY documentCode SEPARATOR ', ') documentCodes
      FROM issue_movements
      GROUP BY orderId,orderCode,orderDate,bomCode,bomVersion,outputPackagingId,componentPackagingId,warehouseId
    )
    SELECT oc.bomCode,oc.bomVersion,oc.outputPackagingId,op.sku outputSku,op.name outputPackagingName,opr.name outputProductName,
      oc.componentPackagingId,cp.sku componentSku,cp.name componentPackagingName,cpr.name componentProductName,cp.unit,
      oc.warehouseId,w.name warehouseName,
      COUNT(DISTINCT oc.orderId) orders,
      GROUP_CONCAT(DISTINCT oc.orderCode ORDER BY oc.orderCode SEPARATOR ', ') orderCodes,
      SUM(oc.plannedQuantity) plannedQuantity,
      SUM(oc.issuedQuantity) issuedQuantity,
      SUM(oc.totalValue) totalValue,
      MAX(oc.lastIssuedAt) lastIssuedAt,
      GROUP_CONCAT(DISTINCT oc.documentCodes ORDER BY oc.documentCodes SEPARATOR ', ') documentCodes
    FROM order_components oc
    JOIN productpackagings cp ON cp.id=oc.componentPackagingId
    JOIN products cpr ON cpr.id=cp.productId
    JOIN productpackagings op ON op.id=oc.outputPackagingId
    LEFT JOIN products opr ON opr.id=op.productId
    JOIN warehouses w ON w.id=oc.warehouseId
    ${clauses.length ? `WHERE ${clauses.join(" AND ")}` : ""}
    GROUP BY oc.bomCode,oc.bomVersion,oc.outputPackagingId,op.sku,op.name,opr.name,oc.componentPackagingId,cp.sku,cp.name,cpr.name,cp.unit,oc.warehouseId,w.name
    HAVING ABS(issuedQuantity)>0.00005
    ORDER BY opr.name,op.name,cpr.name,cp.name,w.name`,
			...params,
		);
	},
	packaging(id: number) {
		return prisma.productpackagings.findUnique({
			where: { id },
			include: { products: true },
		});
	},
	salesProfit(query: {
		from: string;
		to: string;
		warehouseId?: number;
		customerId?: number;
		search?: string;
	}) {
		const clauses = [
				"so.status='FULFILLED'",
				"so.orderDate>=?",
				"so.orderDate<=?",
			],
			params: unknown[] = [query.from, query.to];
		if (query.warehouseId) {
			clauses.push("so.warehouseId=?");
			params.push(query.warehouseId);
		}
		if (query.customerId) {
			clauses.push("so.customerId=?");
			params.push(query.customerId);
		}
		if (query.search) {
			clauses.push("(so.code LIKE ? OR c.name LIKE ?)");
			const value = `%${query.search}%`;
			params.push(value, value);
		}
		return prisma.$queryRawUnsafe<any[]>(
			`SELECT so.id,so.code,so.orderDate,so.customerId,c.code customerCode,c.name customerName,so.warehouseId,w.name warehouseName,
      COALESCE(SUM(sod.quantity*sod.unitPrice),0) grossSales,COALESCE(SUM(sod.quantity*sod.unitPrice-sod.lineTotal),0) discountAmount,
      COALESCE(SUM(sod.lineTotal),0)-COALESCE(ret.returnSubtotal,0) netRevenue,
      COALESCE(SUM(sod.costAmount),0)-COALESCE(ret.returnCost,0) cogs,so.taxAmount-COALESCE(ret.returnTax,0) taxAmount
      FROM sales_orders so JOIN customers c ON c.id=so.customerId JOIN warehouses w ON w.id=so.warehouseId JOIN sales_order_details sod ON sod.orderId=so.id
      LEFT JOIN (SELECT originalSalesOrderId,SUM(subtotal) returnSubtotal,SUM(taxAmount) returnTax,SUM(costAmount) returnCost FROM sales_returns WHERE status='POSTED' GROUP BY originalSalesOrderId) ret ON ret.originalSalesOrderId=so.id
      WHERE ${clauses.join(" AND ")} GROUP BY so.id,so.code,so.orderDate,so.customerId,c.code,c.name,so.warehouseId,w.name,so.taxAmount,ret.returnSubtotal,ret.returnTax,ret.returnCost ORDER BY so.orderDate,so.id`,
			...params,
		);
	},
	productionVariance(query: {
		from: Date;
		toExclusive: Date;
		warehouseId?: number;
		search?: string;
	}) {
		const clauses = [
			"po.sourceModule='PRODUCTION_V1'",
			"po.status='COMPLETED'",
			"po.completedAt>=?",
			"po.completedAt<?",
		];
		const params: unknown[] = [query.from, query.toExclusive];
		if (query.warehouseId) {
			clauses.push("po.warehouseId=?");
			params.push(query.warehouseId);
		}
		if (query.search) {
			clauses.push(
				"(po.code LIKE ? OR p.name LIKE ? OR mp.name LIKE ? OR mpp.name LIKE ? OR mpp.sku LIKE ?)",
			);
			const value = `%${query.search}%`;
			params.push(value, value, value, value, value);
		}
		return prisma.$queryRawUnsafe<any[]>(
			`SELECT po.id orderId,po.code,po.completedAt,po.warehouseId,w.name warehouseName,
      po.productId,p.name productName,COALESCE(NULLIF(po.target_sachets,0),outputs.plannedOutput,0) plannedOutput,COALESCE(outputs.actualOutput,0) actualOutput,
      pom.id materialId,pom.packagingId,mpp.sku,mpp.name packagingName,mpp.unit,mp.name materialName,
      pom.plannedQuantity,pom.actualQuantity,pom.unitCost,pom.totalValue
      FROM productionorders po
      JOIN products p ON p.id=po.productId JOIN warehouses w ON w.id=po.warehouseId
      JOIN production_order_materials_v1 pom ON pom.orderId=po.id
      JOIN productpackagings mpp ON mpp.id=pom.packagingId JOIN products mp ON mp.id=mpp.productId
      LEFT JOIN (SELECT pd.orderId,SUM(pd.quantity*COALESCE(pp.packCount,1)) plannedOutput,SUM(pd.actual_quantity*COALESCE(pp.packCount,1)) actualOutput FROM productiondetails pd JOIN productpackagings pp ON pp.id=pd.packagingId GROUP BY pd.orderId) outputs ON outputs.orderId=po.id
      WHERE ${clauses.join(" AND ")} ORDER BY po.completedAt,po.id,mp.name,mpp.name`,
			...params,
		);
	},
	salesByCustomer(query: {
		from: string;
		to: string;
		warehouseId?: number;
		customerId?: number;
		groupId?: number;
		search?: string;
	}) {
		const inner: string[] = [
				"so.status='FULFILLED'",
				"so.orderDate>=?",
				"so.orderDate<=?",
			],
			innerParams: unknown[] = [query.from, query.to];
		if (query.warehouseId) {
			inner.push("so.warehouseId=?");
			innerParams.push(query.warehouseId);
		}
		if (query.customerId) {
			inner.push("so.customerId=?");
			innerParams.push(query.customerId);
		}
		const outer: string[] = [],
			outerParams: unknown[] = [];
		if (query.groupId) {
			outer.push("cg.id=?");
			outerParams.push(query.groupId);
		}
		if (query.search) {
			outer.push("(c.name LIKE ? OR c.code LIKE ?)");
			const value = `%${query.search}%`;
			outerParams.push(value, value);
		}
		return prisma.$queryRawUnsafe<any[]>(
			`SELECT c.id customerId, c.code customerCode, c.name customerName,
      cg.id groupId, cg.name groupName,
      COUNT(*) orders, SUM(o.grossSales) grossSales, SUM(o.discountAmount) discountAmount,
      SUM(o.lineTotal)-COALESCE(r.returnSubtotal,0) netRevenue,
      SUM(o.taxAmount)-COALESCE(r.returnTax,0) taxAmount,
      SUM(o.costAmount)-COALESCE(r.returnCost,0) cogs
      FROM customers c LEFT JOIN customer_groups cg ON cg.id=c.groupId
      JOIN (SELECT so.customerId, so.id orderId, so.taxAmount,
        SUM(sod.quantity*sod.unitPrice) grossSales,
        SUM(sod.quantity*sod.unitPrice-sod.lineTotal) discountAmount,
        SUM(sod.lineTotal) lineTotal, SUM(sod.costAmount) costAmount
        FROM sales_orders so JOIN sales_order_details sod ON sod.orderId=so.id
        WHERE ${inner.join(" AND ")} GROUP BY so.customerId, so.id, so.taxAmount) o ON o.customerId=c.id
      LEFT JOIN (SELECT customerId, SUM(subtotal) returnSubtotal, SUM(taxAmount) returnTax, SUM(costAmount) returnCost
        FROM sales_returns WHERE status='POSTED' GROUP BY customerId) r ON r.customerId=c.id
      ${outer.length ? `WHERE ${outer.join(" AND ")}` : ""}
      GROUP BY c.id, c.code, c.name, cg.id, cg.name, r.returnSubtotal, r.returnTax, r.returnCost
      ORDER BY netRevenue DESC`,
			...innerParams,
			...outerParams,
		);
	},
	salesByCustomerItems(query: {
		from: string;
		to: string;
		customerId: number;
		warehouseId?: number;
	}) {
		const salesClauses = [
				"so.status='FULFILLED'",
				"so.customerId=?",
				"so.orderDate>=?",
				"so.orderDate<=?",
			],
			salesParams: unknown[] = [query.customerId, query.from, query.to];
		const returnClauses = [
				"sr.status='POSTED'",
				"sr.customerId=?",
				"sr.returnDate>=?",
				"sr.returnDate<=?",
			],
			returnParams: unknown[] = [query.customerId, query.from, query.to];
		if (query.warehouseId) {
			salesClauses.push("so.warehouseId=?");
			salesParams.push(query.warehouseId);
			returnClauses.push("sr.warehouseId=?");
			returnParams.push(query.warehouseId);
		}
		return prisma.$queryRawUnsafe<any[]>(
			`SELECT sold.packagingId, sold.sku, sold.productName, sold.packagingName, sold.unit,
      sold.quantity-COALESCE(ret.quantity,0) quantity
      FROM (
        SELECT sod.packagingId, pp.sku, pp.name packagingName, pp.unit, p.name productName, SUM(sod.quantity) quantity
        FROM sales_order_details sod
        JOIN sales_orders so ON so.id=sod.orderId
        JOIN productpackagings pp ON pp.id=sod.packagingId
        JOIN products p ON p.id=pp.productId
        WHERE ${salesClauses.join(" AND ")}
        GROUP BY sod.packagingId, pp.sku, pp.name, pp.unit, p.name
      ) sold
      LEFT JOIN (
        SELECT srl.packagingId, SUM(srl.quantity) quantity
        FROM sales_return_lines srl
        JOIN sales_returns sr ON sr.id=srl.salesReturnId
        WHERE ${returnClauses.join(" AND ")}
        GROUP BY srl.packagingId
      ) ret ON ret.packagingId=sold.packagingId
      ORDER BY sold.productName, sold.packagingName`,
			...salesParams,
			...returnParams,
		);
	},
	salesByProduct(query: {
		from: string;
		to: string;
		warehouseId?: number;
		search?: string;
	}) {
		const clauses = [
				"so.status='FULFILLED'",
				"sod.lineType='SALE'",
				"so.orderDate>=?",
				"so.orderDate<=?",
			],
			params: unknown[] = [query.from, query.to];
		if (query.warehouseId) {
			clauses.push("so.warehouseId=?");
			params.push(query.warehouseId);
		}
		if (query.search) {
			clauses.push("(p.name LIKE ? OR pp.name LIKE ? OR pp.sku LIKE ?)");
			const value = `%${query.search}%`;
			params.push(value, value, value);
		}
		return prisma.$queryRawUnsafe<any[]>(
			`SELECT sod.packagingId, pp.sku, pp.name packagingName, pp.unit, p.name productName,
      SUM(sod.quantity) quantity, SUM(sod.quantity*sod.unitPrice) grossSales,
      SUM(sod.quantity*sod.unitPrice-sod.lineTotal) discountAmount,
      SUM(sod.lineTotal)-COALESCE(ret.returnTotal,0) netRevenue,
      SUM(sod.costAmount)-COALESCE(ret.returnCost,0) cogs
      FROM sales_order_details sod
      JOIN sales_orders so ON so.id=sod.orderId
      JOIN productpackagings pp ON pp.id=sod.packagingId
      JOIN products p ON p.id=pp.productId
      LEFT JOIN (SELECT srl.packagingId, SUM(srl.lineTotal) returnTotal, SUM(srl.costAmount) returnCost
        FROM sales_return_lines srl JOIN sales_returns sr ON sr.id=srl.salesReturnId
        WHERE sr.status='POSTED' GROUP BY srl.packagingId) ret ON ret.packagingId=sod.packagingId
      WHERE ${clauses.join(" AND ")}
      GROUP BY sod.packagingId, pp.sku, pp.name, pp.unit, p.name, ret.returnTotal, ret.returnCost
      ORDER BY netRevenue DESC`,
			...params,
		);
	},
	productionOverview(query: {
		from: Date;
		toExclusive: Date;
		warehouseId?: number;
		search?: string;
	}) {
		const clauses = [
				"po.sourceModule='PRODUCTION_V1'",
				"po.status='COMPLETED'",
				"po.completedAt>=?",
				"po.completedAt<?",
			],
			params: unknown[] = [query.from, query.toExclusive];
		if (query.warehouseId) {
			clauses.push("po.warehouseId=?");
			params.push(query.warehouseId);
		}
		if (query.search) {
			clauses.push(
				"(po.code LIKE ? OR p.name LIKE ? OR pp.name LIKE ? OR pp.sku LIKE ?)",
			);
			const value = `%${query.search}%`;
			params.push(value, value, value, value);
		}
		return prisma.$queryRawUnsafe<any[]>(
			`SELECT pp.id packagingId, pp.sku, pp.name packagingName, pp.unit, p.name productName,
      COUNT(DISTINCT po.id) orders,
      COALESCE(SUM(pd.quantity),0) plannedPacks,
      COALESCE(SUM(pd.actual_quantity),0) actualPacks,
      COALESCE(SUM(CASE WHEN COALESCE(ordPlanned.totalPlanned,0)>0 THEN po.total_powder_kg*pd.quantity/ordPlanned.totalPlanned ELSE 0 END),0) powderKg,
      COALESCE(SUM(CASE WHEN COALESCE(ordActual.totalUnits,0)>0 THEN
        GREATEST(COALESCE(ordMaterials.materialValue,0), COALESCE(ordIssued.issueValue,0))
        *(pd.actual_quantity*COALESCE(pp.packCount,1))/ordActual.totalUnits
      ELSE 0 END),0) materialValue
      FROM productiondetails pd
      JOIN productionorders po ON po.id=pd.orderId
      JOIN productpackagings pp ON pp.id=pd.packagingId
      JOIN products p ON p.id=pp.productId
      LEFT JOIN (SELECT orderId, SUM(quantity) totalPlanned FROM productiondetails GROUP BY orderId) ordPlanned ON ordPlanned.orderId=po.id
      LEFT JOIN (SELECT pd2.orderId, SUM(pd2.actual_quantity*COALESCE(pp2.packCount,1)) totalUnits FROM productiondetails pd2 JOIN productpackagings pp2 ON pp2.id=pd2.packagingId GROUP BY pd2.orderId) ordActual ON ordActual.orderId=po.id
      LEFT JOIN (SELECT orderId, SUM(totalValue) materialValue FROM production_order_materials_v1 GROUP BY orderId) ordMaterials ON ordMaterials.orderId=po.id
      LEFT JOIN (
        SELECT po2.id orderId, SUM(COALESCE(itd.totalValue, itd.quantity * itd.unitCost, 0)) issueValue
        FROM inventorytransactiondetails itd
        JOIN inventorytransactions it ON it.id = itd.transactionId
        JOIN productionorders po2 ON (
          itd.productionOrderId = po2.id
          OR itd.batchNumber = po2.code
          OR (
            (itd.productionOrderId IS NULL AND (itd.batchNumber IS NULL OR itd.batchNumber = ''))
            AND (
              it.note LIKE CONCAT('%', po2.code, '%')
              OR it.reason LIKE CONCAT('%', po2.code, '%')
            )
          )
        )
        WHERE it.type = 'EXPORT'
          AND it.documentStatus = 'POSTED'
          AND it.cancelledAt IS NULL
        GROUP BY po2.id
      ) ordIssued ON ordIssued.orderId = po.id
      WHERE ${clauses.join(" AND ")}
      GROUP BY pp.id, pp.sku, pp.name, pp.unit, p.name ORDER BY actualPacks DESC`,
			...params,
		);
	},
	assemblyCostOverview(query: {
		from: Date;
		toExclusive: Date;
		warehouseId?: number;
		search?: string;
	}) {
		const and: any[] = [];
		if (query.warehouseId) {
			and.push({
				OR: [
					{ componentWarehouseId: query.warehouseId },
					{ outputWarehouseId: query.warehouseId },
				],
			});
		}
		if (query.search) {
			and.push({
				OR: [
					{ code: { contains: query.search } },
					{ output: { name: { contains: query.search } } },
					{ output: { sku: { contains: query.search } } },
				],
			});
		}
		return prisma.assembly_orders.findMany({
			where: {
				sourceModule: "ASSEMBLY_V1",
				status: { in: ["POSTED", "COMPLETED"] },
				orderDate: { gte: query.from, lt: query.toExclusive },
				...(and.length ? { AND: and } : {}),
			},
			include: {
				output: { include: { products: true } },
				lines: {
					include: { component: { include: { products: true } } },
					orderBy: { id: "asc" },
				},
			},
			orderBy: [{ orderDate: "asc" }, { id: "asc" }],
		});
	},
	transfers(query: {
		from: string;
		to: string;
		warehouseId?: number;
		status?: string;
		search?: string;
	}) {
		const clauses = ["t.transferDate>=?", "t.transferDate<=?"],
			params: unknown[] = [query.from, query.to];
		if (query.warehouseId) {
			clauses.push("(t.fromWarehouseId=? OR t.toWarehouseId=?)");
			params.push(query.warehouseId, query.warehouseId);
		}
		if (query.status) {
			clauses.push("t.status=?");
			params.push(query.status);
		}
		if (query.search) {
			clauses.push("(t.code LIKE ? OR t.note LIKE ?)");
			const value = `%${query.search}%`;
			params.push(value, value);
		}
		return prisma.$queryRawUnsafe<any[]>(
			`SELECT t.id, t.code, t.transferDate, t.status, t.note,
      t.fromWarehouseId, fw.name fromWarehouseName, t.toWarehouseId, tw.name toWarehouseName,
      COUNT(td.id) lineCount, COALESCE(SUM(td.quantity),0) quantity
      FROM warehouse_transfers t
      JOIN warehouses fw ON fw.id=t.fromWarehouseId
      JOIN warehouses tw ON tw.id=t.toWarehouseId
      LEFT JOIN warehouse_transfer_details td ON td.transferId=t.id
      WHERE ${clauses.join(" AND ")}
      GROUP BY t.id, t.code, t.transferDate, t.status, t.note,
        t.fromWarehouseId, fw.name, t.toWarehouseId, tw.name
      ORDER BY t.transferDate DESC, t.id DESC LIMIT 500`,
			...params,
		);
	},
	purchasesBySupplier(query: {
		from: string;
		to: string;
		supplierId?: number;
		search?: string;
	}) {
		const clauses = [
				"p.documentStatus='POSTED'",
				"p.documentDate>=?",
				"p.documentDate<=?",
			],
			params: unknown[] = [query.from, query.to];
		if (query.supplierId) {
			clauses.push("p.supplierId=?");
			params.push(query.supplierId);
		}
		if (query.search) {
			clauses.push("(s.name LIKE ? OR s.code LIKE ? OR p.code LIKE ?)");
			const value = `%${query.search}%`;
			params.push(value, value, value);
		}
		return prisma.$queryRawUnsafe<any[]>(
			`SELECT s.id supplierId, s.code supplierCode, s.name supplierName,
      COUNT(DISTINCT p.id) documents,
      COALESCE(SUM(p.goodsAmount),0) goodsAmount, COALESCE(SUM(p.taxAmount),0) taxAmount,
      COALESCE(SUM(p.totalAmount),0) totalAmount, COALESCE(SUM(p.paidAmount),0) paidAmount
      FROM purchase_documents p JOIN suppliers s ON s.id=p.supplierId
      WHERE ${clauses.join(" AND ")}
      GROUP BY s.id, s.code, s.name ORDER BY totalAmount DESC`,
			...params,
		);
	},
	purchasesByProduct(query: {
		from: string;
		to: string;
		warehouseId?: number;
		search?: string;
	}) {
		const clauses = [
				"p.documentStatus='POSTED'",
				"p.documentDate>=?",
				"p.documentDate<=?",
			],
			params: unknown[] = [query.from, query.to];
		if (query.warehouseId) {
			clauses.push("pdd.warehouseId=?");
			params.push(query.warehouseId);
		}
		if (query.search) {
			clauses.push("(pr.name LIKE ? OR pp.name LIKE ? OR pp.sku LIKE ?)");
			const value = `%${query.search}%`;
			params.push(value, value, value);
		}
		return prisma.$queryRawUnsafe<any[]>(
			`SELECT pdd.packagingId, pp.sku, pp.name packagingName, pp.unit, pr.name productName,
      COUNT(DISTINCT p.id) documents, COALESCE(SUM(pdd.quantity),0) quantity,
      COALESCE(SUM(pdd.lineAmount),0) goodsAmount, COALESCE(SUM(pdd.taxAmount),0) taxAmount,
      COALESCE(SUM(pdd.lineAmount+pdd.taxAmount),0) totalAmount,
      COALESCE(SUM(pdd.quantity*pdd.unitPrice),0)/NULLIF(SUM(pdd.quantity),0) avgUnitPrice
      FROM purchase_document_details pdd
      JOIN purchase_documents p ON p.id=pdd.documentId
      JOIN productpackagings pp ON pp.id=pdd.packagingId JOIN products pr ON pr.id=pp.productId
      WHERE ${clauses.join(" AND ")}
      GROUP BY pdd.packagingId, pp.sku, pp.name, pp.unit, pr.name ORDER BY totalAmount DESC`,
			...params,
		);
	},
	salesReturns(query: {
		from: Date;
		toExclusive: Date;
		warehouseId?: number;
		customerId?: number;
		status?: string;
		search?: string;
	}) {
		const clauses = ["sr.returnDate>=?", "sr.returnDate<?"],
			params: unknown[] = [query.from, query.toExclusive];
		if (query.warehouseId) {
			clauses.push("sr.warehouseId=?");
			params.push(query.warehouseId);
		}
		if (query.customerId) {
			clauses.push("sr.customerId=?");
			params.push(query.customerId);
		}
		if (query.status) {
			clauses.push("sr.status=?");
			params.push(query.status);
		}
		if (query.search) {
			clauses.push(
				"(sr.code LIKE ? OR c.name LIKE ? OR o.code LIKE ? OR sr.reason LIKE ?)",
			);
			const value = `%${query.search}%`;
			params.push(value, value, value, value);
		}
		return prisma.$queryRawUnsafe<any[]>(
			`SELECT sr.id, sr.code, sr.returnDate, sr.status, sr.reason, sr.settlementType,
      sr.subtotal, sr.taxAmount, sr.totalAmount, sr.costAmount,
      c.id customerId, c.code customerCode, c.name customerName,
      w.name warehouseName, o.code originalOrderCode, COUNT(srl.id) lineCount
      FROM sales_returns sr
      JOIN customers c ON c.id=sr.customerId JOIN warehouses w ON w.id=sr.warehouseId JOIN sales_orders o ON o.id=sr.originalSalesOrderId
      LEFT JOIN sales_return_lines srl ON srl.salesReturnId=sr.id
      WHERE ${clauses.join(" AND ")}
      GROUP BY sr.id, sr.code, sr.returnDate, sr.status, sr.reason, sr.settlementType, sr.subtotal, sr.taxAmount, sr.totalAmount, sr.costAmount, c.id, c.code, c.name, w.name, o.code
      ORDER BY sr.returnDate DESC, sr.id DESC LIMIT 1000`,
			...params,
		);
	},
	stockOnHand(query: {
		warehouseId?: number;
		category?: string;
		search?: string;
	}) {
		const clauses: string[] = ["1=1"],
			params: unknown[] = [];
		if (query.warehouseId) {
			clauses.push("pw.warehouseId=?");
			params.push(query.warehouseId);
		}
		if (query.category) {
			clauses.push("pr.category=?");
			params.push(query.category);
		}
		if (query.search) {
			clauses.push("(pr.name LIKE ? OR pp.name LIKE ? OR pp.sku LIKE ?)");
			const value = `%${query.search}%`;
			params.push(value, value, value);
		}
		return prisma.$queryRawUnsafe<any[]>(
			`SELECT pp.id packagingId, pp.sku, pp.name packagingName, pp.unit, COALESCE(pp.min_stock,0) minStock,
      pr.id productId, pr.name productName, pr.category,
      COALESCE(SUM(pw.stock_quantity),0) stockQuantity,
      COALESCE(price.lastPrice,0) unitCost,
      COALESCE(SUM(pw.stock_quantity),0)*COALESCE(price.lastPrice,0) stockValue
      FROM productpackagings pp JOIN products pr ON pr.id=pp.productId
      LEFT JOIN productwarehouses pw ON pw.packagingId=pp.id
      LEFT JOIN (SELECT pdd.packagingId, pdd.unitPrice lastPrice FROM purchase_document_details pdd
        JOIN (SELECT packagingId, MAX(id) maxId FROM purchase_document_details GROUP BY packagingId) latest ON latest.maxId=pdd.id) price ON price.packagingId=pp.id
      WHERE ${clauses.join(" AND ")}
      GROUP BY pp.id, pp.sku, pp.name, pp.unit, pp.min_stock, pr.id, pr.name, pr.category, price.lastPrice
      ORDER BY stockValue DESC`,
			...params,
		);
	},
	salesInRange(from: string, to: string) {
		return prisma.$queryRawUnsafe<any[]>(
			`SELECT COALESCE(SUM(so.totalAmount),0) revenue, COALESCE(SUM(so.taxAmount),0) tax
      FROM sales_orders so WHERE so.status='FULFILLED' AND so.orderDate>=? AND so.orderDate<=?`,
			from,
			to,
		);
	},
	cogsInRange(from: string, to: string) {
		return prisma.$queryRawUnsafe<any[]>(
			`SELECT COALESCE(SUM(sod.costAmount),0) cogs
      FROM sales_order_details sod JOIN sales_orders so ON so.id=sod.orderId
      WHERE so.status='FULFILLED' AND so.orderDate>=? AND so.orderDate<=?`,
			from,
			to,
		);
	},
	purchasesInRange(from: string, to: string) {
		return prisma.$queryRawUnsafe<any[]>(
			`SELECT COALESCE(SUM(p.totalAmount),0) total, COALESCE(SUM(p.paidAmount),0) paid
      FROM purchase_documents p WHERE p.documentStatus='POSTED' AND p.documentDate>=? AND p.documentDate<=?`,
			from,
			to,
		);
	},
	returnsInRange(from: Date, toExclusive: Date) {
		return prisma.$queryRawUnsafe<any[]>(
			`SELECT COALESCE(SUM(sr.totalAmount),0) total, COALESCE(SUM(sr.costAmount),0) cost
      FROM sales_returns sr WHERE sr.status='POSTED' AND sr.returnDate>=? AND sr.returnDate<?`,
			from,
			toExclusive,
		);
	},
	receivableOutstanding(asOf: Date) {
		return prisma.$queryRawUnsafe<any[]>(
			`SELECT COALESCE(SUM(amount),0) outstanding FROM receivable_transactions WHERE occurredAt<?`,
			asOf,
		);
	},
	payableOutstanding(asOf: Date) {
		return prisma.$queryRawUnsafe<any[]>(
			`SELECT COALESCE(SUM(amount),0) outstanding FROM payable_transactions WHERE occurredAt<?`,
			asOf,
		);
	},
	inventoryValueTotal() {
		return prisma.$queryRawUnsafe<
			any[]
		>(`SELECT COALESCE(SUM(x.stock*COALESCE(x.lastPrice,0)),0) value FROM (
      SELECT SUM(pw.stock_quantity) stock, (SELECT pdd.unitPrice FROM purchase_document_details pdd WHERE pdd.packagingId=pw.packagingId ORDER BY pdd.id DESC LIMIT 1) lastPrice
      FROM productwarehouses pw GROUP BY pw.packagingId) x`);
	},
	monthlyFinancial(months: number) {
		return prisma.$queryRawUnsafe<any[]>(
			`SELECT monthKey, SUM(revenue) revenue, SUM(cogs) cogs, SUM(purchases) purchases FROM (
      SELECT DATE_FORMAT(so.orderDate,'%Y-%m') monthKey, SUM(so.totalAmount) revenue, 0 cogs, 0 purchases
      FROM sales_orders so WHERE so.status='FULFILLED' AND so.orderDate>=DATE_SUB(CURDATE(), INTERVAL ? MONTH) GROUP BY DATE_FORMAT(so.orderDate,'%Y-%m')
      UNION ALL
      SELECT DATE_FORMAT(so.orderDate,'%Y-%m') monthKey, 0 revenue, SUM(sod.costAmount) cogs, 0 purchases
      FROM sales_order_details sod JOIN sales_orders so ON so.id=sod.orderId
      WHERE so.status='FULFILLED' AND so.orderDate>=DATE_SUB(CURDATE(), INTERVAL ? MONTH) GROUP BY DATE_FORMAT(so.orderDate,'%Y-%m')
      UNION ALL
      SELECT DATE_FORMAT(p.documentDate,'%Y-%m') monthKey, 0 revenue, 0 cogs, SUM(p.totalAmount) purchases
      FROM purchase_documents p WHERE p.documentStatus='POSTED' AND p.documentDate>=DATE_SUB(CURDATE(), INTERVAL ? MONTH) GROUP BY DATE_FORMAT(p.documentDate,'%Y-%m')
    ) data GROUP BY monthKey ORDER BY monthKey`,
			months,
			months,
			months,
		);
	},
	topCustomerDebts(limit: number) {
		return prisma.$queryRawUnsafe<any[]>(
			`SELECT c.id, c.code, c.name, COALESCE(SUM(r.amount),0) debt
      FROM customers c JOIN receivable_transactions r ON r.customerId=c.id
      GROUP BY c.id, c.code, c.name HAVING debt>0.005 ORDER BY debt DESC LIMIT ?`,
			limit,
		);
	},
	production(query: {
		from: Date;
		toExclusive: Date;
		warehouseId?: number;
		search?: string;
	}) {
		return prisma.productionorders.findMany({
			where: {
				sourceModule: "PRODUCTION_V1",
				status: "COMPLETED",
				completedAt: { gte: query.from, lt: query.toExclusive },
				...(query.warehouseId ? { warehouseId: query.warehouseId } : {}),
				...(query.search
					? {
							OR: [
								{ code: { contains: query.search } },
								{ batch_number: { contains: query.search } },
							],
						}
					: {}),
			},
			include: {
				products: true,
				productiondetails: true,
				production_order_materials_v1: true,
			},
			orderBy: [{ completedAt: "asc" }, { id: "asc" }],
		});
	},
	assembly(query: {
		from: Date;
		toExclusive: Date;
		warehouseId?: number;
		search?: string;
	}) {
		return prisma.assembly_orders.findMany({
			where: {
				sourceModule: "ASSEMBLY_V1",
				status: { in: ["POSTED", "COMPLETED"] },
				orderDate: { gte: query.from, lt: query.toExclusive },
				...(query.warehouseId
					? {
							OR: [
								{ componentWarehouseId: query.warehouseId },
								{ outputWarehouseId: query.warehouseId },
							],
						}
					: {}),
				...(query.search ? { code: { contains: query.search } } : {}),
			},
			include: { output: { include: { products: true } }, lines: true },
			orderBy: [{ orderDate: "asc" }, { id: "asc" }],
		});
	},
	disassembly(query: {
		from: Date;
		toExclusive: Date;
		warehouseId?: number;
		search?: string;
	}) {
		return prisma.disassembly_orders.findMany({
			where: {
				sourceModule: "DISASSEMBLY_V1",
				status: { in: ["POSTED", "COMPLETED"] },
				orderDate: { gte: query.from, lt: query.toExclusive },
				...(query.warehouseId
					? {
							OR: [
								{ sourceWarehouseId: query.warehouseId },
								{ recoveryWarehouseId: query.warehouseId },
							],
						}
					: {}),
				...(query.search ? { code: { contains: query.search } } : {}),
			},
			include: { source: { include: { products: true } }, lines: true },
			orderBy: [{ orderDate: "asc" }, { id: "asc" }],
		});
	},
};
