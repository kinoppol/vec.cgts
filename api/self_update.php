<?php
/**
 * api/self_update.php — อัปเดตระบบจาก GitHub (admin เท่านั้น)
 *   GET                      → สถานะปัจจุบัน (ไม่ใช้เครือข่าย) + ประวัติการอัปเดต
 *   POST ?action=preflight   → ตรวจความพร้อม/สิทธิ์ไฟล์ก่อนอัปเดต
 *   POST ?action=fetch       → git fetch แล้วคืนรายการ commit ใหม่ + target (sha ของ upstream)
 *   POST ?action=apply       → body {target, allow_modified} → git reset --hard target (target ต้องตรงกับ upstream)
 *   POST ?action=finalize    → (request ใหม่ = โหลดโค้ดใหม่แล้ว) ล้าง OPcache + ปรับโครงสร้างฐานข้อมูล
 * ทุก POST ต้องเป็น application/json (เบราว์เซอร์ส่งข้ามเว็บไม่ได้โดยไม่ผ่าน CORS preflight → กัน CSRF)
 */
require_once __DIR__ . '/_common.php';
require_once __DIR__ . '/_self_update.php';

$auth = require_auth();
if ($auth['role'] !== 'admin' || !empty($_SESSION['impersonator_id'])) err('Forbidden', 403);

$method = $_SERVER['REQUEST_METHOD'];
$action = $_GET['action'] ?? '';
$up     = new CgtsSelfUpdate();

function su_history(): array
{
    try {
        return getDB()->query("SELECT a.action, a.target_id, a.detail, a.created_at, u.display_name
            FROM audit_log a LEFT JOIN users u ON u.id = a.user_id
            WHERE a.action IN ('self_update','self_update_fail') ORDER BY a.id DESC LIMIT 10")->fetchAll();
    } catch (Throwable) { return []; }
}

if ($method === 'GET') {
    $why = $up->unavailable();
    json_out([
        'available'  => $why === null,
        'reason'     => $why,
        'permission' => $why === null ? $up->permissionProblem() : null,
        'status'     => $why === null ? $up->status() : null,
        'history'    => su_history(),
        'php_timeout'=> (int)ini_get('max_execution_time'),
    ]);
}

if ($method !== 'POST') err('Method not allowed', 405);
if (!str_contains(strtolower($_SERVER['CONTENT_TYPE'] ?? ''), 'application/json')) err('คำขอไม่ถูกต้อง', 400);
$in = json_decode(file_get_contents('php://input') ?: '{}', true) ?: [];
@set_time_limit(300);
ignore_user_abort(true);   // ผู้ใช้ปิดหน้าระหว่าง reset ก็ให้ git ทำงานจนจบ ไม่ค้างครึ่งทาง

$guard = function () use ($up) {
    if ($why = $up->unavailable()) err($why, 409);
    if ($p = $up->permissionProblem()) json_out(['error' => $p['msg'], 'hint' => 'แก้ด้วยคำสั่ง: ' . $p['fix'], 'permission' => $p], 409);
};

if ($action === 'preflight') {
    $guard();
    $st = $up->status();
    json_out(['ok' => true, 'status' => $st]);
}

if ($action === 'fetch') {
    $guard();
    $f = $up->fetch();
    if (!$f['ok']) json_out(['error' => 'ดึงข้อมูลจาก GitHub ไม่สำเร็จ', 'hint' => $f['hint'], 'output' => $f['out']], 502);
    $st = $up->status();
    json_out([
        'ok'       => true,
        'status'   => $st,
        'target'   => $up->revParse($st['upstream']),
        'incoming' => $up->incoming($st['upstream']),
        'output'   => $f['out'],
    ]);
}

if ($action === 'apply') {
    $guard();
    $target = (string)($in['target'] ?? '');
    if (!preg_match('/^[0-9a-f]{40}$/', $target)) err('ไม่ได้ระบุเวอร์ชันเป้าหมาย — กรุณาตรวจอัปเดตก่อน', 400);

    $lock = fopen(sys_get_temp_dir() . '/cgts_self_update_' . md5($up->root()) . '.lock', 'c');
    if (!$lock || !flock($lock, LOCK_EX | LOCK_NB)) err('มีการอัปเดตอื่นกำลังทำงานอยู่ — กรุณารอสักครู่', 409);

    $st = $up->status();
    if ($up->revParse($st['upstream']) !== $target) err('มีเวอร์ชันใหม่กว่าที่ตรวจไว้ — กรุณาตรวจอัปเดตอีกครั้ง', 409);
    if ($st['ahead'] > 0)
        err("เครื่องนี้มี {$st['ahead']} commit ที่ยังไม่ได้ push ขึ้น GitHub — ถ้าอัปเดตตอนนี้ commit เหล่านั้นจะหายไป จึงหยุดไว้ก่อน", 409);
    if ($st['modified_count'] > 0 && empty($in['allow_modified']))
        err("มีไฟล์ที่ถูกแก้บนเซิร์ฟเวอร์ {$st['modified_count']} ไฟล์ซึ่งจะถูกทับ — ต้องยืนยันก่อน", 409);

    $from = $st['commit'];
    if ($from['sha'] === $target) {
        flock($lock, LOCK_UN);
        json_out(['ok' => true, 'unchanged' => true, 'from' => $from, 'output' => 'เป็นเวอร์ชันล่าสุดอยู่แล้ว']);
    }
    $n = count($up->incoming($target, 500));
    $r = $up->reset($target);
    if (function_exists('opcache_reset')) @opcache_reset();
    flock($lock, LOCK_UN);

    if (!$r['ok']) {
        audit('self_update_fail', substr($target, 0, 7), mb_substr('จาก ' . $from['short'] . ' — ' . $r['hint'] . ' — ' . $r['out'], 0, 1000));
        json_out(['error' => 'ติดตั้งไฟล์เวอร์ชันใหม่ไม่สำเร็จ', 'hint' => $r['hint'], 'output' => $r['out']], 500);
    }
    $to = $up->status()['commit'];
    audit('self_update', $to['short'], mb_substr("จาก {$from['short']} → {$to['short']} ($n commit) · {$to['subject']}", 0, 1000));
    json_out(['ok' => true, 'from' => $from, 'to' => $to, 'commits' => $n, 'output' => $r['out']]);
}

if ($action === 'finalize') {
    if (function_exists('opcache_reset')) @opcache_reset();
    require_once __DIR__ . '/../db/auto_migrate.php';   // request ใหม่ → โหลดไฟล์ migration ของเวอร์ชันใหม่
    $db  = getDB();
    $log = [];
    if (cgts_schema_db_version($db) !== CGTS_SCHEMA_VER) $log = cgts_schema_apply($db);
    $ok  = count(array_filter($log, fn($l) => !$l['ok'])) === 0;
    if ($log) audit('schema_apply', null, mb_substr('หลังอัปเดตระบบ — ' . ($ok ? 'สำเร็จ' : 'มีข้อผิดพลาด') . ' — ' . implode('; ', array_column($log, 'msg')), 0, 500));
    json_out(['ok' => $ok, 'log' => $log, 'schema_version' => CGTS_SCHEMA_VER, 'status' => $up->status()]);
}

err('Unknown action', 400);
