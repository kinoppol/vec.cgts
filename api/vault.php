<?php
/* ============================================================
   api/vault.php — การเข้ารหัสไฟล์ตามชั้นความลับ
   POST ?action=unlock {password}  → ยืนยันรหัสผ่านเพื่อเปิดไฟล์ลับมาก/ลับที่สุด (ทุกผู้ใช้, มีผล 15 นาที)
   GET                            → สถานะ: กุญแจ, จำนวนไฟล์แต่ละระดับ, ไฟล์ที่ค้าง (admin)
   POST ?action=run {offset}       → ปรับไฟล์เดิมให้ตรงชั้นความลับ ~4 วินาทีต่อรอบ (admin)
   POST ?action=probe              → สร้างไฟล์ทดสอบให้เบราว์เซอร์ลองเปิดลิงก์ตรง (admin)
   POST ?action=probe_end {name}   → ลบไฟล์ทดสอบ
   ============================================================ */
require_once __DIR__ . '/_common.php';

$auth   = require_auth();
$db     = getDB();
$method = $_SERVER['REQUEST_METHOD'];
$action = $_GET['action'] ?? '';
$in     = [];
if ($method === 'POST') {
    if (!str_contains(strtolower($_SERVER['CONTENT_TYPE'] ?? ''), 'application/json')) err('คำขอไม่ถูกต้อง', 400);
    $in = json_decode(file_get_contents('php://input') ?: '{}', true) ?: [];
}

if ($method === 'POST' && $action === 'unlock') {
    if (!empty($_SESSION['impersonator_id'])) err('เปิดเอกสารลับมาก/ลับที่สุดขณะสวมสิทธิ์ไม่ได้', 403);
    $f = $db->prepare("SELECT COUNT(*) FROM audit_log WHERE user_id = ? AND action = 'file_unlock_denied' AND created_at > NOW() - INTERVAL 10 MINUTE");
    $f->execute([$auth['id']]);
    if ((int)$f->fetchColumn() >= 5) err('กรอกรหัสผ่านผิดหลายครั้ง — กรุณารอ 10 นาทีแล้วลองใหม่', 429);
    $q = $db->prepare('SELECT password_hash FROM users WHERE id = ? AND active = 1');
    $q->execute([$auth['id']]);
    if (!password_verify((string)($in['password'] ?? ''), (string)$q->fetchColumn())) {
        audit('file_unlock_denied', null, 'รหัสผ่านไม่ถูกต้อง');
        err('รหัสผ่านไม่ถูกต้อง', 403);
    }
    $_SESSION['vault_unlock'] = ['uid' => (int)$auth['id'], 'until' => time() + VAULT_UNLOCK_SECS];
    audit('file_unlock', null, 'ยืนยันรหัสผ่านเพื่อเปิดเอกสารลับมาก/ลับที่สุด');
    json_out(['ok' => true, 'seconds' => VAULT_UNLOCK_SECS]);
}

if ($auth['role'] !== 'admin' || !empty($_SESSION['impersonator_id'])) err('เฉพาะผู้ดูแลระบบ (admin) เท่านั้น', 403);
session_write_close();

/** ไฟล์ทุกชิ้นพร้อมชั้นสูงสุด เรียงตามชื่อ: [stored_name => level] */
function vault_all_files(PDO $db): array
{
    $sql = "SELECT f.stored_name AS n, f.cls AS a, c.cls AS b FROM case_files f LEFT JOIN cases c ON c.id = f.case_id WHERE f.stored_name IS NOT NULL AND f.stored_name <> ''";
    $rows = $db->query($sql)->fetchAll();
    try { $rows = array_merge($rows, $db->query("SELECT e.attachment_path AS n, c.cls AS a, c.cls AS b FROM case_events e JOIN cases c ON c.id = e.case_id WHERE e.attachment_path IS NOT NULL AND e.attachment_path <> ''")->fetchAll()); }
    catch (PDOException) {}
    $out = [];
    foreach ($rows as $r) $out[$r['n']] = max($out[$r['n']] ?? 0, vault_level($r['a']), vault_level($r['b']));
    ksort($out, SORT_STRING);
    return $out;
}

if ($method === 'GET') {
    $tiers = array_fill(0, 3, ['files' => 0, 'ok' => 0]);
    $missing = 0;
    foreach (vault_all_files($db) as $n => $lv) {
        $p = vault_upload_dir() . basename((string)$n);
        if (!is_file($p)) { $missing++; continue; }
        $t = vault_tier($lv);
        $tiers[$t]['files']++;
        if (vault_file_tier($p) === $t) $tiers[$t]['ok']++;
    }
    $keys = [];
    foreach ([1, 2] as $n) {
        $k = ['n' => $n, 'file' => vault_key_path($n), 'exists' => is_file(vault_key_path($n)), 'error' => null];
        $s = $db->prepare('SELECT `value` FROM app_settings WHERE `key` = ?'); $s->execute(["vault_key_{$n}"]);
        $known = $s->fetchColumn();
        if ($k['exists'] || $known) { try { vault_key($n); } catch (Throwable $e) { $k['error'] = $e->getMessage(); } }
        elseif (!is_writable(dirname(vault_key_path($n)))) $k['error'] = 'เว็บเซิร์ฟเวอร์ไม่มีสิทธิ์เขียนโฟลเดอร์ ' . dirname(vault_key_path($n)) . ' จึงสร้างกุญแจไม่ได้';
        $keys[] = $k;
    }
    json_out(['tiers' => $tiers, 'missing' => $missing, 'keys' => $keys, 'unlock_minutes' => intdiv(VAULT_UNLOCK_SECS, 60)]);
}

if ($method === 'POST' && $action === 'run') {
    $files = vault_all_files($db);
    $names = array_map('strval', array_keys($files));
    $i = max(0, (int)($in['offset'] ?? 0)); $t0 = microtime(true); $changed = 0; $errors = [];
    @set_time_limit(0);
    for (; $i < count($names); $i++) {
        if (microtime(true) - $t0 > 4.0) break;
        $p = vault_upload_dir() . basename($names[$i]);
        if (!is_file($p)) continue;
        try { if (vault_protect($p, vault_tier($files[$names[$i]]))) $changed++; }
        catch (Throwable $e) { $errors[] = $names[$i] . ': ' . $e->getMessage(); }
    }
    if ($changed || $errors) audit('vault_run', null, "ปรับไฟล์ตามชั้นความลับ {$changed} ไฟล์" . ($errors ? ' · ผิดพลาด ' . count($errors) : ''));
    json_out(['offset' => $i, 'total' => count($names), 'changed' => $changed, 'errors' => array_slice($errors, 0, 5), 'done' => $i >= count($names)]);
}

if ($method === 'POST' && $action === 'probe') {
    $n = 'probe_' . bin2hex(random_bytes(8)) . '.txt';
    $paths = [];
    foreach (['uploads', 'config', 'data'] as $d)
        if (@file_put_contents(dirname(__DIR__) . "/{$d}/{$n}", 'cgts-probe') !== false) $paths[] = "{$d}/{$n}";
    json_out(['name' => $n, 'paths' => $paths]);
}

if ($method === 'POST' && $action === 'probe_end') {
    $n = (string)($in['name'] ?? '');
    if (!preg_match('/^probe_[0-9a-f]{16}\.txt$/', $n)) err('คำขอไม่ถูกต้อง', 400);
    foreach (['uploads', 'config', 'data'] as $d) @unlink(dirname(__DIR__) . "/{$d}/{$n}");
    json_out(['ok' => true]);
}

err('Method not allowed', 405);
