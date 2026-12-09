-- Định mức bao bì chuẩn theo 3 cấp: gói lẻ → hộp → thùng.
-- Giá film được quy đổi từ cuộn (số gói/cuộn + hao hụt), các thành phần
-- hộp/thùng/keo lấy giá COST từ danh mục vật tư hàng hóa.

CREATE TABLE IF NOT EXISTS packaging_cost_specs (
  id INT NOT NULL AUTO_INCREMENT,
  packagingId INT NOT NULL,
  tier VARCHAR(20) NOT NULL DEFAULT 'PACK',
  innerPackagingId INT NULL,
  innerQty DECIMAL(18, 4) NOT NULL DEFAULT 0.0000,
  filmPackagingId INT NULL,
  filmUnitsPerRoll DECIMAL(18, 4) NOT NULL DEFAULT 0.0000,
  filmLossPercent DECIMAL(5, 2) NOT NULL DEFAULT 0.00,
  bagPackagingId INT NULL,
  boxPackagingId INT NULL,
  cartonPackagingId INT NULL,
  boxesPerCarton DECIMAL(18, 4) NOT NULL DEFAULT 0.0000,
  gluePackagingId INT NULL,
  glueQtyPerUnit DECIMAL(18, 4) NOT NULL DEFAULT 0.0000,
  note VARCHAR(500) NULL,
  createdAt DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updatedAt DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  UNIQUE KEY packaging_cost_spec_packaging_uq (packagingId),
  KEY packaging_cost_spec_inner_idx (innerPackagingId),
  KEY packaging_cost_spec_film_idx (filmPackagingId),
  CONSTRAINT packaging_cost_spec_packaging_fk
    FOREIGN KEY (packagingId) REFERENCES productpackagings (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
