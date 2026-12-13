<?php
/* ============================================================
   api/file.php — เสิร์ฟไฟล์แนบอย่างปลอดภัย
   GET ?event=<event_id>  — ไฟล์แนบ event ขั้นตอน
   GET ?case=<stored_name> — ไฟล์แนบสำนวน (case_files)
   ต้องล็อกอินทุกกรณี; บันทึก audit log
   ไฟล์ของสำนวนเปิดได้เฉพาะผู้ที่เข้าถึงสำนวนนั้นได้ (case_can_access) หรือสำนวนที่เวียนให้ทุกคนแล้ว → ไม่ใช่ = 403 code=no_access
   ไฟล์ชั้นลับขึ้นไปถอดรหัสระหว่างส่ง (api/_vault.php) · ลับมาก/ลับที่สุดต้องยืนยันรหัสผ่านซ้ำ → 403 code=unlock_required
   &check=1 → {need_unlock, level} ไม่ส่งไฟล์ (หน้าเว็บใช้ถามก่อนเปิด)
   ============================================================ */
require_once __DIR__ . '/_common.php';

$actor = require_auth();

if ($_SERVER['REQUEST_METHOD'] !== 'GET') err('Method not allowed', 405);

$db          = getDB();
$deny = function (string $caseId, string $what): never {
    audit('file_denied', $caseId, $what);
    json_out(['error' => 'ท่านไม่มีสิทธิ์เปิดไฟล์ของสำนวนนี้ — เปิดได้เฉพาะผู้ที่เกี่ยวข้องกับสำนวน', 'code' => 'no_access'], 403);
};
$uploadDir   = realpath(__DIR__ . '/../uploads') . DIRECTORY_SEPARATOR;
$inline      = (($_GET['inline'] ?? '0') === '1'); // ?inline=1 → view in browser

/* ── event attachment ── */
if (isset($_GET['event'])) {
    $eid  = (int)$_GET['event'];
    $stmt = $db->prepare('SELECT case_id, attachment_name, attachment_path FROM case_events WHERE id = ?');
    $stmt->execute([$eid]);
    $ev   = $stmt->fetch();
    if (!$ev || !$ev['attachment_path']) err('ไม่พบไฟล์', 404);
    if (!case_can_access($db, $actor, (string)$ev['case_id'])) $deny((string)$ev['case_id'], 'event=' . $eid);

    $path     = $uploadDir . basename($ev['attachment_path']);
    $origName = $ev['attachment_name'] ?: 'document.pdf';
    $caseId   = $ev['case_id'];
}

/* ── case file (case_files table) ── */
elseif (isset($_GET['case'])) {
    $stored = basename($_GET['case']);
    $stmt   = $db->prepare('SELECT case_id, filename, stored_name FROM case_files WHERE stored_name = ? ORDER BY id');
    $stmt->execute([$stored]);
    $rows   = $stmt->fetchAll();   // ปกติ 1 แถว — เรื่องที่คัดลอกมาอาจอ้างไฟล์เดียวกัน
    if (!$rows) err('ไม่พบไฟล์', 404);
    $cf = null;
    foreach ($rows as $r) if (case_can_access($db, $actor, (string)$r['case_id'])) { $cf = $r; break; }
    if (!$cf) {
        try {   // สำนวนที่เวียนหนังสือแล้ว ผู้ใช้ทุกคนเปิดไฟล์ได้
            $cq = $db->prepare('SELECT 1 FROM circulars WHERE case_id = ? LIMIT 1');
            foreach ($rows as $r) { $cq->execute([$r['case_id']]); if ($cq->fetchColumn()) { $cf = $r; break; } }
        } catch (PDOException) {}
    }
    if (!$cf) $deny((string)$rows[0]['case_id'], $stored);

    $path     = $uploadDir . $cf['stored_name'];
    $origName = $cf['filename'] ?: 'document';
    $caseId   = $cf['case_id'];
}

/* ── circular file (หนังสือเวียน — ผู้ใช้ทุกคนเปิดได้) ── */
elseif (isset($_GET['circular'])) {
    $stored = basename($_GET['circular']);
    $stmt   = $db->prepare('SELECT circular_id, filename, stored_name FROM circular_files WHERE stored_name = ?');
    $stmt->execute([$stored]);
    $cf     = $stmt->fetch();
    if (!$cf) err('ไม่พบไฟล์', 404);

    $path     = $uploadDir . $cf['stored_name'];
    $origName = $cf['filename'] ?: 'document';
    $caseId   = 'CIR-' . $cf['circular_id'];
}

else {
    err('ต้องระบุ ?event= หรือ ?case= หรือ ?circular=');
}

if (!file_exists($path) || !is_file($path)) err('ไม่พบไฟล์บนเซิร์ฟเวอร์', 404);

// ตรวจ path traversal
if (strpos(realpath($path), $uploadDir) !== 0) err('Access denied', 403);

$level  = isset($_GET['circular']) ? 0 : vault_level_of_stored($db, basename($path));
$locked = vault_tier($level) >= 2 && !vault_unlocked();
if (!empty($_GET['check'])) json_out(['need_unlock' => $locked, 'level' => $level]);
if ($locked) json_out(['error' => 'เอกสารชั้นลับมาก/ลับที่สุด — กรุณายืนยันรหัสผ่านก่อนเปิด', 'code' => 'unlock_required'], 403);

try { $opened = vault_open($path); }
catch (Throwable $e) {
    audit('vault_error', $caseId, mb_substr(basename($path) . ': ' . $e->getMessage(), 0, 500));
    err('เปิดไฟล์เข้ารหัสไม่ได้: ' . $e->getMessage(), 500);
}

audit('file_download', $caseId, basename($path));

$ext  = strtolower(pathinfo($path, PATHINFO_EXTENSION));
$mime = match($ext) {
    'pdf'  => 'application/pdf',
    'jpg', 'jpeg' => 'image/jpeg',
    'png'  => 'image/png',
    'gif'  => 'image/gif',
    'webp' => 'image/webp',
    'bmp'  => 'image/bmp',
    'docx' => 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'xlsx' => 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'zip'  => 'application/zip',
    default => 'application/octet-stream',
};

$disposition = ($inline && in_array($ext, ['pdf','jpg','jpeg','png','gif','webp','bmp'], true)) ? 'inline' : 'attachment';

header('Content-Type: ' . $mime);
header('Content-Disposition: ' . $disposition . '; filename="' . rawurlencode($origName) . '"');
header('Content-Length: ' . $opened[1]);
header('Cache-Control: ' . ($level > 0 ? 'private, no-store' : 'private, max-age=300'));
header('X-Content-Type-Options: nosniff');

session_write_close();
@set_time_limit(0);
while (ob_get_level() > 0) ob_end_clean();
try { vault_stream($opened, function (string $s) { echo $s; flush(); }); }
catch (Throwable $e) { audit('vault_error', $caseId, mb_substr(basename($path) . ': ' . $e->getMessage(), 0, 500)); }
exit;
