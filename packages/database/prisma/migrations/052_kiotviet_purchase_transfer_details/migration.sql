-- Bổ sung trường chi tiết cho Nhập hàng (purchaseorders) và Chuyển hàng (transfers)
-- theo tài liệu KiotViet. Các cột đều nullable/default để chạy idempotent trên DB cũ.

ALTER TABLE kv_purchase_orders
  ADD COLUMN supplierCode VARCHAR(80) NULL,
  ADD COLUMN partnerType VARCHAR(50) NULL,
  ADD COLUMN purchaseById BIGINT NULL,
  ADD COLUMN purchaseName VARCHAR(255) NULL,
  ADD COLUMN discountRatio DECIMAL(18, 4) NULL,
  ADD COLUMN totalTax DECIMAL(18, 2) NOT NULL DEFAULT 0.00;

ALTER TABLE kv_purchase_order_items
  ADD COLUMN serialNumbers TEXT NULL,
  ADD COLUMN batchId BIGINT NULL,
  ADD COLUMN batchName VARCHAR(255) NULL,
  ADD COLUMN batchExpireDate DATETIME(3) NULL,
  ADD COLUMN taxAmount DECIMAL(18, 2) NOT NULL DEFAULT 0.00;

CREATE TABLE IF NOT EXISTS kv_purchase_order_payments (
  id BIGINT NOT NULL AUTO_INCREMENT,
  purchaseOrderId BIGINT NOT NULL,
  paymentId BIGINT NULL,
  code VARCHAR(80) NULL,
  paymentMethod VARCHAR(50) NULL,
  status INT NOT NULL DEFAULT 1,
  statusValue VARCHAR(80) NULL,
  amount DECIMAL(18, 2) NOT NULL DEFAULT 0.00,
  paidDate DATETIME(3) NULL,
  rawData JSON NULL,
  isDeleted BOOLEAN NOT NULL DEFAULT FALSE,
  syncedAt DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  createdAt DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  INDEX kv_purchase_order_payment_order_idx (purchaseOrderId),
  INDEX kv_purchase_order_payment_date_idx (paidDate),
  INDEX kv_purchase_order_payment_deleted_idx (isDeleted)
);

ALTER TABLE kv_transfers
  ADD COLUMN receivedDate DATETIME(3) NULL,
  ADD COLUMN createdById BIGINT NULL,
  ADD COLUMN createdByName VARCHAR(255) NULL,
  ADD COLUMN noteBySource TEXT NULL,
  ADD COLUMN noteByDestination TEXT NULL;

ALTER TABLE kv_transfer_items
  ADD COLUMN sendQuantity DECIMAL(18, 4) NOT NULL DEFAULT 0.0000,
  ADD COLUMN receiveQuantity DECIMAL(18, 4) NOT NULL DEFAULT 0.0000,
  ADD COLUMN sendPrice DECIMAL(18, 2) NOT NULL DEFAULT 0.00,
  ADD COLUMN receivePrice DECIMAL(18, 2) NOT NULL DEFAULT 0.00,
  ADD COLUMN totalTransfer DECIMAL(18, 2) NOT NULL DEFAULT 0.00,
  ADD COLUMN totalReceive DECIMAL(18, 2) NOT NULL DEFAULT 0.00;
