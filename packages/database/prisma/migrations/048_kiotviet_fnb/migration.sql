-- Tích hợp KiotViet FnB: chi nhánh, hóa đơn, dòng hàng, thanh toán và trạng thái đồng bộ.
-- Dữ liệu được chuẩn hóa từ Public API (camelCase) và webhook (PascalCase).
-- Chỉ hóa đơn trạng thái 1 (hoàn thành) mới được tính doanh thu.

CREATE TABLE IF NOT EXISTS kv_branches (
  id INT NOT NULL,
  name VARCHAR(255) NOT NULL,
  address VARCHAR(500) NULL,
  phone VARCHAR(50) NULL,
  isActive BOOLEAN NOT NULL DEFAULT TRUE,
  createdAt DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updatedAt DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS kv_invoices (
  id BIGINT NOT NULL,
  code VARCHAR(80) NOT NULL DEFAULT '',
  branchId INT NULL,
  branchName VARCHAR(255) NULL,
  purchaseDate DATETIME(3) NOT NULL,
  createdDate DATETIME(3) NULL,
  status INT NOT NULL DEFAULT 1,
  statusValue VARCHAR(80) NULL,
  customerId INT NULL,
  customerName VARCHAR(255) NULL,
  customerPhone VARCHAR(50) NULL,
  total DECIMAL(18, 2) NOT NULL DEFAULT 0.00,
  subTotal DECIMAL(18, 2) NOT NULL DEFAULT 0.00,
  discount DECIMAL(18, 2) NOT NULL DEFAULT 0.00,
  totalPayment DECIMAL(18, 2) NOT NULL DEFAULT 0.00,
  paidAmount DECIMAL(18, 2) NOT NULL DEFAULT 0.00,
  debtAmount DECIMAL(18, 2) NOT NULL DEFAULT 0.00,
  saleChannel VARCHAR(100) NULL,
  note TEXT NULL,
  lastModifiedDate DATETIME(3) NULL,
  rawPayload LONGTEXT NULL,
  syncedAt DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  createdAt DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updatedAt DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  KEY kv_invoice_code_idx (code),
  KEY kv_invoice_branch_date_idx (branchId, purchaseDate),
  KEY kv_invoice_date_status_idx (purchaseDate, status),
  KEY kv_invoice_status_idx (status),
  KEY kv_invoice_modified_idx (lastModifiedDate)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS kv_invoice_items (
  id BIGINT NOT NULL AUTO_INCREMENT,
  invoiceId BIGINT NOT NULL,
  parentItemId BIGINT NULL,
  productId BIGINT NULL,
  productCode VARCHAR(80) NULL,
  productName VARCHAR(255) NOT NULL DEFAULT '',
  quantity DECIMAL(18, 4) NOT NULL DEFAULT 0.0000,
  price DECIMAL(18, 2) NOT NULL DEFAULT 0.00,
  discount DECIMAL(18, 2) NOT NULL DEFAULT 0.00,
  total DECIMAL(18, 2) NOT NULL DEFAULT 0.00,
  unitName VARCHAR(50) NULL,
  isCombo TINYINT(1) NOT NULL DEFAULT 0,
  comboItems LONGTEXT NULL,
  note VARCHAR(500) NULL,
  sortOrder INT NOT NULL DEFAULT 0,
  createdAt DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  KEY kv_invoice_item_invoice_idx (invoiceId),
  KEY kv_invoice_item_product_idx (productId),
  KEY kv_invoice_item_parent_idx (parentItemId),
  CONSTRAINT kv_invoice_item_invoice_fk FOREIGN KEY (invoiceId) REFERENCES kv_invoices (id) ON DELETE CASCADE ON UPDATE RESTRICT,
  CONSTRAINT kv_invoice_item_parent_fk FOREIGN KEY (parentItemId) REFERENCES kv_invoice_items (id) ON DELETE CASCADE ON UPDATE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS kv_invoice_payments (
  id BIGINT NOT NULL AUTO_INCREMENT,
  invoiceId BIGINT NOT NULL,
  paymentMethod VARCHAR(50) NULL,
  methodName VARCHAR(100) NULL,
  amount DECIMAL(18, 2) NOT NULL DEFAULT 0.00,
  paidDate DATETIME(3) NULL,
  rawPayload LONGTEXT NULL,
  createdAt DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  KEY kv_invoice_payment_invoice_idx (invoiceId),
  KEY kv_invoice_payment_method_idx (paymentMethod),
  CONSTRAINT kv_invoice_payment_invoice_fk FOREIGN KEY (invoiceId) REFERENCES kv_invoices (id) ON DELETE CASCADE ON UPDATE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS kv_sync_state (
  id INT NOT NULL AUTO_INCREMENT,
  syncKey VARCHAR(50) NOT NULL,
  lastSyncTime DATETIME(3) NULL,
  lastRunAt DATETIME(3) NULL,
  lastStatus VARCHAR(20) NOT NULL DEFAULT 'IDLE',
  lastMessage VARCHAR(500) NULL,
  invoiceCount INT NOT NULL DEFAULT 0,
  updatedAt DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  UNIQUE KEY kv_sync_state_key (syncKey)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

INSERT IGNORE INTO kv_sync_state (syncKey, lastStatus) VALUES ('invoices', 'IDLE');

INSERT IGNORE INTO permissions (code, name, resource, action) VALUES
  ('kiotviet.view', 'Xem doanh thu KiotViet', 'kiotviet', 'view'),
  ('kiotviet.manage', 'Đồng bộ dữ liệu KiotViet', 'kiotviet', 'manage');

-- Chỉ cấp quyền cho các vai trò cấp quản trị.
INSERT IGNORE INTO role_permissions (roleId, permissionId)
SELECT r.id, p.id
FROM roles r
JOIN permissions p ON p.code IN ('kiotviet.view', 'kiotviet.manage')
WHERE r.code IN ('ADMIN', 'FULL_ACCESS', 'QD');
