import type { PackagingCostTier } from "@challenge/contracts";

const n = (value: unknown) => {
  const num = Number(value || 0);
  return Number.isFinite(num) ? num : 0;
};
const round2 = (value: number) => Math.round(value * 100) / 100;
const round4 = (value: number) => Math.round(value * 10000) / 10000;

export type PackagingOption = {
  id: number;
  sku: string | null;
  name: string;
  unit: string | null;
  packCount: number;
  productId: number | null;
  productSku: string | null;
  productName: string;
  category: string;
};

export type PackagingCostSpecRow = {
  id: number;
  packagingId: number;
  tier: string;
  innerPackagingId: number | null;
  innerQty: unknown;
  filmPackagingId: number | null;
  filmUnitsPerRoll: unknown;
  filmLossPercent: unknown;
  bagPackagingId: number | null;
  boxPackagingId: number | null;
  cartonPackagingId: number | null;
  boxesPerCarton: unknown;
  gluePackagingId: number | null;
  glueQtyPerUnit: unknown;
  components?: unknown;
  note: string | null;
};

export type ProductionCostBase = {
  materialCostPerUnit: number;
  overheadPerUnit: number;
  actualPacks: number;
};

export type PackagingCostComponent = {
  role: "INNER" | "FILM" | "BAG" | "BOX" | "CARTON" | "GLUE" | "OTHER";
  packagingId: number;
  name: string;
  unit: string | null;
  quantity: number;
  unitCost: number;
  amount: number;
};

export type PackagingCostRow = {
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
  components: PackagingCostComponent[];
};

type Computed = {
  material: number;
  overhead: number;
  packaging: number;
  total: number;
  source: "CURRENT" | "PREVIOUS" | "NONE";
  components: PackagingCostComponent[];
};

const EMPTY: Computed = {
  material: 0,
  overhead: 0,
  packaging: 0,
  total: 0,
  source: "NONE",
  components: [],
};

export function buildPackagingCostReport(input: {
  packagings: PackagingOption[];
  specs: PackagingCostSpecRow[];
  prices: Map<number, number>;
  production: Map<number, ProductionCostBase>;
  previousPackCosts: Map<number, number>;
  previousAssemblyCosts: Map<number, number>;
}) {
  const byId = new Map(input.packagings.map(item => [Number(item.id), item]));
  const specById = new Map(
    input.specs.map(spec => [Number(spec.packagingId), spec]),
  );
  const memo = new Map<number, Computed>();
  const visiting = new Set<number>();

  const priceOf = (packagingId: number) => {
    const price = input.prices.get(Number(packagingId)) || 0;
    return Number.isFinite(price) ? price : 0;
  };
  const optionOf = (packagingId: number) => byId.get(Number(packagingId));
  const component = (
    role: PackagingCostComponent["role"],
    packagingId: number,
    quantity: number,
    amount: number,
  ): PackagingCostComponent => {
    const option = optionOf(packagingId);
    return {
      role,
      packagingId,
      name: option?.name || "",
      unit: option?.unit || null,
      quantity: round4(quantity),
      unitCost: quantity > 0 ? round4(amount / quantity) : 0,
      amount: round2(amount),
    };
  };

  const computeBase = (packagingId: number): Computed => {
    const production = input.production.get(packagingId);
    if (
      production &&
      (production.materialCostPerUnit > 0 ||
        production.overheadPerUnit > 0 ||
        production.actualPacks > 0)
    ) {
      return {
        material: production.materialCostPerUnit,
        overhead: production.overheadPerUnit,
        packaging: 0,
        total: production.materialCostPerUnit + production.overheadPerUnit,
        source: "CURRENT",
        components: [],
      };
    }
    const previous = input.previousPackCosts.get(packagingId) || 0;
    if (previous > 0) {
      return {
        material: 0,
        overhead: 0,
        packaging: 0,
        total: previous,
        source: "PREVIOUS",
        components: [],
      };
    }
    return EMPTY;
  };

  const compute = (packagingId: number): Computed => {
    const cached = memo.get(packagingId);
    if (cached) return cached;
    if (visiting.has(packagingId)) return EMPTY;
    visiting.add(packagingId);

    const spec = specById.get(packagingId);
    const base = computeBase(packagingId);

    if (!spec) {
      const previousAssembly =
        input.previousAssemblyCosts.get(packagingId) || 0;
      const result =
        base.total > 0
          ? base
          : previousAssembly > 0
            ? {
                material: 0,
                overhead: 0,
                packaging: 0,
                total: previousAssembly,
                source: "PREVIOUS" as const,
                components: [],
              }
            : EMPTY;
      memo.set(packagingId, result);
      visiting.delete(packagingId);
      return result;
    }

    // Bản chốt tháng trước đã là giá thành đầy đủ của gói: giữ nguyên,
    // không cộng lại định mức hiện tại để tránh tính trùng.
    if (spec.tier === "PACK" && base.source === "PREVIOUS") {
      memo.set(packagingId, base);
      visiting.delete(packagingId);
      return base;
    }

    let inner: Computed = EMPTY;
    if (spec.innerPackagingId && n(spec.innerQty) > 0) {
      inner = compute(Number(spec.innerPackagingId));
    }
    const innerQty = n(spec.innerQty);
    const components: PackagingCostComponent[] = [];
    let direct = 0;

    const addDirect = (
      role: PackagingCostComponent["role"],
      packagingIdValue: number | null,
      quantity: number,
    ) => {
      if (!packagingIdValue || quantity <= 0) return;
      const amount = priceOf(packagingIdValue) * quantity;
      if (amount === 0) return;
      direct += amount;
      components.push(component(role, packagingIdValue, quantity, amount));
    };

    if (spec.filmPackagingId) {
      const units = n(spec.filmUnitsPerRoll);
      if (units > 0) {
        addDirect(
          "FILM",
          Number(spec.filmPackagingId),
          (1 / units) * (1 + n(spec.filmLossPercent) / 100),
        );
      }
    }
    addDirect("BAG", spec.bagPackagingId ? Number(spec.bagPackagingId) : null, 1);
    addDirect("BOX", spec.boxPackagingId ? Number(spec.boxPackagingId) : null, 1);
    if (spec.cartonPackagingId && n(spec.boxesPerCarton) > 0) {
      addDirect(
        "CARTON",
        Number(spec.cartonPackagingId),
        1 / n(spec.boxesPerCarton),
      );
    }
    if (spec.gluePackagingId && n(spec.glueQtyPerUnit) > 0) {
      addDirect(
        "GLUE",
        Number(spec.gluePackagingId),
        n(spec.glueQtyPerUnit),
      );
    }
    // Vật tư bao bì khác: chai, nắp, nhãn thân, nhãn cổ...
    if (Array.isArray(spec.components)) {
      for (const raw of spec.components) {
        if (!raw || typeof raw !== "object") continue;
        const item = raw as Record<string, unknown>;
        const componentId = Number(item.packagingId || 0);
        if (!componentId) continue;
        const unitsPerInput = n(item.unitsPerInput);
        const baseQuantity =
          unitsPerInput > 0 ? 1 / unitsPerInput : n(item.quantity);
        if (baseQuantity <= 0) continue;
        const quantity =
          baseQuantity * (1 + n(item.lossPercent) / 100);
        const role =
          String(item.role || "").toUpperCase() === "CARTON"
            ? "CARTON"
            : "OTHER";
        addDirect(role, componentId, quantity);
      }
    }

    const innerMaterial = inner.material * innerQty;
    const innerOverhead = inner.overhead * innerQty;
    // Thùng của quy cách cấp trong không dùng lại khi đã đóng hộp/thùng.
    // Ví dụ Gói lẻ có thùng 30đ chỉ áp dụng cho gói bán lẻ; khi đóng Hộp
    // thì dùng thùng ngoài của Hộp, không cộng thêm 30đ/gói.
    const innerCarton = inner.components
      .filter(item => item.role === "CARTON")
      .reduce((sum, item) => sum + item.amount, 0);
    const innerPackaging = Math.max(0, inner.packaging - innerCarton);
    const innerCostExcludingCarton = inner.total - innerCarton;
    const innerUsedTotal = innerCostExcludingCarton * innerQty;
    if (innerUsedTotal > 0) {
      const option = optionOf(Number(spec.innerPackagingId));
      components.unshift({
        role: "INNER",
        packagingId: Number(spec.innerPackagingId),
        name: option?.name || "",
        unit: option?.unit || null,
        quantity: round4(innerQty),
        unitCost: round4(innerCostExcludingCarton),
        amount: round2(innerUsedTotal),
      });
    }

    let result: Computed;
    if (spec.tier === "PACK") {
      result = {
        material: base.material,
        overhead: base.overhead,
        packaging: direct,
        total: base.material + base.overhead + direct,
        source: base.source,
        components,
      };
    } else {
      result = {
        material: innerMaterial,
        overhead: innerOverhead,
        packaging: innerPackaging * innerQty + direct,
        total: innerUsedTotal + direct,
        source:
          inner.source === "CURRENT"
            ? "CURRENT"
            : inner.source === "PREVIOUS"
              ? "PREVIOUS"
              : "NONE",
        components,
      };
      // Chưa có giá tầng trong tháng cũng như tháng trước: dùng bản chốt
      // gần nhất của chính quy cách này nếu có.
      if (result.total <= 0) {
        const previousAssembly =
          input.previousAssemblyCosts.get(packagingId) || 0;
        if (previousAssembly > 0) {
          result = {
            material: 0,
            overhead: 0,
            packaging: 0,
            total: previousAssembly,
            source: "PREVIOUS",
            components: [],
          };
        }
      }
    }

    memo.set(packagingId, result);
    visiting.delete(packagingId);
    return result;
  };

  const rows: PackagingCostRow[] = [];
  for (const packaging of input.packagings) {
    const id = Number(packaging.id);
    const spec = specById.get(id);
    const hasProduction = input.production.has(id);
    const hasPrevious =
      (input.previousPackCosts.get(id) || 0) > 0 ||
      (input.previousAssemblyCosts.get(id) || 0) > 0;
    if (
      !spec &&
      !hasProduction &&
      !hasPrevious &&
      packaging.category !== "PRODUCT"
    )
      continue;
    const result = compute(id);
    if (result.total <= 0 && !spec && packaging.category !== "PRODUCT") continue;
    rows.push({
      packagingId: id,
      sku: packaging.sku,
      name: packaging.name,
      unit: packaging.unit,
      productName: packaging.productName,
      packCount: packaging.packCount,
      tier: (spec?.tier as PackagingCostTier) || "PACK",
      hasSpec: Boolean(spec),
      materialCost: round4(result.material),
      overheadCost: round4(result.overhead),
      packagingCost: round4(result.packaging),
      totalCost: round4(result.total),
      source: result.source,
      components: result.components.map(item => ({
        ...item,
        quantity: round4(item.quantity),
        unitCost: round4(item.unitCost),
        amount: round2(item.amount),
      })),
    });
  }

  rows.sort(
    (a, b) =>
      Number(b.totalCost > 0) - Number(a.totalCost > 0) ||
      `${a.productName} ${a.name}`.localeCompare(`${b.productName} ${b.name}`),
  );

  return {
    rows,
    summary: {
      count: rows.length,
      withCost: rows.filter(row => row.totalCost > 0).length,
      current: rows.filter(row => row.source === "CURRENT").length,
      previous: rows.filter(row => row.source === "PREVIOUS").length,
      total: round2(rows.reduce((sum, row) => sum + row.totalCost, 0)),
    },
  };
}
