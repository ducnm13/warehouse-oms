-- 050_kiotviet_isdeleted
-- Bổ sung cột isDeleted (xử lý sự kiện .delete từ webhook/polling) cho các bảng
-- con của KiotViet FnB còn thiếu trong migration 049.

ALTER TABLE kv_settings ADD COLUMN isDeleted TINYINT(1) NOT NULL DEFAULT 0;
ALTER TABLE kv_settings ADD INDEX kv_setting_deleted_idx (isDeleted);

ALTER TABLE kv_product_inventories ADD COLUMN isDeleted TINYINT(1) NOT NULL DEFAULT 0;
ALTER TABLE kv_product_inventories ADD INDEX kv_product_inventory_deleted_idx (isDeleted);

ALTER TABLE kv_order_items ADD COLUMN isDeleted TINYINT(1) NOT NULL DEFAULT 0;
ALTER TABLE kv_order_items ADD INDEX kv_order_item_deleted_idx (isDeleted);

ALTER TABLE kv_purchase_order_items ADD COLUMN isDeleted TINYINT(1) NOT NULL DEFAULT 0;
ALTER TABLE kv_purchase_order_items ADD INDEX kv_purchase_order_item_deleted_idx (isDeleted);

ALTER TABLE kv_transfer_items ADD COLUMN isDeleted TINYINT(1) NOT NULL DEFAULT 0;
ALTER TABLE kv_transfer_items ADD INDEX kv_transfer_item_deleted_idx (isDeleted);
