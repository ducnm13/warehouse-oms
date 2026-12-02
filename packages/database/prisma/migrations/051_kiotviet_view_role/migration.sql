-- Vai trò "Xem KiotViet": cho phép một tài khoản được gán thêm vai trò thứ hai
-- chỉ để xem dữ liệu KiotViet, không cần quyền quản trị (ADMIN/FULL_ACCESS/QD).
--
-- Cách dùng: vào Người dùng → sửa tài khoản → tick thêm "Xem KiotViet".
-- Quyền kiotviet.manage (đồng bộ, sửa, xóa) KHÔNG được cấp cho vai trò này.

INSERT IGNORE INTO permissions (code, name, resource, action) VALUES
  ('kiotviet.view', 'Xem dữ liệu KiotViet', 'kiotviet', 'view');

INSERT IGNORE INTO roles (code, name, description, isSystem) VALUES
  ('KIOTVIET_VIEW', 'Xem KiotViet', 'Chỉ xem dữ liệu KiotViet, không đồng bộ hay chỉnh sửa', TRUE);

INSERT IGNORE INTO role_permissions (roleId, permissionId)
SELECT r.id, p.id
FROM roles r
JOIN permissions p ON p.code = 'kiotviet.view'
WHERE r.code = 'KIOTVIET_VIEW';
