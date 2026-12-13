<?php
require_once __DIR__ . '/_common.php';
$auth = require_auth();

if ($_SERVER['REQUEST_METHOD'] !== 'POST') err('Method not allowed', 405);

$caseId = trim($_POST['case_id'] ?? '');
$cls    = $_POST['cls'] ?? 'public';
if (!$caseId) err('ต้องระบุ case_id');
if (!isset(VAULT_LEVELS[$cls])) err('ชั้นความลับไม่ถูกต้อง');

$db   = getDB();
$stmt = $db->prepare('SELECT cls FROM cases WHERE id = ?');
$stmt->execute([$caseId]);
$case = $stmt->fetch();
if (!$case) err('ไม่พบสำนวน', 404);
require_case_access($db, $auth, $caseId, 'ท่านไม่มีสิทธิ์แนบไฟล์ในสำนวนนี้');
if (vault_level($case['cls']) > vault_level($cls)) $cls = $case['cls'];   // ไฟล์ต้องไม่ต่ำกว่าชั้นของสำนวน


$file     = upload_take('file');
$origName = upload_orig_name((string)$file['name']);


// whitelist extensions
$ext = strtolower(pathinfo($origName, PATHINFO_EXTENSION));
if (!in_array($ext, ['pdf','jpg','jpeg','png','gif','webp','bmp','zip','docx','xlsx'], true)) {
    err('ประเภทไฟล์ไม่รองรับ');
}

$uploadDir = __DIR__ . '/../uploads/';
$storedName = bin2hex(random_bytes(16)) . '.' . $ext;
if (!move_uploaded_file($file['tmp_name'], $uploadDir . $storedName)) {
    err('บันทึกไฟล์ล้มเหลว', 500);
}

$sizeLabel = $file['size'] >= 1048576
    ? round($file['size'] / 1048576, 1) . ' MB'
    : round($file['size'] / 1024, 0) . ' KB';

$db->prepare(
    'INSERT INTO case_files (case_id, filename, stored_name, size_label, cls) VALUES (?,?,?,?,?)'
)->execute([$caseId, $origName, $storedName, $sizeLabel, $cls]);

$newId = (int)$db->lastInsertId();
if ($ve = vault_sync($db, $storedName)) {   // เข้ารหัสไม่ได้ → ไม่เก็บไฟล์ลับแบบไม่เข้ารหัส
    $db->prepare('DELETE FROM case_files WHERE id = ?')->execute([$newId]);
    @unlink($uploadDir . $storedName);
    err('เข้ารหัสไฟล์ชั้นความลับไม่สำเร็จ จึงไม่ได้บันทึกไฟล์: ' . $ve, 500);
}
audit('upload_file', $caseId, $origName);
json_out(['ok' => true, 'id' => $newId, 'filename' => $origName, 'size' => $sizeLabel], 201);
