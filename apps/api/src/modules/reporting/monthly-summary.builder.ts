import ExcelJS from "exceljs";
import { promises as fs } from "node:fs";
import path from "node:path";
import { prisma } from "@challenge/database";
import { reportingRepository } from "./reporting.repository";

/**
 * Xuất báo cáo tổng hợp tháng theo file mẫu "Báo cáo tổng hợp Txx.yyyy.xlsx".
 * Gồm 14 sheet: bảng giá, xuất nhập tồn kho TP/NVL, các kênh bán hàng và tổng hợp.
 */

type MonthInfo = {
  month: string;
  year: number;
  monthNumber: number;
  from: string;
  to: string;
  next: string;
  fromDate: Date;
  nextDate: Date;
  period: string;
  label: string;
};

type ItemInfo = {
  packagingId: number;
  sku: string;
  productName: string;
  packagingName: string;
  unit: string;
  category: string;
  cost: number;
};

type ChannelKey =
  | "gift"
  | "baominh"
  | "shopee"
  | "driver"
  | "pkd"
  | "sampling"
  | "npp"
  | "ktt"
  | "retail"
  | "destroy";

type ChannelMeta = {
  sheet: string;
  title: string;
};

type ChannelRow = ItemInfo & {
  quantity: number;
  revenue: number;
};

type XntRow = ItemInfo & {
  openingQuantity: number;
  inboundQuantity: number;
  outboundQuantity: number;
  closingQuantity: number;
  assemblyOut: number;
  displayInbound: number;
  displayOutbound: number;
  projectionQuantity: number;
};

type SampleExportRow = {
  code: string;
  date: string;
  sku: string;
  productName: string;
  unit: string;
  quantity: number;
  cost: number;
  reason: string;
  note: string;
  recipient: string;
};

type ReportData = {
  info: MonthInfo;
  company: { name: string; address: string; taxCode: string; website: string };
  items: ItemInfo[];
  prices: {
    minimart: Map<number, number>;
    company: Map<number, number>;
    npp: Map<number, number>;
    driver: Map<number, number>;
  };
  xntTp: XntRow[];
  xntNvl: XntRow[];
  channels: Record<ChannelKey, Map<number, ChannelRow>>;
  channelMeta: Record<ChannelKey, ChannelMeta>;
  manualSampleQuantity: number;
  otherManualQuantity: number;
  sampleExports: SampleExportRow[];
};

type CompanyProfile = {
  name?: string | null;
  address?: string | null;
  taxCode?: string | null;
  website?: string | null;
};

const num = (value: unknown) => {
  const result = Number(value ?? 0);
  return Number.isFinite(result) ? result : 0;
};

const round = (value: number) => Math.round(value * 100) / 100;
const round4 = (value: number) => Math.round(value * 10000) / 10000;

const normalize = (value: unknown) =>
  String(value ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/g, "d")
    .replace(/Đ/g, "D")
    .replace(/\s+/g, " ")
    .trim()
    .toUpperCase();

const safeSheetName = (value: string, fallback: string) => {
  const cleaned = String(value || "")
    .replace(/[\[\]:*?\\]/g, " ")
    .replace(/\//g, "-")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 31)
    .trim();
  return cleaned || fallback;
};

const monthInfo = (month: string): MonthInfo => {
  const match = /^(\d{4})-(\d{2})$/.exec(month);
  if (!match) throw new Error("Tháng không hợp lệ. Định dạng đúng là YYYY-MM.");
  const year = Number(match[1]);
  const monthNumber = Number(match[2]);
  if (monthNumber < 1 || monthNumber > 12) throw new Error("Tháng không hợp lệ.");
  const lastDay = new Date(Date.UTC(year, monthNumber, 0)).getUTCDate();
  const nextMonth = new Date(Date.UTC(year, monthNumber, 1));
  const pad = (value: number) => String(value).padStart(2, "0");
  return {
    month,
    year,
    monthNumber,
    from: `${year}-${pad(monthNumber)}-01`,
    to: `${year}-${pad(monthNumber)}-${pad(lastDay)}`,
    next: `${nextMonth.getUTCFullYear()}-${pad(nextMonth.getUTCMonth() + 1)}-01`,
    fromDate: new Date(Date.UTC(year, monthNumber - 1, 1)),
    nextDate: new Date(Date.UTC(year, monthNumber, 1)),
    period: `Từ ngày 01/${pad(monthNumber)}/${year} - ${pad(lastDay)}/${pad(monthNumber)}/${year}`,
    label: `T${pad(monthNumber)}.${year}`,
  };
};

const previousMonth = (date = new Date()) => {
  const previous = new Date(date.getFullYear(), date.getMonth() - 1, 1);
  return `${previous.getFullYear()}-${String(previous.getMonth() + 1).padStart(2, "0")}`;
};

const findGroupBook = (
  groups: Array<{ code: string; name: string; priceBookId?: number | null }>,
  codes: string[],
  nameParts: string[],
) => {
  const group = groups.find(item => codes.includes(normalize(item.code)));
  if (group?.priceBookId) return group.priceBookId;
  return (
    groups.find(item => nameParts.some(part => normalize(item.name).includes(part)))?.priceBookId ??
    null
  );
};

const priceMap = (items: Array<{ packagingId: number; salePrice: unknown }>) => {
  const map = new Map<number, number>();
  for (const item of items) {
    const price = num(item.salePrice);
    if (price > 0) map.set(item.packagingId, price);
  }
  return map;
};

const costMapFromRows = (rows: Array<{ packagingId: number; unitCost: unknown }>) => {
  const map = new Map<number, number>();
  for (const row of rows) {
    const cost = num(row.unitCost);
    if (cost > 0) map.set(Number(row.packagingId), cost);
  }
  return map;
};

async function loadReportData(month: string): Promise<ReportData> {
  const info = monthInfo(month);

  const [
    company,
    warehouses,
    groups,
    customers,
    packagings,
    ledgerCostRows,
    purchaseCostRows,
    openingCostRows,
    costSheet,
  ] = await Promise.all([
      prisma.company_profiles.findFirst(),
      prisma.warehouses.findMany(),
      prisma.customer_groups.findMany({
        include: { priceBook: { include: { items: true } } },
      }),
      prisma.customers.findMany({ select: { id: true, name: true, groupId: true } }),
      prisma.productpackagings.findMany({
        where: { isActive: 1, deletedAt: null, products: { is: { isActive: 1 } } },
        include: { products: true },
      }),
      prisma.$queryRawUnsafe<Array<{ packagingId: number; unitCost: unknown }>>(
        `SELECT l.packagingId, l.unitCost
         FROM inventory_ledger l
         JOIN (
           SELECT packagingId, MAX(id) maxId
           FROM inventory_ledger
           WHERE direction='IN' AND unitCost IS NOT NULL AND unitCost > 0
           GROUP BY packagingId
         ) latest ON latest.maxId=l.id`,
      ),
      prisma.$queryRawUnsafe<Array<{ packagingId: number; unitPrice: unknown }>>(
        `SELECT pdd.packagingId, pdd.unitPrice
         FROM purchase_document_details pdd
         JOIN (
           SELECT packagingId, MAX(id) maxId
           FROM purchase_document_details
           GROUP BY packagingId
         ) latest ON latest.maxId=pdd.id`,
      ),
      prisma.$queryRawUnsafe<Array<{ packagingId: number; unitCost: unknown }>>(
        `SELECT oi.packagingId, oi.unitCost
         FROM opening_inventory_lines oi
         JOIN (
           SELECT packagingId, MAX(id) maxId
           FROM opening_inventory_lines
           WHERE unitCost IS NOT NULL AND unitCost > 0
           GROUP BY packagingId
         ) latest ON latest.maxId=oi.id`,
      ),
      // Lấy tất cả bảng giá thành đã chốt trước kỳ sau, mới nhất trước.
      // Nhờ vậy sản phẩm không sản xuất trong tháng vẫn có giá cost của
      // tháng gần nhất trước đó (carry-forward).
      prisma.product_cost_sheets.findMany({
        where: {
          status: "POSTED",
          toDate: { lt: info.nextDate },
        },
        orderBy: [{ postedAt: "desc" }, { id: "desc" }],
        take: 36,
        include: { lines: { select: { packagingId: true, unitCost: true, tier: true } } },
      }),
    ]);

  const profile = (company ?? {}) as CompanyProfile;
  const ledgerCost = costMapFromRows(ledgerCostRows);
  const purchaseCost = new Map<number, number>();
  for (const row of purchaseCostRows) {
    const cost = num(row.unitPrice);
    if (cost > 0) purchaseCost.set(Number(row.packagingId), cost);
  }
  const openingCost = new Map<number, number>();
  for (const row of openingCostRows) {
    const cost = num(row.unitCost);
    if (cost > 0) openingCost.set(Number(row.packagingId), cost);
  }
  const costingPackCost = new Map<number, number>();
  const costingAssemblyCost = new Map<number, number>();
  for (const sheet of costSheet) {
    const pack = new Map<number, number>();
    const assembly = new Map<number, number>();
    for (const line of sheet.lines) {
      const cost = num(line.unitCost);
      if (cost <= 0) continue;
      const target = line.tier === "ASSEMBLY" ? assembly : pack;
      const packagingId = Number(line.packagingId);
      target.set(packagingId, (target.get(packagingId) ?? 0) + cost);
    }
    for (const [packagingId, cost] of pack) {
      if (!costingPackCost.has(packagingId)) costingPackCost.set(packagingId, cost);
    }
    for (const [packagingId, cost] of assembly) {
      if (!costingAssemblyCost.has(packagingId))
        costingAssemblyCost.set(packagingId, cost);
    }
  }
  const costingCost = new Map<number, number>([...costingPackCost]);
  for (const [packagingId, cost] of costingAssemblyCost) {
    costingCost.set(packagingId, cost);
  }

  const bookById = new Map(
    groups
      .map(group => group.priceBook)
      .filter((book): book is NonNullable<typeof book> => Boolean(book))
      .map(book => [book.id, book]),
  );
  const fallbackBook = [...bookById.values()].find(book => book.isDefault) ?? null;
  const bookCost = new Map<number, number>();
  for (const book of bookById.values()) {
    for (const item of book.items) {
      const cost = num(item.costPrice);
      if (cost > 0 && !bookCost.has(item.packagingId)) bookCost.set(item.packagingId, cost);
    }
  }

  const costFor = (packagingId: number) => {
    const fromCosting = costingCost.get(packagingId) ?? 0;
    return (
      (fromCosting > 0 ? fromCosting : undefined) ??
      ledgerCost.get(packagingId) ??
      purchaseCost.get(packagingId) ??
      openingCost.get(packagingId) ??
      bookCost.get(packagingId) ??
      0
    );
  };

  const items: ItemInfo[] = packagings.map(packaging => ({
    packagingId: packaging.id,
    sku: packaging.sku || packaging.products?.sku || String(packaging.id),
    productName: packaging.products?.name || packaging.name,
    packagingName: packaging.name,
    unit: packaging.unit || "",
    category: packaging.products?.category || "",
    cost: costFor(packaging.id),
  }));
  const itemMap = new Map(items.map(item => [item.packagingId, item]));

  const minimartBookId = findGroupBook(groups, ["KL"], ["KHACH LE"]);
  const companyBookId = findGroupBook(groups, ["NB"], ["NOI BO"]);
  const nppBookId = findGroupBook(groups, ["NPP"], ["DAI LY", "NHA PHAN PHOI"]);
  const driverBookId = findGroupBook(groups, ["TX"], ["TAI XE"]);
  const bookItems = (bookId: number | null) =>
    bookId ? bookById.get(bookId)?.items ?? [] : fallbackBook?.items ?? [];

  const prices = {
    minimart: priceMap(bookItems(minimartBookId)),
    company: priceMap(bookItems(companyBookId)),
    npp: priceMap(bookItems(nppBookId)),
    driver: priceMap(bookItems(driverBookId)),
  };

  const customerName = (part: string) =>
    customers.find(customer => normalize(customer.name).includes(part))?.name;
  const exactCustomerName = (part: string) =>
    customers.find(customer => normalize(customer.name) === part)?.name;
  const groupName = (part: string) =>
    groups.find(group => normalize(group.name).includes(part))?.name;

  const channelMeta: Record<ChannelKey, ChannelMeta> = {
    gift: {
      sheet: safeSheetName(customerName("QUA TANG") || "Quà tặng", "Quà tặng"),
      title: "TỔNG HỢP XUẤT QUÀ TẶNG",
    },
    baominh: {
      sheet: safeSheetName(exactCustomerName("CA PHE BAO MINH") || "KM Bảo Minh", "KM Bảo Minh"),
      title: "TỔNG HỢP XUẤT HÀNG KHUYẾN MÃI BẢO MINH",
    },
    shopee: {
      sheet: safeSheetName(customerName("SHOPEE") || "Shopee", "Shopee"),
      title: "TỔNG HỢP XUẤT HÀNG SHOPEE",
    },
    driver: {
      sheet: safeSheetName(groupName("TAI XE") || "Tài xế", "Tài xế"),
      title: "TỔNG HỢP XUẤT TP TÀI XẾ",
    },
    pkd: {
      sheet: safeSheetName(customerName("PHONG KINH DOANH") || "PKD", "PKD"),
      title: "TỔNG HỢP XUẤT PKD",
    },
    sampling: {
      sheet: "Sampling",
      title: "TỔNG HỢP XUẤT SAMPLING",
    },
    npp: {
      sheet: safeSheetName(
        groupName("DAI LY") || groupName("NPP") || "NPP",
        "NPP",
      ),
      title: "TỔNG HỢP XUẤT HÀNG NHÀ PHÂN PHỐI/ ĐẠI LÝ",
    },
    ktt: {
      sheet: safeSheetName(
        customerName("KHO TRUNG TAM") || "KTT (THẢO)",
        "KTT (THẢO)",
      ),
      title: "TỔNG HỢP XUẤT HÀNG KHO TRUNG TÂM",
    },
    retail: {
      sheet: safeSheetName(exactCustomerName("KHACH LE") || "Khách lẻ", "Khách lẻ"),
      title: "TỔNG HỢP XUẤT HÀNG BÁN KHÁCH LẺ",
    },
    destroy: {
      sheet: "Xuất hủy",
      title: "TỔNG HỢP XUẤT HỦY",
    },
  };

  const tpWarehouse = warehouses.find(warehouse => normalize(warehouse.name).includes("THANH PHAM"));
  const nvlWarehouse = warehouses.find(warehouse => normalize(warehouse.name).includes("NGUYEN LIEU"));
  if (!tpWarehouse) throw new Error("Không tìm thấy kho thành phẩm");
  if (!nvlWarehouse) throw new Error("Không tìm thấy kho nguyên vật liệu");

  const [tpRaw, nvlRaw, assemblyRows, salesRows, returnRows, exportRows] = await Promise.all([
    reportingRepository.inventorySummary({
      from: info.fromDate,
      toExclusive: info.nextDate,
      warehouseId: tpWarehouse.id,
      category: "PRODUCT",
    }),
    reportingRepository.inventorySummary({
      from: info.fromDate,
      toExclusive: info.nextDate,
      warehouseId: nvlWarehouse.id,
      category: "MATERIAL",
    }),
    prisma.$queryRawUnsafe<Array<{ packagingId: number; quantity: unknown }>>(
      `SELECT itd.packagingId, SUM(itd.quantity) quantity
       FROM inventorytransactions it
       JOIN inventorytransactiondetails itd ON itd.transactionId=it.id
       WHERE it.documentStatus='POSTED'
         AND it.transaction_date>=? AND it.transaction_date<?
         AND it.type='EXPORT'
         AND it.reason LIKE 'Lắp ráp lệnh%'
       GROUP BY itd.packagingId`,
      info.from,
      info.next,
    ),
    prisma.$queryRawUnsafe<any[]>(
      `SELECT so.id orderId, so.code orderCode, so.note orderNote, so.orderDate,
         c.id customerId, c.code customerCode, c.name customerName,
         g.code groupCode, g.name groupName,
         sod.packagingId, pp.sku, pp.name packagingName, pp.unit, p.name productName, p.category,
         sod.quantity, sod.lineTotal, sod.costAmount
       FROM sales_orders so
       JOIN customers c ON c.id=so.customerId
       LEFT JOIN customer_groups g ON g.id=c.groupId
       JOIN sales_order_details sod ON sod.orderId=so.id
       JOIN productpackagings pp ON pp.id=sod.packagingId
       JOIN products p ON p.id=pp.productId
       WHERE so.status='FULFILLED' AND so.orderDate>=? AND so.orderDate<?
       ORDER BY so.orderDate, so.id`,
      info.from,
      info.nextDate,
    ),
    prisma.$queryRawUnsafe<any[]>(
      `SELECT c.id customerId, c.code customerCode, c.name customerName,
         g.code groupCode, g.name groupName, so.note orderNote,
         srl.packagingId, pp.sku, pp.name packagingName, pp.unit, p.name productName, p.category,
         SUM(srl.quantity) quantity
       FROM sales_returns sr
       JOIN customers c ON c.id=sr.customerId
       LEFT JOIN customer_groups g ON g.id=c.groupId
       LEFT JOIN sales_orders so ON so.id=sr.originalSalesOrderId
       JOIN sales_return_lines srl ON srl.salesReturnId=sr.id
       JOIN productpackagings pp ON pp.id=srl.packagingId
       JOIN products p ON p.id=pp.productId
       WHERE sr.status='POSTED' AND sr.returnDate>=? AND sr.returnDate<?
       GROUP BY c.id, c.code, c.name, g.code, g.name, so.note,
         srl.packagingId, pp.sku, pp.name, pp.unit, p.name, p.category`,
      info.from,
      info.next,
    ),
    prisma.$queryRawUnsafe<any[]>(
      `SELECT it.id, it.code, it.transaction_date, it.reason, it.warehouseId,
         it.note, it.recipient, it.sourceModule,
         itd.packagingId, pp.sku, pp.name packagingName, pp.unit, p.name productName, p.category,
         SUM(itd.quantity) quantity
       FROM inventorytransactions it
       JOIN inventorytransactiondetails itd ON itd.transactionId=it.id
       JOIN productpackagings pp ON pp.id=itd.packagingId
       JOIN products p ON p.id=pp.productId
       WHERE it.type='EXPORT' AND it.documentStatus='POSTED'
         AND it.transaction_date>=? AND it.transaction_date<?
         AND it.warehouseId=?
       GROUP BY it.id, it.code, it.transaction_date, it.reason, it.warehouseId,
         it.note, it.recipient, it.sourceModule,
         itd.packagingId, pp.sku, pp.name, pp.unit, p.name, p.category`,
      info.from,
      info.next,
      tpWarehouse.id,
    ),
  ]);

  const assemblyOut = new Map<number, number>();
  for (const row of assemblyRows) {
    assemblyOut.set(Number(row.packagingId), num(row.quantity));
  }

  const toXnt = (row: any): XntRow => {
    const item =
      itemMap.get(Number(row.packagingId)) ??
      ({
        packagingId: Number(row.packagingId),
        sku: row.sku || String(row.packagingId),
        productName: row.productName || row.packagingName || "",
        packagingName: row.packagingName || "",
        unit: row.unit || "",
        category: row.category || "",
        cost: 0,
      } satisfies ItemInfo);
    const openingQuantity = num(row.openingQuantity);
    const inboundQuantity = num(row.inboundQuantity);
    const outboundQuantity = num(row.outboundQuantity);
    const closingQuantity = openingQuantity + inboundQuantity - outboundQuantity;
    const assembly = assemblyOut.get(item.packagingId) ?? 0;
    return {
      ...item,
      openingQuantity,
      inboundQuantity,
      outboundQuantity,
      closingQuantity,
      assemblyOut: assembly,
      displayInbound: inboundQuantity - assembly,
      displayOutbound: outboundQuantity - assembly,
      projectionQuantity: num(row.projectionQuantity),
    };
  };

  const xntTp = tpRaw
    .map(toXnt)
    .filter(
      row =>
        row.openingQuantity !== 0 ||
        row.inboundQuantity !== 0 ||
        row.outboundQuantity !== 0 ||
        row.closingQuantity !== 0 ||
        row.assemblyOut !== 0 ||
        row.projectionQuantity !== 0,
    )
    .sort((a, b) => a.sku.localeCompare(b.sku, "vi"));

  const xntNvl = nvlRaw
    .map(toXnt)
    .filter(
      row =>
        row.openingQuantity !== 0 ||
        row.inboundQuantity !== 0 ||
        row.outboundQuantity !== 0 ||
        row.closingQuantity !== 0 ||
        row.projectionQuantity !== 0,
    )
    .sort((a, b) => a.sku.localeCompare(b.sku, "vi"));

  const channels: Record<ChannelKey, Map<number, ChannelRow>> = {
    gift: new Map(),
    baominh: new Map(),
    shopee: new Map(),
    driver: new Map(),
    pkd: new Map(),
    sampling: new Map(),
    npp: new Map(),
    ktt: new Map(),
    retail: new Map(),
    destroy: new Map(),
  };

  const addRow = (channel: ChannelKey, item: ItemInfo, quantity: number, revenue: number) => {
    if (!quantity) return;
    const bucket = channels[channel];
    const current = bucket.get(item.packagingId);
    if (current) {
      current.quantity += quantity;
      current.revenue += revenue;
    } else {
      bucket.set(item.packagingId, { ...item, quantity, revenue });
    }
  };

  const classifySale = (row: any): ChannelKey | null => {
    const note = normalize(row.orderNote);
    const customer = normalize(row.customerName);
    const group = normalize(row.groupName);
    if (customer.includes("KHO TRUNG TAM")) return "ktt";
    if (customer.includes("CA PHE BAO MINH")) return "baominh";
    if (customer.includes("QUA TANG")) return "gift";
    if (customer.includes("PHONG KINH DOANH")) return "pkd";
    if (customer.includes("SHOPEE")) return "shopee";
    if (note.includes("SAMPLING")) return "sampling";
    if (group.includes("TAI XE")) return "driver";
    if (group.includes("DAI LY") || group.includes("NPP")) return "npp";
    if (customer === "KHACH LE") return "retail";
    return null;
  };

  for (const row of salesRows) {
    const channel = classifySale(row);
    if (!channel) continue;
    const item = itemMap.get(Number(row.packagingId));
    if (!item) continue;
    addRow(channel, item, num(row.quantity), num(row.lineTotal));
  }

  // Báo cáo theo khách hàng trừ số lượng đã trả lại, nên các sheet kênh cũng net theo.
  for (const row of returnRows) {
    const channel = classifySale(row);
    if (!channel) continue;
    const item = itemMap.get(Number(row.packagingId));
    if (!item) continue;
    addRow(channel, item, -num(row.quantity), 0);
  }

  const classifyExport = (row: any): ChannelKey | null => {
    const reason = normalize(row.reason);
    if (reason.includes("HET DATE") || reason.includes("BE VO") || reason.includes("HUY") || reason.includes("HONG")) {
      return "destroy";
    }
    if (reason.includes("QUA")) return "gift";
    return null;
  };

  for (const row of exportRows) {
    const channel = classifyExport(row);
    if (!channel) continue;
    if (normalize(row.category) !== "PRODUCT") continue;
    const item = itemMap.get(Number(row.packagingId));
    if (!item) continue;
    addRow(channel, item, num(row.quantity), 0);
  }

  const manualSampleQuantity = exportRows
    .filter(row => {
      const reason = normalize(row.reason);
      return reason.includes("MAU") || reason.includes("SAMPLING");
    })
    .reduce((sum, row) => sum + num(row.quantity), 0);
  const otherManualQuantity = exportRows
    .filter(row => {
      const reason = normalize(row.reason);
      return (
        !reason.includes("BAN HANG") &&
        !reason.includes("LAP RAP") &&
        !reason.includes("MAU") &&
        !reason.includes("SAMPLING") &&
        !reason.includes("HET DATE") &&
        !reason.includes("BE VO") &&
        !reason.includes("HUY") &&
        !reason.includes("HONG") &&
        !reason.includes("QUA")
      );
    })
    .reduce((sum, row) => sum + num(row.quantity), 0);

  const sampleExports: SampleExportRow[] = exportRows
    .filter(row => {
      const reason = normalize(row.reason);
      return (
        (reason.includes("MAU") || reason.includes("SAMPLING")) &&
        normalize(row.category) === "PRODUCT"
      );
    })
    .map(row => {
      const item = itemMap.get(Number(row.packagingId));
      return {
        code: row.code || "",
        date: String(row.transaction_date || "").slice(0, 10),
        sku: item?.sku || row.sku || "",
        productName: item?.productName || row.productName || "",
        unit: item?.unit || row.unit || "",
        quantity: num(row.quantity),
        cost: item?.cost || 0,
        reason: row.reason || "",
        note: row.note || "",
        recipient: row.recipient || "",
      };
    })
    .sort(
      (a, b) =>
        a.date.localeCompare(b.date) ||
        a.code.localeCompare(b.code) ||
        a.sku.localeCompare(b.sku, "vi"),
    );

  return {
    info,
    company: {
      name: profile.name || "CÔNG TY TNHH SẢN XUẤT THƯƠNG MẠI DỊCH VỤ CHALLENGE",
      address: profile.address || "",
      taxCode: profile.taxCode || "",
      website: profile.website || "",
    },
    items,
    prices,
    xntTp,
    xntNvl,
    channels,
    channelMeta,
    manualSampleQuantity,
    otherManualQuantity,
    sampleExports,
  };
}

const THIN = { style: "thin" as const, color: { argb: "FFB7B7B7" } };
const FONT_NAME = "Times New Roman";

const borderCell = (cell: ExcelJS.Cell) => {
  cell.border = { top: THIN, left: THIN, bottom: THIN, right: THIN };
};

const fontCell = (cell: ExcelJS.Cell, size = 11, bold = false) => {
  cell.font = { name: FONT_NAME, size, bold };
};

const alignCell = (
  cell: ExcelJS.Cell,
  horizontal: ExcelJS.Alignment["horizontal"],
  wrapText = false,
) => {
  cell.alignment = { horizontal, vertical: "middle", wrapText };
};

const merge = (ws: ExcelJS.Worksheet, range: string) => {
  ws.mergeCells(range);
};

const writeCompanyHeader = (
  ws: ExcelJS.Worksheet,
  data: ReportData,
  lastColumn: string,
  title: string,
  options: { titleRow: number; periodRow: number; headerRow: number; compact?: boolean },
) => {
  const { titleRow, periodRow, compact = false } = options;
  const lines = compact
    ? [data.company.name, data.company.address]
    : [
        data.company.name,
        data.company.address,
        data.company.taxCode ? `Mã số thuế: ${data.company.taxCode}` : "",
        data.company.website ? `Website: ${data.company.website}` : "",
      ];
  lines.forEach((line, index) => {
    if (!line) return;
    const row = index + 1;
    merge(ws, `A${row}:${lastColumn}${row}`);
    const cell = ws.getCell(`A${row}`);
    cell.value = line;
    fontCell(cell, index === 0 ? 12 : 11, index === 0);
    alignCell(cell, "left", index === 1);
    ws.getRow(row).height = index === 0 ? 22 : compact ? 34 : 18;
  });

  merge(ws, `A${titleRow}:${lastColumn}${titleRow}`);
  const titleCell = ws.getCell(`A${titleRow}`);
  titleCell.value = title;
  fontCell(titleCell, 16, true);
  alignCell(titleCell, "center");
  ws.getRow(titleRow).height = 26;

  merge(ws, `A${periodRow}:${lastColumn}${periodRow}`);
  const periodCell = ws.getCell(`A${periodRow}`);
  periodCell.value = data.info.period;
  fontCell(periodCell, 11, false);
  alignCell(periodCell, "center");
  ws.getRow(periodRow).height = 20;
};

const writeHeaderCells = (
  ws: ExcelJS.Worksheet,
  row: number,
  headers: string[],
  options: { fill?: string; height?: number } = {},
) => {
  headers.forEach((header, index) => {
    const cell = ws.getCell(row, index + 1);
    cell.value = header;
    fontCell(cell, 11, true);
    alignCell(cell, "center", true);
    borderCell(cell);
    if (options.fill !== "none") {
      cell.fill = {
        type: "pattern",
        pattern: "solid",
        fgColor: { argb: options.fill || "FFF2F2F2" },
      };
    }
  });
  ws.getRow(row).height = options.height ?? 34;
};

const writeTotalsRow = (
  ws: ExcelJS.Worksheet,
  row: number,
  lastColumn: number,
  totalColumns: number[],
  totals: number[],
) => {
  merge(ws, `A${row}:D${row}`);
  const label = ws.getCell(`A${row}`);
  label.value = "TỔNG";
  fontCell(label, 11, true);
  alignCell(label, "center");
  borderCell(label);
  for (let column = 1; column <= lastColumn; column += 1) {
    borderCell(ws.getCell(row, column));
  }
  totalColumns.forEach((column, index) => {
    const cell = ws.getCell(row, column);
    cell.value = round(totals[index] ?? 0);
    cell.numFmt = "#,##0";
    fontCell(cell, 11, true);
    alignCell(cell, "right");
  });
  ws.getRow(row).height = 22;
};

const writeBgSheet = (workbook: ExcelJS.Workbook, data: ReportData) => {
  const ws = workbook.addWorksheet("BG");
  ws.columns = [
    { width: 18 },
    { width: 52 },
    { width: 10 },
    { width: 14 },
    { width: 14 },
    { width: 14 },
    { width: 14 },
    { width: 14 },
  ];
  writeCompanyHeader(ws, data, "H", "BẢNG GIÁ SẢN PHẨM", {
    titleRow: 7,
    periodRow: 8,
    headerRow: 10,
  });
  writeHeaderCells(ws, 10, [
    "MÃ HÀNG",
    "TÊN HÀNG",
    "ĐVT",
    "COST",
    "MINIMART",
    "CÔNG TY",
    "NPP",
    "TÀI XẾ",
  ]);
  const rows = data.items
    .filter(item => normalize(item.category) === "PRODUCT")
    .filter(item =>
      item.cost > 0 ||
      data.prices.minimart.has(item.packagingId) ||
      data.prices.company.has(item.packagingId) ||
      data.prices.npp.has(item.packagingId) ||
      data.prices.driver.has(item.packagingId),
    )
    .sort((a, b) => a.sku.localeCompare(b.sku, "vi"));
  let row = 11;
  for (const item of rows) {
    const values: Array<string | number | null> = [
      item.sku,
      item.productName,
      item.unit,
      round4(item.cost) || null,
      data.prices.minimart.get(item.packagingId) ?? null,
      data.prices.company.get(item.packagingId) ?? null,
      data.prices.npp.get(item.packagingId) ?? null,
      data.prices.driver.get(item.packagingId) ?? null,
    ];
    values.forEach((value, index) => {
      const cell = ws.getCell(row, index + 1);
      cell.value = value;
      fontCell(cell, 11);
      borderCell(cell);
      alignCell(cell, index <= 2 ? "left" : "right");
      if (index === 3) cell.numFmt = "#,##0.00";
      else if (index > 3) cell.numFmt = "#,##0";
    });
    ws.getRow(row).height = 20;
    row += 1;
  }
  ws.views = [{ state: "frozen", ySplit: 10 }];
  ws.pageSetup = { orientation: "landscape", fitToPage: true, fitToWidth: 1, fitToHeight: 0 };
};

const writeReconciliation = (
  ws: ExcelJS.Worksheet,
  startRow: number,
  data: ReportData,
) => {
  const salesQuantity = (Object.keys(data.channels) as ChannelKey[])
    .filter(key => key !== "destroy")
    .reduce(
      (sum, key) =>
        sum +
        [...data.channels[key].values()].reduce(
          (inner, row) => inner + row.quantity,
          0,
        ),
      0,
    );
  const destroyQuantity = [...data.channels.destroy.values()].reduce(
    (sum, row) => sum + row.quantity,
    0,
  );
  const assemblyQuantity = data.xntTp.reduce(
    (sum, row) => sum + row.assemblyOut,
    0,
  );
  const totalOut = data.xntTp.reduce(
    (sum, row) => sum + row.outboundQuantity,
    0,
  );
  const manualSampleQuantity = data.manualSampleQuantity;
  const otherManualQuantity = data.otherManualQuantity;
  const ledgerSalesQuantity =
    totalOut -
    assemblyQuantity -
    destroyQuantity -
    manualSampleQuantity -
    otherManualQuantity;
  const salesDifference = ledgerSalesQuantity - salesQuantity;
  const totalOutNoDestroy = totalOut - destroyQuantity;
  const remainingDifference =
    totalOutNoDestroy -
    (salesQuantity +
      assemblyQuantity +
      manualSampleQuantity +
      otherManualQuantity +
      salesDifference);

  merge(ws, `A${startRow}:F${startRow}`);
  const title = ws.getCell(`A${startRow}`);
  title.value = "ĐỐI CHIẾU SỐ LƯỢNG XUẤT KHO THÀNH PHẨM";
  fontCell(title, 12, true);
  alignCell(title, "left");

  const headerRow = startRow + 1;
  merge(ws, `A${headerRow}:D${headerRow}`);
  merge(ws, `E${headerRow}:F${headerRow}`);
  const labelHeader = ws.getCell(`A${headerRow}`);
  labelHeader.value = "Nguồn";
  fontCell(labelHeader, 11, true);
  alignCell(labelHeader, "left");
  borderCell(labelHeader);
  const valueHeader = ws.getCell(`E${headerRow}`);
  valueHeader.value = "Số lượng";
  fontCell(valueHeader, 11, true);
  alignCell(valueHeader, "right");
  borderCell(valueHeader);
  [1, 2, 3, 4, 5, 6].forEach(column => {
    const cell = ws.getCell(headerRow, column);
    borderCell(cell);
    cell.fill = {
      type: "pattern",
      pattern: "solid",
      fgColor: { argb: "FFF2F2F2" },
    };
  });

  const rows: Array<{ label: string; value: number; bold?: boolean; warn?: boolean }> = [
    {
      label: "Xuất bán hàng theo sheet kênh (không gồm hủy)",
      value: salesQuantity,
    },
    {
      label: "Xuất bán hàng theo sổ kho",
      value: ledgerSalesQuantity,
    },
    {
      label: "Chênh lệch sổ kho vs đơn bán",
      value: salesDifference,
      warn: Math.abs(salesDifference) > 0.0001,
    },
    { label: "Xuất lắp ráp", value: assemblyQuantity },
    { label: "Xuất hủy", value: destroyQuantity },
    {
      label: "Xuất mẫu (không nằm trong sheet kênh)",
      value: manualSampleQuantity,
    },
    {
      label: "Xuất khác (không phân loại)",
      value: otherManualQuantity,
    },
    { label: "Tổng xuất kho TP (gồm hủy)", value: totalOut, bold: true },
    {
      label: "Tổng xuất kho TP (không gồm hủy)",
      value: totalOutNoDestroy,
      bold: true,
    },
    {
      label: "Chênh lệch còn lại",
      value: remainingDifference,
      bold: true,
      warn: Math.abs(remainingDifference) > 0.0001,
    },
  ];

  let row = headerRow + 1;
  let salesDiffRow = 0;
  let remainingRow = 0;
  for (const item of rows) {
    merge(ws, `A${row}:D${row}`);
    merge(ws, `E${row}:F${row}`);
    const label = ws.getCell(`A${row}`);
    label.value = item.label;
    fontCell(label, 11, item.bold);
    alignCell(label, "left");
    const value = ws.getCell(`E${row}`);
    value.value = round4(item.value);
    value.numFmt = "#,##0.####";
    fontCell(value, 11, item.bold);
    alignCell(value, "right");
    if (item.warn) value.font = { name: FONT_NAME, size: 11, bold: true, color: { argb: "FFC02626" } };
    if (item.label.startsWith("Chênh lệch sổ kho")) salesDiffRow = row;
    if (item.label === "Chênh lệch còn lại") remainingRow = row;
    [1, 2, 3, 4, 5, 6].forEach(column => borderCell(ws.getCell(row, column)));
    ws.getRow(row).height = 19;
    row += 1;
  }

  if (Math.abs(salesDifference) > 0.0001 && salesDiffRow) {
    ws.getCell(`E${salesDiffRow}`).note =
      `Cần kiểm tra sổ sách: sổ kho ${round4(ledgerSalesQuantity)}, ` +
      `đơn bán ${round4(salesQuantity)}, chênh lệch ${round4(salesDifference)}. ` +
      "Đối chiếu phiếu xuất bán, phiếu hủy, phiếu mẫu và điều chỉnh kho.";
  }
  if (Math.abs(remainingDifference) > 0.0001 && remainingRow) {
    ws.getCell(`E${remainingRow}`).note =
      `Cần kiểm tra sổ sách: còn chênh lệch ${round4(remainingDifference)} đơn vị.`;
  }

  merge(ws, `A${row}:F${row}`);
  const note = ws.getCell(`A${row}`);
  note.value =
    "Chênh lệch có thể do hàng trả lại, kiểm kê, điều chỉnh kho hoặc chứng từ chưa đối chiếu.";
  fontCell(note, 10);
  alignCell(note, "left");
  note.font = { name: FONT_NAME, size: 10, italic: true, color: { argb: "FF707EAE" } };

  const warningRow = row + 1;
  merge(ws, `A${warningRow}:F${warningRow}`);
  const warning = ws.getCell(`A${warningRow}`);
  const hasDifference =
    Math.abs(salesDifference) > 0.0001 ||
    Math.abs(remainingDifference) > 0.0001;
  warning.value = hasDifference
    ? `⚠ CẦN KIỂM TRA SỔ SÁCH: chênh lệch ${round4(salesDifference)} đơn vị giữa sổ kho và đơn bán. ` +
      "Đối chiếu phiếu xuất bán, phiếu hủy, phiếu mẫu và điều chỉnh kho."
    : "✓ Số liệu đã khớp giữa sổ kho và các sheet kênh.";
  fontCell(warning, 11, true);
  alignCell(warning, "left");
  warning.font = {
    name: FONT_NAME,
    size: 11,
    bold: true,
    color: { argb: hasDifference ? "FFC02626" : "FF059669" },
  };
  warning.fill = {
    type: "pattern",
    pattern: "solid",
    fgColor: { argb: hasDifference ? "FFFEF3C7" : "FFE6F8F3" },
  };
  ws.getRow(warningRow).height = 22;
};

const writeXntTpSheet = (workbook: ExcelJS.Workbook, data: ReportData) => {
  const ws = workbook.addWorksheet("XNT Kho TP");
  ws.columns = [
    { width: 6 },
    { width: 16 },
    { width: 42 },
    { width: 9 },
    { width: 13 },
    { width: 10 },
    { width: 15 },
    { width: 14 },
    { width: 10 },
    { width: 15 },
    { width: 10 },
    { width: 15 },
    { width: 10 },
    { width: 15 },
  ];
  writeCompanyHeader(ws, data, "N", "BÁO CÁO TỔNG HỢP XUẤT NHẬP TỒN KHO THÀNH PHẨM", {
    titleRow: 4,
    periodRow: 5,
    headerRow: 7,
    compact: true,
  });
  writeHeaderCells(ws, 7, [
    "STT",
    "Mã hàng",
    "Tên hàng",
    "ĐVT",
    "COST\n(VNĐ)",
    "Đầu kỳ\nSố lượng",
    "Đầu kỳ\nGiá trị",
    "Số lượng\nlắp ráp",
    "Nhập kho\nSố lượng",
    "Nhập kho\nGiá trị",
    "Xuất kho\nSố lượng",
    "Xuất kho\nGiá trị",
    "Cuối kỳ\nSố lượng",
    "Cuối kỳ\nGiá trị",
  ], { height: 42 });
  let row = 8;
  data.xntTp.forEach((item, index) => {
    const values = [
      index + 1,
      item.sku,
      item.productName,
      item.unit,
      round4(item.cost),
      item.openingQuantity,
      round(item.openingQuantity * item.cost),
      item.assemblyOut,
      item.displayInbound,
      round(item.displayInbound * item.cost),
      item.displayOutbound,
      round(item.displayOutbound * item.cost),
      round(item.closingQuantity),
      round(item.closingQuantity * item.cost),
    ];
    values.forEach((value, columnIndex) => {
      const cell = ws.getCell(row, columnIndex + 1);
      cell.value = value;
      fontCell(cell, 11);
      borderCell(cell);
      alignCell(cell, columnIndex <= 3 ? "left" : "right");
      if (columnIndex >= 4) cell.numFmt = columnIndex === 4 ? "#,##0.00" : "#,##0";
    });
    ws.getRow(row).height = 19;
    row += 1;
  });
  writeTotalsRow(ws, row, 14, [7, 10, 12, 14], [
    data.xntTp.reduce((sum, item) => sum + item.openingQuantity * item.cost, 0),
    data.xntTp.reduce((sum, item) => sum + item.displayInbound * item.cost, 0),
    data.xntTp.reduce((sum, item) => sum + item.displayOutbound * item.cost, 0),
    data.xntTp.reduce((sum, item) => sum + item.closingQuantity * item.cost, 0),
  ]);
  const totalsRow = row;
  const quantityTotals: Array<[number, number]> = [
    [6, data.xntTp.reduce((sum, item) => sum + item.openingQuantity, 0)],
    [8, data.xntTp.reduce((sum, item) => sum + item.assemblyOut, 0)],
    [9, data.xntTp.reduce((sum, item) => sum + item.displayInbound, 0)],
    [11, data.xntTp.reduce((sum, item) => sum + item.displayOutbound, 0)],
    [13, data.xntTp.reduce((sum, item) => sum + item.closingQuantity, 0)],
  ];
  for (const [column, value] of quantityTotals) {
    const cell = ws.getCell(totalsRow, column);
    cell.value = round4(value);
    cell.numFmt = "#,##0.####";
    fontCell(cell, 11, true);
    alignCell(cell, "right");
    borderCell(cell);
  }
  writeReconciliation(ws, totalsRow + 3, data);
  ws.views = [{ state: "frozen", ySplit: 7 }];
  ws.pageSetup = { orientation: "landscape", fitToPage: true, fitToWidth: 1, fitToHeight: 0 };
};

const writeXntNvlSheet = (workbook: ExcelJS.Workbook, data: ReportData) => {
  const ws = workbook.addWorksheet("XNT Kho NVL");
  ws.columns = [
    { width: 6 },
    { width: 16 },
    { width: 42 },
    { width: 9 },
    { width: 10 },
    { width: 15 },
    { width: 10 },
    { width: 15 },
    { width: 10 },
    { width: 15 },
    { width: 10 },
    { width: 15 },
    { width: 14 },
  ];
  writeCompanyHeader(ws, data, "M", "BÁO CÁO TỔNG HỢP XUẤT NHẬP TỒN KHO NGUYÊN VẬT LIỆU", {
    titleRow: 4,
    periodRow: 5,
    headerRow: 7,
    compact: true,
  });
  writeHeaderCells(ws, 7, [
    "STT",
    "Mã hàng",
    "Tên hàng",
    "ĐVT",
    "Đầu kỳ\nSố lượng",
    "Đầu kỳ\nGiá trị",
    "Nhập kho\nSố lượng",
    "Nhập kho\nGiá trị",
    "Xuất kho\nSố lượng",
    "Xuất kho\nGiá trị",
    "Cuối kỳ\nSố lượng",
    "Cuối kỳ\nGiá trị",
    "Giá vốn",
  ], { height: 42 });
  let row = 8;
  data.xntNvl.forEach((item, index) => {
    const values = [
      index + 1,
      item.sku,
      item.productName,
      item.unit,
      round(item.openingQuantity),
      round(item.openingQuantity * item.cost),
      round(item.inboundQuantity),
      round(item.inboundQuantity * item.cost),
      round(item.outboundQuantity),
      round(item.outboundQuantity * item.cost),
      round(item.closingQuantity),
      round(item.closingQuantity * item.cost),
      round4(item.cost),
    ];
    values.forEach((value, columnIndex) => {
      const cell = ws.getCell(row, columnIndex + 1);
      cell.value = value;
      fontCell(cell, 11);
      borderCell(cell);
      alignCell(cell, columnIndex <= 3 ? "left" : "right");
      if (columnIndex >= 4) cell.numFmt = columnIndex === 12 ? "#,##0.00" : "#,##0";
    });
    ws.getRow(row).height = 19;
    row += 1;
  });
  writeTotalsRow(ws, row, 13, [6, 8, 10, 12], [
    data.xntNvl.reduce((sum, item) => sum + item.openingQuantity * item.cost, 0),
    data.xntNvl.reduce((sum, item) => sum + item.inboundQuantity * item.cost, 0),
    data.xntNvl.reduce((sum, item) => sum + item.outboundQuantity * item.cost, 0),
    data.xntNvl.reduce((sum, item) => sum + item.closingQuantity * item.cost, 0),
  ]);
  const totalsRow = row;
  const quantityTotals: Array<[number, number]> = [
    [5, data.xntNvl.reduce((sum, item) => sum + item.openingQuantity, 0)],
    [7, data.xntNvl.reduce((sum, item) => sum + item.inboundQuantity, 0)],
    [9, data.xntNvl.reduce((sum, item) => sum + item.outboundQuantity, 0)],
    [11, data.xntNvl.reduce((sum, item) => sum + item.closingQuantity, 0)],
  ];
  for (const [column, value] of quantityTotals) {
    const cell = ws.getCell(totalsRow, column);
    cell.value = round4(value);
    cell.numFmt = "#,##0.####";
    fontCell(cell, 11, true);
    alignCell(cell, "right");
    borderCell(cell);
  }
  ws.views = [{ state: "frozen", ySplit: 7 }];
  ws.pageSetup = { orientation: "landscape", fitToPage: true, fitToWidth: 1, fitToHeight: 0 };
};

const writeSampleExportSheet = (workbook: ExcelJS.Workbook, data: ReportData) => {
  const ws = workbook.addWorksheet("Xuất mẫu");
  ws.columns = [
    { width: 6 },
    { width: 14 },
    { width: 12 },
    { width: 16 },
    { width: 42 },
    { width: 9 },
    { width: 12 },
    { width: 14 },
    { width: 16 },
    { width: 18 },
    { width: 42 },
    { width: 20 },
  ];
  writeCompanyHeader(ws, data, "L", "TỔNG HỢP XUẤT MẪU", {
    titleRow: 6,
    periodRow: 7,
    headerRow: 9,
  });
  writeHeaderCells(ws, 9, [
    "STT",
    "Mã phiếu",
    "Ngày xuất",
    "Mã hàng",
    "Tên hàng hóa, dịch vụ",
    "ĐVT",
    "Số lượng",
    "Đơn giá vốn",
    "Thành tiền",
    "Lý do",
    "Diễn giải / ghi chú",
    "Người nhận",
  ]);

  let row = 10;
  if (!data.sampleExports.length) {
    merge(ws, `A${row}:L${row}`);
    const empty = ws.getCell(`A${row}`);
    empty.value = "Không có phiếu xuất mẫu trong kỳ";
    fontCell(empty, 11);
    alignCell(empty, "center");
    borderCell(empty);
    ws.getRow(row).height = 22;
    row += 1;
  } else {
    data.sampleExports.forEach((item, index) => {
      const values: Array<string | number> = [
        index + 1,
        item.code,
        item.date,
        item.sku,
        item.productName,
        item.unit,
        round4(item.quantity),
        round4(item.cost),
        round(item.quantity * item.cost),
        item.reason,
        item.note,
        item.recipient,
      ];
      values.forEach((value, columnIndex) => {
        const cell = ws.getCell(row, columnIndex + 1);
        cell.value = value;
        fontCell(cell, 11);
        borderCell(cell);
        alignCell(
          cell,
          columnIndex <= 5 || columnIndex >= 9 ? "left" : "right",
          columnIndex >= 9,
        );
        if (columnIndex === 6) cell.numFmt = "#,##0.####";
        if (columnIndex === 7) cell.numFmt = "#,##0.00";
        if (columnIndex === 8) cell.numFmt = "#,##0";
      });
      ws.getRow(row).height = 20;
      row += 1;
    });
    writeTotalsRow(
      ws,
      row,
      12,
      [7, 9],
      [
        data.sampleExports.reduce((sum, item) => sum + item.quantity, 0),
        data.sampleExports.reduce(
          (sum, item) => sum + item.quantity * item.cost,
          0,
        ),
      ],
    );
    row += 1;
  }

  merge(ws, `A${row}:L${row}`);
  const note = ws.getCell(`A${row}`);
  note.value =
    "Danh sách phiếu xuất mẫu lấy từ phiếu xuất kho lý do Mẫu/Sampling, kèm diễn giải và người nhận.";
  fontCell(note, 10);
  note.font = {
    name: FONT_NAME,
    size: 10,
    italic: true,
    color: { argb: "FF707EAE" },
  };
  alignCell(note, "left");
  ws.views = [{ state: "frozen", ySplit: 9 }];
  ws.pageSetup = {
    orientation: "landscape",
    fitToPage: true,
    fitToWidth: 1,
    fitToHeight: 0,
  };
};

const channelConfig: Record<
  ChannelKey,
  {
    sheet: string;
    title: string;
    price?: "npp" | "minimart" | "driver";
  }
> = {
  gift: { sheet: "Xuất quà tặng", title: "TỔNG HỢP XUẤT QUÀ TẶNG" },
  baominh: { sheet: "KM Bảo Minh", title: "TỔNG HỢP XUẤT HÀNG KHUYẾN MÃI BẢO MINH" },
  shopee: { sheet: "Shopee", title: "TỔNG HỢP XUẤT HÀNG SHOPEE" },
  driver: { sheet: "Xuất tài xế", title: "TỔNG HỢP XUẤT TP TÀI XẾ", price: "driver" },
  pkd: { sheet: "PKD", title: "TỔNG HỢP XUẤT PKD" },
  sampling: { sheet: "Sampling", title: "TỔNG HỢP XUẤT SAMPLING" },
  npp: {
    sheet: "NPP",
    title: "TỔNG HỢP XUẤT HÀNG NHÀ PHÂN PHỐI/ ĐẠI LÝ",
    price: "npp",
  },
  ktt: { sheet: "KTT (THẢO)", title: "TỔNG HỢP XUẤT HÀNG KHO TRUNG TÂM", price: "minimart" },
  retail: { sheet: "Khách lẻ", title: "TỔNG HỢP XUẤT HÀNG BÁN KHÁCH LẺ" },
  destroy: { sheet: "Xuất hủy", title: "TỔNG HỢP XUẤT HỦY" },
};

const writeChannelSheet = (
  workbook: ExcelJS.Workbook,
  data: ReportData,
  key: ChannelKey,
) => {
  const config = channelConfig[key];
  const meta = data.channelMeta[key];
  const ws = workbook.addWorksheet(meta.sheet);
  const rows = [...(data.channels[key]?.values() ?? [])].sort(
    (a, b) => b.quantity - a.quantity || a.sku.localeCompare(b.sku, "vi"),
  );
  const hasPrice = Boolean(config.price);
  const costColumn = key === "driver" ? 4 : 5;
  const lastColumn = key === "driver" || key === "npp" || key === "ktt" ? 10 : 7;
  const lastColumnLetter = key === "driver" || key === "npp" || key === "ktt" ? "J" : "G";

  if (key === "driver") {
    ws.columns = [
      { width: 6 }, { width: 16 }, { width: 42 }, { width: 9 }, { width: 14 },
      { width: 14 }, { width: 10 }, { width: 15 }, { width: 15 }, { width: 14 },
    ];
  } else if (key === "npp" || key === "ktt") {
    ws.columns = [
      { width: 6 }, { width: 16 }, { width: 42 }, { width: 9 }, { width: 10 },
      { width: 14 }, { width: 14 }, { width: 15 }, { width: 15 }, { width: 16 },
    ];
  } else {
    ws.columns = [
      { width: 6 }, { width: 16 }, { width: 42 }, { width: 9 },
      { width: 10 }, { width: 14 }, { width: 16 },
    ];
  }

  writeCompanyHeader(ws, data, lastColumnLetter, meta.title, {
    titleRow: 6,
    periodRow: 7,
    headerRow: 9,
  });

  if (key === "driver") {
    writeHeaderCells(ws, 9, [
      "STT",
      "Mã hàng",
      "Tên hàng hóa, dịch vụ",
      "ĐVT",
      "Giá Cost",
      "BG tài xế",
      "Số lượng",
      "Thành tiền\n(Cost)",
      "Doanh số",
      "Chênh lệch",
    ]);
  } else if (key === "npp") {
    writeHeaderCells(ws, 9, [
      "STT",
      "Mã hàng",
      "Tên hàng hóa, dịch vụ",
      "ĐVT",
      "Số lượng",
      "Giá Cost",
      "Giá NPP",
      "Thành tiền\n(Cost)",
      "Thành tiền\n(NPP)",
      "Lợi nhuận",
    ]);
  } else if (key === "ktt") {
    writeHeaderCells(ws, 9, [
      "STT",
      "Mã hàng",
      "Tên hàng hóa, dịch vụ",
      "ĐVT",
      "Số lượng",
      "Giá Cost",
      "Thành tiền\n(Cost)",
      "Giá MiniMart",
      "Thành tiền\n(MiniMart)",
      "Lợi nhuận",
    ]);
  } else {
    writeHeaderCells(ws, 9, [
      "STT",
      "Mã hàng",
      "Tên hàng hóa, dịch vụ",
      "ĐVT",
      "Số lượng",
      "Giá Cost",
      "Thành tiền\n(Cost)",
    ]);
  }

  let row = 10;
  for (const item of rows) {
    const price =
      config.price === "npp"
        ? data.prices.npp.get(item.packagingId) ?? 0
        : config.price === "minimart"
          ? data.prices.minimart.get(item.packagingId) ?? 0
          : config.price === "driver"
            ? data.prices.driver.get(item.packagingId) ?? 0
            : 0;
    if (key === "driver") {
      const values = [
        row - 9,
        item.sku,
        item.productName,
        item.unit,
        round4(item.cost),
        price || null,
        round(item.quantity),
        round(item.quantity * item.cost),
        round(item.quantity * price),
        round(item.quantity * price - item.quantity * item.cost),
      ];
      values.forEach((value, index) => {
        const cell = ws.getCell(row, index + 1);
        cell.value = value;
        fontCell(cell, 11);
        borderCell(cell);
        alignCell(cell, index <= 3 ? "left" : "right");
        if (index >= 4)
          cell.numFmt = index === costColumn ? "#,##0.00" : "#,##0";
      });
    } else if (key === "npp") {
      const values = [
        row - 9,
        item.sku,
        item.productName,
        item.unit,
        round(item.quantity),
        round4(item.cost),
        price || null,
        round(item.quantity * item.cost),
        round(item.quantity * price),
        round(item.quantity * price - item.quantity * item.cost),
      ];
      values.forEach((value, index) => {
        const cell = ws.getCell(row, index + 1);
        cell.value = value;
        fontCell(cell, 11);
        borderCell(cell);
        alignCell(cell, index <= 3 ? "left" : "right");
        if (index >= 4)
          cell.numFmt = index === costColumn ? "#,##0.00" : "#,##0";
      });
    } else if (key === "ktt") {
      const values = [
        row - 9,
        item.sku,
        item.productName,
        item.unit,
        round(item.quantity),
        round4(item.cost),
        round(item.quantity * item.cost),
        price || null,
        round(item.quantity * price),
        round(item.quantity * price - item.quantity * item.cost),
      ];
      values.forEach((value, index) => {
        const cell = ws.getCell(row, index + 1);
        cell.value = value;
        fontCell(cell, 11);
        borderCell(cell);
        alignCell(cell, index <= 3 ? "left" : "right");
        if (index >= 4)
          cell.numFmt = index === costColumn ? "#,##0.00" : "#,##0";
      });
    } else {
      const values = [
        row - 9,
        item.sku,
        item.productName,
        item.unit,
        round(item.quantity),
        round4(item.cost),
        round(item.quantity * item.cost),
      ];
      values.forEach((value, index) => {
        const cell = ws.getCell(row, index + 1);
        cell.value = value;
        fontCell(cell, 11);
        borderCell(cell);
        alignCell(cell, index <= 3 ? "left" : "right");
        if (index >= 4)
          cell.numFmt = index === costColumn ? "#,##0.00" : "#,##0";
      });
    }
    ws.getRow(row).height = 19;
    row += 1;
  }

  const totalQuantity = rows.reduce((sum, item) => sum + item.quantity, 0);
  const totalCost = rows.reduce((sum, item) => sum + item.quantity * item.cost, 0);
  if (key === "driver" || key === "npp" || key === "ktt") {
    const priceKey = config.price as "npp" | "minimart" | "driver";
    const totalPrice = rows.reduce(
      (sum, item) => sum + item.quantity * (data.prices[priceKey].get(item.packagingId) ?? 0),
      0,
    );
    const columns = key === "driver" ? [7, 8, 9] : key === "npp" ? [5, 8, 9] : [5, 7, 9];
    const totals = key === "driver" ? [totalQuantity, totalCost, totalPrice] : [totalQuantity, totalCost, totalPrice];
    writeTotalsRow(ws, row, lastColumn, columns, totals);
  } else {
    writeTotalsRow(ws, row, lastColumn, [5, 7], [totalQuantity, totalCost]);
  }
  ws.views = [{ state: "frozen", ySplit: 9 }];
  ws.pageSetup = { orientation: "landscape", fitToPage: true, fitToWidth: 1, fitToHeight: 0 };
};

const buildWorkbook = async (month: string) => {
  const data = await loadReportData(month);
  const workbook = new ExcelJS.Workbook();
  workbook.creator = data.company.name;
  workbook.created = new Date();
  workbook.modified = new Date();
  workbook.calcProperties.fullCalcOnLoad = true;

  writeBgSheet(workbook, data);
  writeXntTpSheet(workbook, data);
  writeXntNvlSheet(workbook, data);
  writeSampleExportSheet(workbook, data);
  for (const key of [
    "gift",
    "baominh",
    "shopee",
    "driver",
    "pkd",
    "sampling",
    "npp",
    "ktt",
    "retail",
    "destroy",
  ] as ChannelKey[]) {
    writeChannelSheet(workbook, data, key);
  }

  const buffer = await workbook.xlsx.writeBuffer();
  return {
    buffer: Buffer.from(buffer),
    filename: `Bao_cao_tong_hop_${data.info.label}.xlsx`,
    displayName: `Báo cáo tổng hợp ${data.info.label}.xlsx`,
    periodLabel: data.info.period,
    month: data.info.month,
  };
};

export const MONTHLY_REPORT_DIR = process.env.MONTHLY_REPORT_DIR
  ? path.resolve(process.env.MONTHLY_REPORT_DIR)
  : path.join(process.cwd(), "generated-reports");

const REPORT_FILE_PATTERN = /^Bao_cao_tong_hop_T(\d{2})\.(\d{4})\.xlsx$/i;

const reportMonthFromFileName = (name: string) => {
  const match = REPORT_FILE_PATTERN.exec(name);
  if (!match) return null;
  const month = Number(match[1]);
  const year = Number(match[2]);
  if (month < 1 || month > 12) return null;
  return `${year}-${String(month).padStart(2, "0")}`;
};

const positiveNumber = (value: unknown, fallback: number) => {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? Math.floor(number) : fallback;
};

/** Xóa các file báo cáo cũ theo thời gian lưu giữ và số lượng tối đa. */
export async function cleanupMonthlyReports(options?: {
  retentionMonths?: number;
  maxFiles?: number;
}) {
  const retentionMonths = positiveNumber(
    options?.retentionMonths ?? process.env.MONTHLY_REPORT_RETENTION_MONTHS,
    12,
  );
  const maxFiles = positiveNumber(
    options?.maxFiles ?? process.env.MONTHLY_REPORT_MAX_FILES,
    24,
  );
  const files = await listMonthlyReports();
  const now = new Date();
  const cutoff = new Date(
    now.getFullYear(),
    now.getMonth() - (retentionMonths - 1),
    1,
  );
  const cutoffMonth = `${cutoff.getFullYear()}-${String(cutoff.getMonth() + 1).padStart(2, "0")}`;

  const dated = files
    .map(file => ({ ...file, month: reportMonthFromFileName(file.name) }))
    .filter(file => file.month);
  const keepByAge = dated.filter(file => (file.month as string) >= cutoffMonth);
  const remove = dated.filter(file => (file.month as string) < cutoffMonth);

  const sorted = [...keepByAge].sort((a, b) =>
    (b.month as string).localeCompare(a.month as string),
  );
  for (const file of sorted.slice(maxFiles)) remove.push(file);

  for (const file of remove) {
    await fs.unlink(path.join(MONTHLY_REPORT_DIR, file.name)).catch(() => {});
  }

  return {
    deleted: remove.map(file => file.name),
    kept: files.length - remove.length,
    retentionMonths,
    maxFiles,
    cutoffMonth,
    directory: MONTHLY_REPORT_DIR,
  };
}

export async function buildMonthlySummaryWorkbook(month: string) {
  return buildWorkbook(month);
}

export function getPreviousReportMonth(date = new Date()) {
  return previousMonth(date);
}

export async function listMonthlyReports() {
  await fs.mkdir(MONTHLY_REPORT_DIR, { recursive: true });
  const entries = await fs.readdir(MONTHLY_REPORT_DIR, { withFileTypes: true });
  const files = await Promise.all(
    entries
      .filter(entry => entry.isFile() && entry.name.toLowerCase().endsWith(".xlsx"))
      .map(async entry => {
        const fullPath = path.join(MONTHLY_REPORT_DIR, entry.name);
        const stat = await fs.stat(fullPath);
        return {
          name: entry.name,
          sizeBytes: stat.size,
          modifiedAt: stat.mtime.toISOString(),
        };
      }),
  );
  return files.sort((a, b) => b.modifiedAt.localeCompare(a.modifiedAt));
}

export async function saveMonthlyReport(month: string) {
  const report = await buildMonthlySummaryWorkbook(month);
  await fs.mkdir(MONTHLY_REPORT_DIR, { recursive: true });
  const fullPath = path.join(MONTHLY_REPORT_DIR, report.filename);
  await fs.writeFile(fullPath, report.buffer);
  return { ...report, path: fullPath };
}

export async function readMonthlyReport(name: string) {
  if (!/^[A-Za-z0-9_.-]+\.xlsx$/.test(name)) {
    throw new Error("Tên file không hợp lệ");
  }
  const fullPath = path.join(MONTHLY_REPORT_DIR, name);
  const buffer = await fs.readFile(fullPath);
  return { buffer, name };
}
