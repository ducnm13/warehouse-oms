-- =====================================================================
-- KiotViet FnB - Giai đoạn 1: schema đầy đủ cho 26 phân hệ
-- Quy ước: camelCase (tương thích Prisma hiện tại), rawData JSON,
-- isDeleted để xử lý sự kiện .delete, syncedAt theo dõi lần đồng bộ.
-- Mọi bảng dùng utf8mb4_unicode_ci và InnoDB.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. Nâng cấp các bảng đã có từ migration 048
-- ---------------------------------------------------------------------
ALTER TABLE kv_branches ADD COLUMN code VARCHAR(50) NULL;
ALTER TABLE kv_branches ADD COLUMN rawData JSON NULL;
ALTER TABLE kv_branches ADD COLUMN isDeleted TINYINT(1) NOT NULL DEFAULT 0;
ALTER TABLE kv_branches ADD COLUMN syncedAt DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3);
ALTER TABLE kv_branches ADD INDEX kv_branch_deleted_idx (isDeleted);

ALTER TABLE kv_invoices CHANGE COLUMN rawPayload rawData JSON NULL;
ALTER TABLE kv_invoices ADD COLUMN orderId BIGINT NULL;
ALTER TABLE kv_invoices ADD COLUMN isDeleted TINYINT(1) NOT NULL DEFAULT 0;
ALTER TABLE kv_invoices ADD INDEX kv_invoice_deleted_idx (isDeleted);
ALTER TABLE kv_invoices ADD INDEX kv_invoice_order_idx (orderId);

ALTER TABLE kv_invoice_items ADD COLUMN rawData JSON NULL;
ALTER TABLE kv_invoice_items ADD COLUMN isDeleted TINYINT(1) NOT NULL DEFAULT 0;
ALTER TABLE kv_invoice_items ADD COLUMN syncedAt DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3);
ALTER TABLE kv_invoice_items ADD INDEX kv_invoice_item_deleted_idx (isDeleted);

ALTER TABLE kv_invoice_payments CHANGE COLUMN rawPayload rawData JSON NULL;
ALTER TABLE kv_invoice_payments ADD COLUMN isDeleted TINYINT(1) NOT NULL DEFAULT 0;
ALTER TABLE kv_invoice_payments ADD COLUMN syncedAt DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3);
ALTER TABLE kv_invoice_payments ADD INDEX kv_invoice_payment_deleted_idx (isDeleted);

-- ---------------------------------------------------------------------
-- 2. Nhóm A - Danh mục nền tảng
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS kv_users (
  id BIGINT NOT NULL,
  code VARCHAR(50) NULL,
  username VARCHAR(100) NULL,
  fullName VARCHAR(255) NULL,
  phone VARCHAR(50) NULL,
  email VARCHAR(150) NULL,
  branchId INT NULL,
  isActive TINYINT(1) NOT NULL DEFAULT 1,
  rawData JSON NULL,
  isDeleted TINYINT(1) NOT NULL DEFAULT 0,
  syncedAt DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  createdAt DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updatedAt DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  KEY kv_user_username_idx (username),
  KEY kv_user_branch_idx (branchId),
  KEY kv_user_deleted_idx (isDeleted)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS kv_bank_accounts (
  id BIGINT NOT NULL,
  accountNumber VARCHAR(80) NULL,
  accountName VARCHAR(255) NULL,
  bankName VARCHAR(255) NULL,
  branchId INT NULL,
  isActive TINYINT(1) NOT NULL DEFAULT 1,
  rawData JSON NULL,
  isDeleted TINYINT(1) NOT NULL DEFAULT 0,
  syncedAt DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  createdAt DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updatedAt DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  KEY kv_bank_account_branch_idx (branchId),
  KEY kv_bank_account_deleted_idx (isDeleted)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS kv_sale_channels (
  id BIGINT NOT NULL,
  code VARCHAR(50) NULL,
  name VARCHAR(255) NOT NULL DEFAULT '',
  isActive TINYINT(1) NOT NULL DEFAULT 1,
  rawData JSON NULL,
  isDeleted TINYINT(1) NOT NULL DEFAULT 0,
  syncedAt DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  createdAt DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updatedAt DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  KEY kv_sale_channel_code_idx (code),
  KEY kv_sale_channel_deleted_idx (isDeleted)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS kv_locations (
  id BIGINT NOT NULL,
  name VARCHAR(255) NOT NULL DEFAULT '',
  branchId INT NULL,
  rawData JSON NULL,
  isDeleted TINYINT(1) NOT NULL DEFAULT 0,
  syncedAt DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  createdAt DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updatedAt DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  KEY kv_location_branch_idx (branchId),
  KEY kv_location_deleted_idx (isDeleted)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS kv_settings (
  id INT NOT NULL AUTO_INCREMENT,
  branchId INT NULL,
  rawData JSON NULL,
  syncedAt DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  createdAt DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updatedAt DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  KEY kv_setting_branch_idx (branchId)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS kv_trademarks (
  id BIGINT NOT NULL,
  name VARCHAR(255) NOT NULL DEFAULT '',
  rawData JSON NULL,
  isDeleted TINYINT(1) NOT NULL DEFAULT 0,
  syncedAt DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  createdAt DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updatedAt DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  KEY kv_trademark_deleted_idx (isDeleted)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS kv_categories (
  id BIGINT NOT NULL,
  parentId BIGINT NULL,
  code VARCHAR(80) NULL,
  name VARCHAR(255) NOT NULL DEFAULT '',
  sortOrder INT NOT NULL DEFAULT 0,
  isActive TINYINT(1) NOT NULL DEFAULT 1,
  rawData JSON NULL,
  isDeleted TINYINT(1) NOT NULL DEFAULT 0,
  syncedAt DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  createdAt DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updatedAt DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  KEY kv_category_parent_idx (parentId),
  KEY kv_category_deleted_idx (isDeleted)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS kv_products (
  id BIGINT NOT NULL,
  code VARCHAR(80) NULL,
  name VARCHAR(255) NOT NULL DEFAULT '',
  categoryId BIGINT NULL,
  unitName VARCHAR(50) NULL,
  price DECIMAL(18, 2) NOT NULL DEFAULT 0.00,
  cost DECIMAL(18, 2) NOT NULL DEFAULT 0.00,
  productType VARCHAR(50) NULL,
  isCombo TINYINT(1) NOT NULL DEFAULT 0,
  isActive TINYINT(1) NOT NULL DEFAULT 1,
  attributes JSON NULL,
  rawData JSON NULL,
  isDeleted TINYINT(1) NOT NULL DEFAULT 0,
  syncedAt DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  createdAt DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updatedAt DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  KEY kv_product_code_idx (code),
  KEY kv_product_category_idx (categoryId),
  KEY kv_product_deleted_idx (isDeleted)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS kv_product_attributes (
  id BIGINT NOT NULL,
  code VARCHAR(80) NULL,
  name VARCHAR(255) NOT NULL DEFAULT '',
  dataType VARCHAR(50) NULL,
  rawData JSON NULL,
  isDeleted TINYINT(1) NOT NULL DEFAULT 0,
  syncedAt DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  createdAt DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updatedAt DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  KEY kv_product_attribute_deleted_idx (isDeleted)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS kv_product_inventories (
  id BIGINT NOT NULL AUTO_INCREMENT,
  productId BIGINT NOT NULL,
  branchId INT NOT NULL,
  onHand DECIMAL(18, 4) NOT NULL DEFAULT 0.0000,
  reserved DECIMAL(18, 4) NOT NULL DEFAULT 0.0000,
  available DECIMAL(18, 4) NOT NULL DEFAULT 0.0000,
  rawData JSON NULL,
  syncedAt DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  createdAt DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updatedAt DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  UNIQUE KEY kv_product_inventory_unique (productId, branchId),
  KEY kv_product_inventory_branch_idx (branchId)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS kv_pricebooks (
  id BIGINT NOT NULL,
  code VARCHAR(80) NULL,
  name VARCHAR(255) NOT NULL DEFAULT '',
  branchId INT NULL,
  isActive TINYINT(1) NOT NULL DEFAULT 1,
  rawData JSON NULL,
  isDeleted TINYINT(1) NOT NULL DEFAULT 0,
  syncedAt DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  createdAt DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updatedAt DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  KEY kv_pricebook_branch_idx (branchId),
  KEY kv_pricebook_deleted_idx (isDeleted)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS kv_pricebook_details (
  id BIGINT NOT NULL,
  pricebookId BIGINT NOT NULL,
  productId BIGINT NOT NULL,
  price DECIMAL(18, 2) NOT NULL DEFAULT 0.00,
  rawData JSON NULL,
  isDeleted TINYINT(1) NOT NULL DEFAULT 0,
  syncedAt DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  createdAt DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updatedAt DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  KEY kv_pricebook_detail_book_idx (pricebookId),
  KEY kv_pricebook_detail_product_idx (productId),
  KEY kv_pricebook_detail_deleted_idx (isDeleted)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS kv_customers (
  id BIGINT NOT NULL,
  code VARCHAR(80) NULL,
  name VARCHAR(255) NOT NULL DEFAULT '',
  phone VARCHAR(50) NULL,
  email VARCHAR(150) NULL,
  address VARCHAR(500) NULL,
  groupId BIGINT NULL,
  branchId INT NULL,
  debt DECIMAL(18, 2) NOT NULL DEFAULT 0.00,
  totalRevenue DECIMAL(18, 2) NOT NULL DEFAULT 0.00,
  isActive TINYINT(1) NOT NULL DEFAULT 1,
  rawData JSON NULL,
  isDeleted TINYINT(1) NOT NULL DEFAULT 0,
  syncedAt DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  createdAt DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updatedAt DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  KEY kv_customer_code_idx (code),
  KEY kv_customer_phone_idx (phone),
  KEY kv_customer_group_idx (groupId),
  KEY kv_customer_branch_idx (branchId),
  KEY kv_customer_deleted_idx (isDeleted)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS kv_customer_groups (
  id BIGINT NOT NULL,
  name VARCHAR(255) NOT NULL DEFAULT '',
  description VARCHAR(500) NULL,
  rawData JSON NULL,
  isDeleted TINYINT(1) NOT NULL DEFAULT 0,
  syncedAt DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  createdAt DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updatedAt DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  KEY kv_customer_group_deleted_idx (isDeleted)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS kv_suppliers (
  id BIGINT NOT NULL,
  code VARCHAR(80) NULL,
  name VARCHAR(255) NOT NULL DEFAULT '',
  phone VARCHAR(50) NULL,
  email VARCHAR(150) NULL,
  address VARCHAR(500) NULL,
  debt DECIMAL(18, 2) NOT NULL DEFAULT 0.00,
  rawData JSON NULL,
  isDeleted TINYINT(1) NOT NULL DEFAULT 0,
  syncedAt DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  createdAt DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updatedAt DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  KEY kv_supplier_code_idx (code),
  KEY kv_supplier_deleted_idx (isDeleted)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---------------------------------------------------------------------
-- 3. Nhóm B - Giao dịch bán hàng & kho
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS kv_orders (
  id BIGINT NOT NULL,
  code VARCHAR(80) NOT NULL DEFAULT '',
  branchId INT NULL,
  purchaseDate DATETIME(3) NULL,
  status INT NOT NULL DEFAULT 1,
  statusValue VARCHAR(80) NULL,
  customerId BIGINT NULL,
  customerName VARCHAR(255) NULL,
  total DECIMAL(18, 2) NOT NULL DEFAULT 0.00,
  discount DECIMAL(18, 2) NOT NULL DEFAULT 0.00,
  note TEXT NULL,
  lastModifiedDate DATETIME(3) NULL,
  rawData JSON NULL,
  isDeleted TINYINT(1) NOT NULL DEFAULT 0,
  syncedAt DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  createdAt DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updatedAt DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  KEY kv_order_branch_date_idx (branchId, purchaseDate),
  KEY kv_order_status_idx (status),
  KEY kv_order_modified_idx (lastModifiedDate),
  KEY kv_order_deleted_idx (isDeleted)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS kv_order_items (
  id BIGINT NOT NULL AUTO_INCREMENT,
  orderId BIGINT NOT NULL,
  productId BIGINT NULL,
  productCode VARCHAR(80) NULL,
  productName VARCHAR(255) NOT NULL DEFAULT '',
  unitName VARCHAR(50) NULL,
  quantity DECIMAL(18, 4) NOT NULL DEFAULT 0.0000,
  price DECIMAL(18, 2) NOT NULL DEFAULT 0.00,
  discount DECIMAL(18, 2) NOT NULL DEFAULT 0.00,
  total DECIMAL(18, 2) NOT NULL DEFAULT 0.00,
  sortOrder INT NOT NULL DEFAULT 0,
  rawData JSON NULL,
  syncedAt DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  createdAt DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  KEY kv_order_item_order_idx (orderId),
  KEY kv_order_item_product_idx (productId)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS kv_returns (
  id BIGINT NOT NULL,
  code VARCHAR(80) NOT NULL DEFAULT '',
  branchId INT NULL,
  invoiceId BIGINT NULL,
  customerId BIGINT NULL,
  customerName VARCHAR(255) NULL,
  returnDate DATETIME(3) NULL,
  status INT NOT NULL DEFAULT 1,
  statusValue VARCHAR(80) NULL,
  total DECIMAL(18, 2) NOT NULL DEFAULT 0.00,
  note TEXT NULL,
  lastModifiedDate DATETIME(3) NULL,
  rawData JSON NULL,
  isDeleted TINYINT(1) NOT NULL DEFAULT 0,
  syncedAt DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  createdAt DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updatedAt DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  KEY kv_return_branch_date_idx (branchId, returnDate),
  KEY kv_return_invoice_idx (invoiceId),
  KEY kv_return_modified_idx (lastModifiedDate),
  KEY kv_return_deleted_idx (isDeleted)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS kv_purchase_orders (
  id BIGINT NOT NULL,
  code VARCHAR(80) NOT NULL DEFAULT '',
  branchId INT NULL,
  supplierId BIGINT NULL,
  supplierName VARCHAR(255) NULL,
  orderDate DATETIME(3) NULL,
  status INT NOT NULL DEFAULT 1,
  statusValue VARCHAR(80) NULL,
  total DECIMAL(18, 2) NOT NULL DEFAULT 0.00,
  note TEXT NULL,
  lastModifiedDate DATETIME(3) NULL,
  rawData JSON NULL,
  isDeleted TINYINT(1) NOT NULL DEFAULT 0,
  syncedAt DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  createdAt DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updatedAt DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  KEY kv_purchase_order_branch_date_idx (branchId, orderDate),
  KEY kv_purchase_order_supplier_idx (supplierId),
  KEY kv_purchase_order_status_idx (status),
  KEY kv_purchase_order_modified_idx (lastModifiedDate),
  KEY kv_purchase_order_deleted_idx (isDeleted)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS kv_purchase_order_items (
  id BIGINT NOT NULL AUTO_INCREMENT,
  purchaseOrderId BIGINT NOT NULL,
  productId BIGINT NULL,
  productCode VARCHAR(80) NULL,
  productName VARCHAR(255) NOT NULL DEFAULT '',
  unitName VARCHAR(50) NULL,
  quantity DECIMAL(18, 4) NOT NULL DEFAULT 0.0000,
  price DECIMAL(18, 2) NOT NULL DEFAULT 0.00,
  discount DECIMAL(18, 2) NOT NULL DEFAULT 0.00,
  total DECIMAL(18, 2) NOT NULL DEFAULT 0.00,
  sortOrder INT NOT NULL DEFAULT 0,
  rawData JSON NULL,
  syncedAt DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  createdAt DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  KEY kv_purchase_order_item_order_idx (purchaseOrderId),
  KEY kv_purchase_order_item_product_idx (productId)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS kv_transfers (
  id BIGINT NOT NULL,
  code VARCHAR(80) NOT NULL DEFAULT '',
  fromBranchId INT NULL,
  toBranchId INT NULL,
  transferDate DATETIME(3) NULL,
  status INT NOT NULL DEFAULT 1,
  statusValue VARCHAR(80) NULL,
  total DECIMAL(18, 2) NOT NULL DEFAULT 0.00,
  note TEXT NULL,
  lastModifiedDate DATETIME(3) NULL,
  rawData JSON NULL,
  isDeleted TINYINT(1) NOT NULL DEFAULT 0,
  syncedAt DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  createdAt DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updatedAt DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  KEY kv_transfer_from_branch_idx (fromBranchId),
  KEY kv_transfer_to_branch_idx (toBranchId),
  KEY kv_transfer_date_idx (transferDate),
  KEY kv_transfer_deleted_idx (isDeleted)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS kv_transfer_items (
  id BIGINT NOT NULL AUTO_INCREMENT,
  transferId BIGINT NOT NULL,
  productId BIGINT NULL,
  productCode VARCHAR(80) NULL,
  productName VARCHAR(255) NOT NULL DEFAULT '',
  unitName VARCHAR(50) NULL,
  quantity DECIMAL(18, 4) NOT NULL DEFAULT 0.0000,
  price DECIMAL(18, 2) NOT NULL DEFAULT 0.00,
  total DECIMAL(18, 2) NOT NULL DEFAULT 0.00,
  sortOrder INT NOT NULL DEFAULT 0,
  rawData JSON NULL,
  syncedAt DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  createdAt DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  KEY kv_transfer_item_transfer_idx (transferId),
  KEY kv_transfer_item_product_idx (productId)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---------------------------------------------------------------------
-- 4. Nhóm C - Tài chính, khuyến mãi, QR
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS kv_surcharges (
  id BIGINT NOT NULL,
  name VARCHAR(255) NOT NULL DEFAULT '',
  value DECIMAL(18, 2) NOT NULL DEFAULT 0.00,
  isActive TINYINT(1) NOT NULL DEFAULT 1,
  rawData JSON NULL,
  isDeleted TINYINT(1) NOT NULL DEFAULT 0,
  syncedAt DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  createdAt DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updatedAt DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  KEY kv_surcharge_deleted_idx (isDeleted)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS kv_cashflows (
  id BIGINT NOT NULL,
  code VARCHAR(80) NOT NULL DEFAULT '',
  branchId INT NULL,
  type VARCHAR(20) NULL,
  method VARCHAR(50) NULL,
  amount DECIMAL(18, 2) NOT NULL DEFAULT 0.00,
  partnerName VARCHAR(255) NULL,
  invoiceId BIGINT NULL,
  cashflowDate DATETIME(3) NULL,
  note TEXT NULL,
  lastModifiedDate DATETIME(3) NULL,
  rawData JSON NULL,
  isDeleted TINYINT(1) NOT NULL DEFAULT 0,
  syncedAt DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  createdAt DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updatedAt DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  KEY kv_cashflow_branch_date_idx (branchId, cashflowDate),
  KEY kv_cashflow_type_idx (type),
  KEY kv_cashflow_invoice_idx (invoiceId),
  KEY kv_cashflow_modified_idx (lastModifiedDate),
  KEY kv_cashflow_deleted_idx (isDeleted)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS kv_coupons (
  id BIGINT NOT NULL,
  code VARCHAR(80) NULL,
  name VARCHAR(255) NOT NULL DEFAULT '',
  value DECIMAL(18, 2) NOT NULL DEFAULT 0.00,
  status INT NULL,
  statusValue VARCHAR(80) NULL,
  rawData JSON NULL,
  isDeleted TINYINT(1) NOT NULL DEFAULT 0,
  syncedAt DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  createdAt DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updatedAt DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  KEY kv_coupon_code_idx (code),
  KEY kv_coupon_status_idx (status),
  KEY kv_coupon_deleted_idx (isDeleted)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS kv_vouchers (
  id BIGINT NOT NULL,
  code VARCHAR(80) NULL,
  name VARCHAR(255) NOT NULL DEFAULT '',
  campaignId BIGINT NULL,
  branchId INT NULL,
  value DECIMAL(18, 2) NOT NULL DEFAULT 0.00,
  status INT NULL,
  statusValue VARCHAR(80) NULL,
  issuedAt DATETIME(3) NULL,
  expiredAt DATETIME(3) NULL,
  rawData JSON NULL,
  isDeleted TINYINT(1) NOT NULL DEFAULT 0,
  syncedAt DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  createdAt DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updatedAt DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  KEY kv_voucher_code_idx (code),
  KEY kv_voucher_campaign_idx (campaignId),
  KEY kv_voucher_branch_idx (branchId),
  KEY kv_voucher_status_idx (status),
  KEY kv_voucher_deleted_idx (isDeleted)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS kv_qr_transactions (
  id VARCHAR(100) NOT NULL,
  invoiceId BIGINT NULL,
  orderId BIGINT NULL,
  branchId INT NULL,
  bankAccountId BIGINT NULL,
  amount DECIMAL(18, 2) NOT NULL DEFAULT 0.00,
  status VARCHAR(30) NULL,
  statusValue VARCHAR(80) NULL,
  qrContent LONGTEXT NULL,
  paidAt DATETIME(3) NULL,
  rawData JSON NULL,
  isDeleted TINYINT(1) NOT NULL DEFAULT 0,
  syncedAt DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  createdAt DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updatedAt DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  KEY kv_qr_invoice_idx (invoiceId),
  KEY kv_qr_order_idx (orderId),
  KEY kv_qr_branch_idx (branchId),
  KEY kv_qr_status_idx (status),
  KEY kv_qr_deleted_idx (isDeleted)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---------------------------------------------------------------------
-- 5. Hạ tầng theo dõi đồng bộ
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS kv_sync_cursors (
  syncKey VARCHAR(80) NOT NULL,
  resource VARCHAR(50) NOT NULL,
  lastModifiedFrom DATETIME(3) NULL,
  lastRunAt DATETIME(3) NULL,
  lastStatus VARCHAR(20) NOT NULL DEFAULT 'IDLE',
  lastMessage VARCHAR(500) NULL,
  extra JSON NULL,
  updatedAt DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (syncKey),
  KEY kv_sync_cursor_resource_idx (resource)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS kv_sync_logs (
  id BIGINT NOT NULL AUTO_INCREMENT,
  syncKey VARCHAR(80) NOT NULL,
  resource VARCHAR(50) NOT NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'RUNNING',
  message VARCHAR(500) NULL,
  fetched INT NOT NULL DEFAULT 0,
  processed INT NOT NULL DEFAULT 0,
  failed INT NOT NULL DEFAULT 0,
  durationMs INT NOT NULL DEFAULT 0,
  errorDetail LONGTEXT NULL,
  startedAt DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  finishedAt DATETIME(3) NULL,
  createdAt DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  KEY kv_sync_log_key_time_idx (syncKey, startedAt),
  KEY kv_sync_log_status_idx (status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---------------------------------------------------------------------
-- 6. Quyền truy cập module KiotViet
-- ---------------------------------------------------------------------
INSERT IGNORE INTO permissions (code, name, resource, action) VALUES
  ('kiotviet.view', 'Xem dữ liệu KiotViet', 'kiotviet', 'view'),
  ('kiotviet.manage', 'Đồng bộ và thao tác KiotViet', 'kiotviet', 'manage');

INSERT IGNORE INTO role_permissions (roleId, permissionId)
SELECT r.id, p.id
FROM roles r
JOIN permissions p ON p.code IN ('kiotviet.view', 'kiotviet.manage')
WHERE r.code IN ('ADMIN', 'FULL_ACCESS', 'QD');
