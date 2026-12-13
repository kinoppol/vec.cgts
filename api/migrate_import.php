<?php
/**
 * api/migrate_import.php — นำเข้าไฟล์ย้ายระบบ (.zip จาก migrate_export.php) บนเครื่องใหม่ (admin เท่านั้น)
 *
 * ช่วงก่อนเริ่ม (ต้องเป็น admin ที่ล็อกอินอยู่):
 *   GET                                  → ขนาดก้อนอัปโหลด, พื้นที่ดิสก์, งานนำเข้าที่ค้างอยู่
 *   POST ?action=upload_init {name,size} → เริ่มอัปโหลด (คืน id)
 *   POST ?action=chunk&offset=N  (body = ข้อมูลดิบ application/octet-stream) → ต่อท้ายไฟล์
 *   POST ?action=inspect                 → ตรวจไฟล์ zip + manifest
 *   POST ?action=cancel                  → ลบไฟล์ที่อัปโหลด
 *   POST ?action=begin {password, confirm} → ยืนยันรหัสผ่าน → สร้างงาน + token
 *
 * ช่วงนำเข้า (ยืนยันตัวตนด้วย token ของงาน — เพราะตาราง users / user_sessions จะถูกแทนที่ระหว่างทาง):
 *   POST ?action=backup  {token}  → สำรองฐานข้อมูลปัจจุบันเป็น data/migrate/before-import-*.sql.gz
 *   POST ?action=extract {token}  → แตก database.sql ออกจาก zip
 *   POST ?action=db      {token}  → รัน SQL ต่อจากตำแหน่งเดิม ~4 วินาทีต่อรอบ
 *   POST ?action=files   {token}  → คัดลอก uploads/** และ config/ai_secret.key ~4 วินาทีต่อรอบ
 *   POST ?action=finish  {token}  → ปรับโครงสร้างฐานข้อมูล, ล้างไฟล์ชั่วคราว, ออกจากระบบ
 *   POST ?action=abort   {token}  → ยกเลิกงาน (ลบไฟล์ชั่วคราว)
 * POST แบบ JSON ต้องเป็น application/json / chunk ต้องเป็น application/octet-stream (กัน CSRF)
 */
require_once __DIR__ . '/_common.php';
require_once __DIR__ . '/_migrate.php';

$root    = dirname(__DIR__);
$work    = $root . '/data/migrate';
$jobFile = $work . '/job.json';
$action  = $_GET['action'] ?? '';
$method  = $_SERVER['REQUEST_METHOD'];
$ctype   = strtolower($_SERVER['CONTENT_TYPE'] ?? '');

function mx_workdir(string $work): void
{
    if (!is_dir($work) && !@mkdir($work, 0775, true)) err('สร้างโฟลเดอร์ data/migrate ไม่ได้ — ตรวจสิทธิ์เขียนโฟลเดอร์ data/', 500);
    if (!is_file($work . '/.htaccess')) @file_put_contents($work . '/.htaccess', "Require all denied\nDeny from all\n");
    if (!is_file($work . '/index.html')) @file_put_contents($work . '/index.html', '');
}
function mx_bytes(string $v): int
{
    $v = trim($v); $n = (int)$v;
    return match (strtolower(substr($v, -1))) { 'g' => $n << 30, 'm' => $n << 20, 'k' => $n << 10, default => $n };
}
function mx_job(string $jobFile): ?array
{
    $j = is_file($jobFile) ? json_decode((string)file_get_contents($jobFile), true) : null;
    return is_array($j) ? $j : null;
}
function mx_save(string $jobFile, array $job): void { file_put_contents($jobFile, json_encode($job, JSON_UNESCAPED_UNICODE), LOCK_EX); }
function mx_in(): array { return json_decode(file_get_contents('php://input') ?: '{}', true) ?: []; }

/* ═════════ ช่วงนำเข้า — ยืนยันด้วย token ของงาน ═════════ */
if (in_array($action, ['backup', 'extract', 'db', 'files', 'finish', 'abort'], true)) {
    if ($method !== 'POST' || !str_contains($ctype, 'application/json')) err('คำขอไม่ถูกต้อง', 400);
    $in  = mx_in();
    $job = mx_job($jobFile);
    if (!$job || !hash_equals($job['token_hash'], hash('sha256', (string)($in['token'] ?? ''))))
        err('ไม่พบงานนำเข้า หรือ token ไม่ถูกต้อง', 403);
    if ($job['expires'] < time()) err('งานนำเข้าหมดอายุ — กรุณาเริ่มใหม่', 403);
    session_write_close();
    @set_time_limit(600);
    ignore_user_abort(true);
    $db = getDB();

    try {
        if ($action === 'backup') {
            if (empty($job['backup'])) {
                $name = 'before-import-' . date('Ymd-His') . '.sql.gz';
                $r = mx_dump_db($db, $work . '/' . $name, ZLIB_ENCODING_GZIP);
                $job['backup'] = 'data/migrate/' . $name;
                $job['backup_info'] = ['tables' => $r['tables'], 'rows' => $r['rows']];
                mx_save($jobFile, $job);
            }
            json_out(['ok' => true, 'backup' => $job['backup']]);
        }

        if ($action === 'extract') {
            $z = new ZipReader($job['zip']);
            $z->extract('database.sql', $job['sql']);
            $job['sql_size'] = filesize($job['sql']); $job['offset'] = 0;
            mx_save($jobFile, $job);
            json_out(['ok' => true, 'sql_size' => $job['sql_size']]);
        }

        if ($action === 'db') {
            $r = mx_exec_sql($db, $job['sql'], (int)$job['offset'], 4.0);
            $job['offset'] = $r['offset'];
            $job['statements'] = ($job['statements'] ?? 0) + $r['statements'];
            mx_save($jobFile, $job);
            json_out(['ok' => true, 'offset' => $r['offset'], 'size' => $r['size'], 'done' => $r['done']]);
        }

        if ($action === 'files') {
            $z = new ZipReader($job['zip']);
            $names = array_values(array_filter(array_keys($z->entries()), fn($n) => str_starts_with($n, 'uploads/') || $n === 'config/ai_secret.key' || preg_match('#^config/file_vault_[12]\.php$#', $n)));
            $i = (int)($job['file_index'] ?? 0); $t0 = microtime(true); $skipped = $job['skipped'] ?? [];
            for (; $i < count($names); $i++) {
                $n = $names[$i];
                $parts = explode('/', $n);
                if (str_contains($n, '\\') || str_contains($n, ':') || str_contains($n, "\0") || in_array('..', $parts, true)
                    || in_array('', $parts, true) || basename($n) === '.htaccess') { $skipped[] = $n; continue; }
                $dest = $root . '/' . $n;
                if (preg_match('#^config/file_vault_([12])\.php$#', $n, $vm)) {   // รับเฉพาะค่ากุญแจ แล้วเขียนไฟล์ใหม่เอง (ไม่วางไฟล์ .php จาก zip)
                    $vk = vault_key_parse((string)$z->extract($n));
                    if ($vk === null) throw new RuntimeException("ไฟล์กุญแจ {$n} ไม่ถูกต้อง");
                    $dest = vault_key_path((int)$vm[1]);
                    if (!is_file($dest) || vault_key_parse((string)file_get_contents($dest)) !== $vk) {
                        if (is_file($dest) && !@rename($dest, substr($dest, 0, -4) . '.bak-' . date('Ymd-His') . '.php')) throw new RuntimeException('สำรองกุญแจเดิมไม่ได้');
                        if (!vault_key_write($dest, $vk)) throw new RuntimeException("เขียนกุญแจ {$n} ไม่ได้");
                    }
                } elseif ($n === 'config/ai_secret.key' && is_file($dest)) {
                    $new = $z->extract($n);
                    if ($new !== file_get_contents($dest)) {
                        @rename($dest, $dest . '.bak-' . date('Ymd-His'));
                        file_put_contents($dest, $new); @chmod($dest, 0600);
                    }
                } else {
                    if (!is_dir(dirname($dest)) && !@mkdir(dirname($dest), 0775, true)) throw new RuntimeException('สร้างโฟลเดอร์ ' . dirname($n) . ' ไม่ได้');
                    $z->extract($n, $dest);
                }
                if (microtime(true) - $t0 > 4.0) { $i++; break; }
            }
            $job['file_index'] = $i; $job['skipped'] = array_slice($skipped, 0, 50);
            mx_save($jobFile, $job);
            json_out(['ok' => true, 'index' => $i, 'total' => count($names), 'done' => $i >= count($names)]);
        }

        if ($action === 'abort') {      // ยกเลิกงานที่ล้มเหลว (ข้อมูลที่นำเข้าไปแล้วไม่ถูกย้อนคืน — ใช้ไฟล์สำรองถ้าต้องการกลับ)
            @unlink($job['zip']); @unlink($job['sql']); @unlink($jobFile);
            json_out(['ok' => true, 'backup' => $job['backup'] ?? null]);
        }

        if ($action === 'finish') {
            require_once __DIR__ . '/../db/auto_migrate.php';
            $log = cgts_schema_db_version($db) !== CGTS_SCHEMA_VER ? cgts_schema_apply($db) : [];
            if (function_exists('opcache_reset')) @opcache_reset();
            $m = $job['manifest'];
            try {
                $db->prepare('INSERT INTO audit_log (user_id, action, target_id, detail, ip) VALUES (NULL, ?, NULL, ?, ?)')
                   ->execute(['migrate_import', mb_substr('นำเข้าจาก ' . ($m['source_host'] ?? '?') . ' (ส่งออก ' . ($m['exported_at'] ?? '?')
                      . ') โดย ' . $job['user_name'] . ' · ' . ($job['statements'] ?? 0) . ' คำสั่ง SQL · ' . ($job['file_index'] ?? 0)
                      . ' ไฟล์ · สำรองข้อมูลเดิมที่ ' . $job['backup'], 0, 1000), $_SERVER['REMOTE_ADDR'] ?? null]);
            } catch (Throwable) {}
            @unlink($job['zip']); @unlink($job['sql']); @unlink($jobFile);
            session_start(); $_SESSION = []; session_destroy();     // บัญชีผู้ใช้เปลี่ยนเป็นของเครื่องเดิมแล้ว → เข้าสู่ระบบใหม่
            json_out(['ok' => true, 'schema_log' => $log, 'backup' => $job['backup'], 'skipped' => $job['skipped'] ?? []]);
        }
    } catch (Throwable $e) {
        json_out(['error' => $e->getMessage(), 'backup' => $job['backup'] ?? null], 500);
    }
}

/* ═════════ ช่วงก่อนเริ่ม — admin ที่ล็อกอินอยู่ ═════════ */
$auth = require_auth();
if ($auth['role'] !== 'admin' || !empty($_SESSION['impersonator_id'])) err('เฉพาะผู้ดูแลระบบ (admin) เท่านั้น', 403);

$postMax = mx_bytes((string)ini_get('post_max_size')) ?: (8 << 20);
$chunk   = max(256 << 10, min(4 << 20, (int)($postMax * 0.8)));
$upId    = $_SESSION['mx_upload'] ?? null;
$upPath  = $upId ? $work . '/upload-' . $upId . '.zip' : null;

if ($method === 'GET') {
    $job = mx_job($jobFile);
    json_out([
        'chunk_size' => $chunk,
        'disk_free'  => @disk_free_space(is_dir($work) ? $work : $root . '/data') ?: null,
        'job_active' => $job && $job['expires'] >= time(),
        'upload'     => $upPath && is_file($upPath) ? ['received' => filesize($upPath), 'size' => $_SESSION['mx_upload_size'] ?? 0, 'name' => $_SESSION['mx_upload_name'] ?? ''] : null,
    ]);
}
if ($method !== 'POST') err('Method not allowed', 405);

if ($action === 'chunk') {
    if (!str_contains($ctype, 'application/octet-stream')) err('คำขอไม่ถูกต้อง', 400);
    if (!$upPath || !is_file($upPath)) err('ยังไม่ได้เริ่มอัปโหลด', 409);
    $have = filesize($upPath); $off = (int)($_GET['offset'] ?? -1);
    if ($off !== $have) json_out(['error' => 'ตำแหน่งไม่ตรง', 'received' => $have], 409);
    $in = fopen('php://input', 'rb'); $out = fopen($upPath, 'ab');
    $n = stream_copy_to_stream($in, $out); fclose($in); fclose($out);
    clearstatcache(true, $upPath);
    if (filesize($upPath) > ($_SESSION['mx_upload_size'] ?? 0)) { @unlink($upPath); err('ไฟล์ใหญ่กว่าที่แจ้งไว้', 400); }
    json_out(['received' => filesize($upPath), 'wrote' => $n]);
}

if (!str_contains($ctype, 'application/json')) err('คำขอไม่ถูกต้อง', 400);
$in = mx_in();

if ($action === 'upload_init') {
    mx_workdir($work);
    $size = (int)($in['size'] ?? 0);
    if ($size < 22) err('ไฟล์ว่างหรือไม่ใช่ไฟล์ zip', 400);
    if (!preg_match('/\.zip$/i', (string)($in['name'] ?? ''))) err('กรุณาเลือกไฟล์ .zip ที่ได้จากการส่งออก', 400);
    $free = @disk_free_space($work);
    if ($free !== false && $free < $size * 2.2) err('พื้นที่ดิสก์ไม่พอ — ต้องการประมาณ ' . round($size * 2.2 / 1048576) . ' MB (เหลือ ' . round($free / 1048576) . ' MB)', 507);
    foreach (glob($work . '/upload-*.zip') ?: [] as $old) if ($old !== $upPath && filemtime($old) < time() - 86400) @unlink($old);
    if ($upPath) @unlink($upPath);
    $id = bin2hex(random_bytes(12));
    touch($work . '/upload-' . $id . '.zip');
    $_SESSION['mx_upload'] = $id; $_SESSION['mx_upload_size'] = $size; $_SESSION['mx_upload_name'] = mb_substr((string)$in['name'], 0, 200);
    json_out(['id' => $id, 'chunk_size' => $chunk]);
}

if ($action === 'cancel') {
    if ($upPath) @unlink($upPath);
    unset($_SESSION['mx_upload'], $_SESSION['mx_upload_size'], $_SESSION['mx_upload_name']);
    json_out(['ok' => true]);
}

/** ตรวจไฟล์ zip ที่อัปโหลด → manifest + สรุป */
$inspect = function () use ($upPath): array {
    if (!$upPath || !is_file($upPath)) err('ยังไม่ได้อัปโหลดไฟล์', 409);
    if (filesize($upPath) !== (int)($_SESSION['mx_upload_size'] ?? -1)) err('อัปโหลดยังไม่ครบ', 409);
    try { $z = new ZipReader($upPath); } catch (Throwable $e) { err($e->getMessage(), 422); }
    if (!$z->has('manifest.json') || !$z->has('database.sql')) err('ไฟล์นี้ไม่ใช่ไฟล์ย้ายระบบ (ไม่พบ manifest.json / database.sql)', 422);
    $m = json_decode((string)$z->extract('manifest.json'), true);
    if (($m['app'] ?? '') !== 'vec.cgts') err('ไฟล์นี้ไม่ได้ส่งออกจากระบบ vec.cgts', 422);
    $files = 0; $bytes = 0;
    foreach ($z->entries() as $n => $e) if (str_starts_with($n, 'uploads/')) { $files++; $bytes += $e['raw']; }
    return ['manifest' => $m, 'sql_bytes' => $z->entries()['database.sql']['raw'], 'files' => $files, 'file_bytes' => $bytes,
            'has_key' => $z->has('config/ai_secret.key')];
};

if ($action === 'inspect') json_out($inspect());

if ($action === 'begin') {
    $info = $inspect();
    if (trim((string)($in['confirm'] ?? '')) !== 'ยืนยัน') err('กรุณาพิมพ์คำว่า “ยืนยัน” เพื่อยืนยันการแทนที่ข้อมูล', 422);
    $db = getDB();
    $s = $db->prepare('SELECT password_hash, display_name FROM users WHERE id = ? AND active = 1');
    $s->execute([$auth['id']]);
    $u = $s->fetch();
    if (!$u || !password_verify((string)($in['password'] ?? ''), $u['password_hash'])) {
        audit('migrate_import_denied', null, 'รหัสผ่านไม่ถูกต้อง');
        err('รหัสผ่านไม่ถูกต้อง', 403);
    }
    $old = mx_job($jobFile);
    if ($old && $old['expires'] >= time()) err('มีงานนำเข้าอื่นกำลังทำงานอยู่ — รอให้เสร็จหรือรอ 2 ชั่วโมงให้หมดอายุ', 409);
    audit('migrate_import_start', null, mb_substr('เริ่มนำเข้าจาก ' . ($info['manifest']['source_host'] ?? '?') . ' — ' . ($_SESSION['mx_upload_name'] ?? ''), 0, 500));

    $id = $_SESSION['mx_upload'];
    $token = bin2hex(random_bytes(32));
    mx_save($jobFile, [
        'token_hash' => hash('sha256', $token), 'expires' => time() + 7200, 'zip' => $upPath,
        'sql' => $work . '/import-' . $id . '.sql', 'offset' => 0, 'file_index' => 0,
        'user_name' => $u['display_name'], 'manifest' => $info['manifest'],
    ]);
    unset($_SESSION['mx_upload'], $_SESSION['mx_upload_size'], $_SESSION['mx_upload_name']);
    json_out(['token' => $token] + $info);
}

err('Unknown action', 400);
