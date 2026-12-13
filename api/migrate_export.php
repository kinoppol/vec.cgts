<?php
/**
 * api/migrate_export.php — ส่งออกข้อมูลทั้งระบบเป็น .zip เพื่อย้ายไปเซิร์ฟเวอร์เครื่องใหม่ (admin เท่านั้น)
 *   GET                       → ขนาดโดยประมาณ (ฐานข้อมูล / ไฟล์อัปโหลด) + ประวัติการส่งออก
 *   POST {password, include_key}  → ยืนยันรหัสผ่าน admin แล้วคืน token ใช้ครั้งเดียว (อายุ 5 นาที)
 *   GET ?token=...            → stream ไฟล์ zip:
 *        database.sql            ทุกตาราง (DROP + CREATE + INSERT) — นำเข้าด้วย mysql < database.sql
 *        uploads/**              ไฟล์แนบ/ลายเซ็น/รูปโปรไฟล์ทั้งหมด
 *        config/ai_secret.key    คีย์ถอดรหัส API key ของ AI และลายเซ็น (ถ้าเลือก)
 *        config/file_vault_N.php กุญแจเข้ารหัสไฟล์ชั้นความลับ (ใส่เสมอถ้ามี — ขาดแล้วเปิดไฟล์ลับไม่ได้ถาวร)
 *        manifest.json, README-ย้ายระบบ.txt
 * POST ต้องเป็น application/json (กัน CSRF) · ไม่อนุญาตระหว่างสวมสิทธิ์ผู้ใช้อื่น
 */
require_once __DIR__ . '/_common.php';
require_once __DIR__ . '/_zipstream.php';
require_once __DIR__ . '/_migrate.php';

$auth = require_auth();
if ($auth['role'] !== 'admin' || !empty($_SESSION['impersonator_id'])) err('เฉพาะผู้ดูแลระบบ (admin) เท่านั้น', 403);

$db      = getDB();
$root    = dirname(__DIR__);
$uploads = $root . '/uploads';
$keyFile = $root . '/config/ai_secret.key';
$vaultKeys = array_filter([1 => vault_key_path(1), 2 => vault_key_path(2)], 'is_file');
$method  = $_SERVER['REQUEST_METHOD'];

function mx_scan_uploads(string $dir): array
{
    $n = 0; $bytes = 0;
    if (!is_dir($dir)) return ['files' => 0, 'bytes' => 0];
    $it = new RecursiveIteratorIterator(new RecursiveDirectoryIterator($dir, FilesystemIterator::SKIP_DOTS));
    foreach ($it as $f) if ($f->isFile()) { $n++; $bytes += $f->getSize(); }
    return ['files' => $n, 'bytes' => $bytes];
}

/* ───────── GET: ข้อมูลประกอบ ───────── */
if ($method === 'GET' && !isset($_GET['token'])) {
    $dbInfo = $db->query("SELECT COUNT(*) AS tables, COALESCE(SUM(data_length + index_length),0) AS bytes,
                                 COALESCE(SUM(table_rows),0) AS rows_est
                          FROM information_schema.tables WHERE table_schema = DATABASE()")->fetch();
    try {
        $hist = $db->query("SELECT a.detail, a.created_at, u.display_name FROM audit_log a
                            LEFT JOIN users u ON u.id = a.user_id WHERE a.action = 'migrate_export'
                            ORDER BY a.id DESC LIMIT 10")->fetchAll();
    } catch (Throwable) { $hist = []; }
    json_out([
        'database' => ['name' => DB_NAME, 'tables' => (int)$dbInfo['tables'], 'bytes' => (int)$dbInfo['bytes'], 'rows' => (int)$dbInfo['rows_est'],
                       'server' => (string)$db->query('SELECT VERSION()')->fetchColumn()],
        'uploads'  => mx_scan_uploads($uploads),
        'has_key'  => is_file($keyFile),
        'vault_keys' => count($vaultKeys),
        'zlib'     => function_exists('deflate_init'),
        'history'  => $hist,
    ]);
}

/* ───────── POST: ยืนยันรหัสผ่าน → token ───────── */
if ($method === 'POST') {
    if (!str_contains(strtolower($_SERVER['CONTENT_TYPE'] ?? ''), 'application/json')) err('คำขอไม่ถูกต้อง', 400);
    $in = json_decode(file_get_contents('php://input') ?: '{}', true) ?: [];
    $pw = (string)($in['password'] ?? '');
    if ($pw === '') err('กรุณายืนยันรหัสผ่าน admin', 422);
    $s = $db->prepare('SELECT password_hash FROM users WHERE id = ? AND active = 1');
    $s->execute([$auth['id']]);
    $hash = $s->fetchColumn();
    if (!$hash || !password_verify($pw, $hash)) {
        audit('migrate_export_denied', null, 'รหัสผ่านไม่ถูกต้อง');
        err('รหัสผ่านไม่ถูกต้อง', 403);
    }
    $token = bin2hex(random_bytes(24));
    $_SESSION['migrate_export'] = ['token' => $token, 'exp' => time() + 300, 'include_key' => !empty($in['include_key'])];
    json_out(['token' => $token]);
}

if ($method !== 'GET') err('Method not allowed', 405);

/* ───────── GET ?token= : stream zip ───────── */
$t   = $_SESSION['migrate_export'] ?? null;
unset($_SESSION['migrate_export']);
if (!$t || !hash_equals($t['token'], (string)$_GET['token']) || $t['exp'] < time()) err('ลิงก์ดาวน์โหลดหมดอายุ — กรุณากดส่งออกอีกครั้ง', 403);
session_write_close();                       // ไม่ล็อก session ระหว่างดาวน์โหลด (ผู้ใช้ยังใช้หน้าอื่นได้)

@set_time_limit(0);
@ini_set('zlib.output_compression', '0');
@ini_set('memory_limit', '512M');

$tmp = tempnam(sys_get_temp_dir(), 'mxd');
try {
    $dump = mx_dump_db($db, $tmp);
} catch (Throwable $e) {
    @unlink($tmp);
    audit('migrate_export_fail', null, mb_substr('dump ฐานข้อมูลไม่สำเร็จ: ' . $e->getMessage(), 0, 500));
    err('ส่งออกฐานข้อมูลไม่สำเร็จ: ' . $e->getMessage(), 500);
}
register_shutdown_function(fn() => @unlink($tmp));

$up      = mx_scan_uploads($uploads);
$withKey = $t['include_key'] && is_file($keyFile);
$ver     = null;
if (is_file($root . '/.git/HEAD')) {
    $h = trim((string)@file_get_contents($root . '/.git/HEAD'));
    $ver = str_starts_with($h, 'ref: ') ? trim((string)@file_get_contents($root . '/.git/' . substr($h, 5))) : $h;
}
$manifest = [
    'app'           => 'vec.cgts',
    'exported_at'   => date('c'),
    'exported_by'   => (function () use ($db, $auth) { $s = $db->prepare('SELECT display_name FROM users WHERE id = ?'); $s->execute([$auth['id']]); return $s->fetchColumn() ?: null; })(),
    'source_host'   => $_SERVER['HTTP_HOST'] ?? null,
    'git_commit'    => $ver ?: null,
    'database'      => ['name' => DB_NAME, 'tables' => $dump['tables'], 'rows' => $dump['rows'], 'sql_bytes' => $dump['raw']],
    'uploads'       => $up,
    'includes_key'  => $withKey,
    'vault_keys'    => count($vaultKeys),
    'php_version'   => PHP_VERSION,
];

$readme = <<<TXT
ไฟล์ส่งออกเพื่อย้ายระบบบริหารงานนิติการ (vec.cgts) ไปเซิร์ฟเวอร์เครื่องใหม่
ส่งออกเมื่อ {$manifest['exported_at']} จาก {$manifest['source_host']}

สิ่งที่อยู่ในไฟล์นี้
  database.sql           ข้อมูลทุกตาราง ({$dump['tables']} ตาราง, {$dump['rows']} แถว)
  uploads/               ไฟล์แนบ ลายเซ็น รูปโปรไฟล์ ({$up['files']} ไฟล์)
  config/ai_secret.key   คีย์ถอดรหัส API key ของผู้ช่วย AI และภาพลายเซ็น (ถ้าเลือกรวมไว้)
  config/file_vault_*.php กุญแจเข้ารหัสไฟล์ชั้นลับขึ้นไป (มีเมื่อระบบเคยเข้ารหัสไฟล์)
  manifest.json          ข้อมูลประกอบการส่งออก

ขั้นตอนบนเครื่องใหม่
  1) ติดตั้ง PHP 8+, MariaDB 10+ และ git แล้วดึงโค้ด
       git clone https://github.com/kinoppol/vec.cgts.git /var/www/vec.cgts
  2) เปิด http://<เครื่องใหม่>/vec.cgts/install.php ตั้งค่าการเชื่อมต่อฐานข้อมูลให้เสร็จ
     (ขั้นนี้สร้าง config/db.php — ข้อมูลตัวอย่างที่ติดตั้งจะถูกแทนที่ในขั้นที่ 3)
  3) วิธีที่ง่ายที่สุด: เข้าสู่ระบบด้วย admin ของเครื่องใหม่ → ข้อมูลและความปลอดภัย › ย้ายเครื่องเซิร์ฟเวอร์
     → "นำเข้าข้อมูลจากเครื่องเดิม" แล้วเลือกไฟล์ zip นี้ (ทำขั้นที่ 3–4 ให้อัตโนมัติ แล้วข้ามไปขั้นที่ 5)
     หรือทำเอง — นำเข้าฐานข้อมูล (แทนที่ตารางทั้งหมดด้วยข้อมูลจากเครื่องเดิม)
       mysql -u <user> -p <ชื่อฐานข้อมูล> < database.sql
  4) คัดลอกโฟลเดอร์ uploads/ ไปทับ <โฟลเดอร์ระบบ>/uploads/
     และคัดลอก config/ai_secret.key ไปไว้ที่ <โฟลเดอร์ระบบ>/config/ai_secret.key
     ถ้ามี config/file_vault_1.php และ file_vault_2.php ต้องคัดลอกไปไว้ที่เดียวกันด้วย มิฉะนั้นจะเปิดไฟล์ชั้นลับไม่ได้ถาวร
  5) ให้บัญชีของเว็บเป็นเจ้าของไฟล์ เช่น  chown -R www-data:www-data /var/www/vec.cgts
  6) เข้าสู่ระบบด้วยบัญชีเดิม แล้วตรวจที่ ตั้งค่าระบบ › ฐานข้อมูล ว่าโครงสร้างเป็นปัจจุบัน

ข้อควรระวัง
  - ไฟล์นี้มีข้อมูลส่วนบุคคล รหัสผ่านที่เข้ารหัสแล้ว และคีย์เข้ารหัส — เก็บรักษาอย่างปลอดภัย
    และลบทิ้งเมื่อย้ายเสร็จ (PDPA)
  - ถ้าไม่ได้นำ config/ai_secret.key ไปด้วย ต้องตั้ง API key ของผู้ช่วย AI ใหม่ และภาพลายเซ็นเดิมจะเปิดไม่ได้
  - ผู้ใช้ทุกคนต้องเข้าสู่ระบบใหม่บนเครื่องใหม่
TXT;

audit('migrate_export', null, mb_substr("ฐานข้อมูล {$dump['tables']} ตาราง/{$dump['rows']} แถว · ไฟล์ {$up['files']} ไฟล์ ("
      . round($up['bytes'] / 1048576, 1) . ' MB) · ' . ($withKey ? 'รวมคีย์เข้ารหัส' : 'ไม่รวมคีย์เข้ารหัส'), 0, 500));

/* 2) ส่ง zip */
while (ob_get_level() > 0) ob_end_clean();
$fname = 'vec-cgts-migrate-' . date('Ymd-His') . '.zip';
header('Content-Type: application/zip');
header('Content-Disposition: attachment; filename="' . $fname . '"');
header('Cache-Control: no-store');
header('X-Content-Type-Options: nosniff');
header('X-Accel-Buffering: no');
// แจ้งหน้าเว็บว่าเตรียมไฟล์เสร็จและเริ่มดาวน์โหลดแล้ว (หน้าเว็บอ่าน cookie นี้เพื่อเปลี่ยนสถานะ)
setcookie('mx_dl', substr((string)$_GET['token'], 0, 8), ['expires' => time() + 120, 'path' => '/', 'samesite' => 'Lax']);

$zip = new ZipStream();
$zip->addString('README-ย้ายระบบ.txt', str_replace("\n", "\r\n", $readme));
$zip->addString('manifest.json', json_encode($manifest, JSON_PRETTY_PRINT | JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES));
if ($dump['deflated']) $zip->addDeflated($tmp, 'database.sql', $dump['crc'], $dump['raw']);
else                   $zip->addPath($tmp, 'database.sql');
if ($withKey) $zip->addPath($keyFile, 'config/ai_secret.key');
foreach ($vaultKeys as $n => $p) $zip->addPath($p, "config/file_vault_{$n}.php");
if (is_dir($uploads)) {
    $it = new RecursiveIteratorIterator(new RecursiveDirectoryIterator($uploads, FilesystemIterator::SKIP_DOTS));
    foreach ($it as $f) {
        if (!$f->isFile()) continue;
        $rel = 'uploads/' . ltrim(str_replace('\\', '/', substr($f->getPathname(), strlen($uploads))), '/');
        $zip->addPath($f->getPathname(), $rel);
    }
}
$zip->finish('vec.cgts migration export ' . date('c'));
exit;
