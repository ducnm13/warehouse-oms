-- Vật tư bao bì khác: chai, nắp, nhãn thân, nhãn cổ, ...
-- Lưu dạng JSON để không phải thêm cột cho từng loại bao bì.
ALTER TABLE packaging_cost_specs
  ADD COLUMN components JSON NULL AFTER glueQtyPerUnit;
