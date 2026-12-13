<?php
/* ============================================================
   api/_vault.php — เข้ารหัสไฟล์แนบตามชั้นความลับ (โหลดจาก _common.php, ไม่มี output)

   ชั้น              ระดับ (tier)  วิธีเก็บบนดิสก์
   ปกติ (public)      0            ไม่เข้ารหัส — เปิดได้ผ่าน api/file.php หลังล็อกอินเท่านั้น
   ลับ (secret)       1            AES-256-GCM กุญแจสุ่มแยกรายไฟล์ ห่อด้วยกุญแจระบบชุดที่ 1
   ลับมาก/ลับที่สุด    2            เหมือนระดับ 1 แต่กุญแจห่อมาจากกุญแจระบบ 2 ชุดรวมกัน (ขาดชุดใดชุดหนึ่งถอดไม่ได้)
                                  + ผู้เปิดต้องยืนยันรหัสผ่านซ้ำ (มีผล VAULT_UNLOCK_SECS วินาที)

   - ระดับที่ใช้ = ชั้นที่สูงกว่าระหว่างไฟล์กับสำนวน (vault_level_of_stored) — vault_sync() ปรับไฟล์ให้ตรงระดับ
   - ไฟล์ที่เข้ารหัสดูจาก magic หัวไฟล์ ชื่อไฟล์เดิมไม่เปลี่ยน ไฟล์เก่าที่ยังไม่เข้ารหัสจึงเปิดได้ตามปกติ
   - กุญแจ: config/file_vault_1.php, file_vault_2.php (นอก git; เป็น .php เพื่อไม่ให้เนื้อหาหลุดแม้เว็บเซิร์ฟเวอร์ไม่อ่าน .htaccess)
     ย้ายที่เก็บได้ด้วย define('CGTS_VAULT_DIR_1'|'CGTS_VAULT_DIR_2', '/path') ใน config/db.php
   - กุญแจหาย = เปิดไฟล์ลับไม่ได้ถาวร: ลายนิ้วมือกุญแจอยู่ใน app_settings (vault_key_1/2) ระบบจึงไม่สร้างกุญแจใหม่ทับ

   หัวไฟล์ (108 ไบต์): magic 8 | tier 1 | key id 8 | salt 16 | ขนาดจริง 8 | nonce prefix 7 | iv 12 | tag 16 | กุญแจไฟล์ที่ห่อแล้ว 32
   เนื้อไฟล์: ท่อนละ 1 MB = tag 16 | ciphertext, nonce = prefix 7 | ลำดับ 4 | ท่อนสุดท้าย 1 (ตัด/สลับท่อนแล้วถอดไม่ผ่าน)
   ============================================================ */

const VAULT_MAGIC = 'CGTSVLT1';
const VAULT_HEAD  = 108;
const VAULT_CHUNK = 1048576;
const VAULT_UNLOCK_SECS = 900;
const VAULT_LEVELS = ['public' => 0, 'secret' => 1, 'topsecret' => 2, 'classified' => 3];

function vault_level(?string $cls): int { return VAULT_LEVELS[$cls ?? 'public'] ?? 0; }
function vault_tier(int $level): int { return min(2, max(0, $level)); }
function vault_upload_dir(): string { return dirname(__DIR__) . '/uploads/'; }

/* ───────── กุญแจระบบ ───────── */
function vault_key_path(int $n): string
{
    $c = "CGTS_VAULT_DIR_{$n}";
    $dir = defined($c) ? rtrim((string)constant($c), '/\\') : dirname(__DIR__) . '/config';
    return "{$dir}/file_vault_{$n}.php";
}

/** อ่านกุญแจจากเนื้อไฟล์ (ไม่ include — ไฟล์นี้อาจมาจากไฟล์ย้ายระบบ) */
function vault_key_parse(string $raw): ?string
{
    return preg_match("/return '([0-9a-f]{64})';/", $raw, $m) ? hex2bin($m[1]) : null;
}

function vault_key_write(string $path, string $key): bool
{
    $h = @fopen($path, 'x');
    if (!$h) return false;
    $s = "<?php\n// กุญแจเข้ารหัสไฟล์ชั้นความลับ — ห้ามแก้ไขหรือลบ ถ้าหายจะเปิดไฟล์ลับไม่ได้ถาวร (สำรองเก็บไว้นอกเครื่อง)\nreturn '" . bin2hex($key) . "';\n";
    $ok = fwrite($h, $s) === strlen($s);
    fclose($h);
    @chmod($path, 0600);
    return $ok;
}

function vault_key_id(string $key): string { return substr(hash('sha256', "cgts-vault-id\0" . $key, true), 0, 8); }

function vault_key(int $n, bool $create = false): string
{
    static $cache = [];
    if (isset($cache[$n])) return $cache[$n];
    $path = vault_key_path($n);
    $db = getDB();
    $q = $db->prepare('SELECT `value` FROM app_settings WHERE `key` = ?');
    $q->execute(["vault_key_{$n}"]);
    $known = (string)($q->fetchColumn() ?: '');
    if (!is_file($path)) {
        if ($known !== '') throw new RuntimeException("ไม่พบกุญแจเข้ารหัสไฟล์ชุดที่ {$n} — ให้ผู้ดูแลระบบนำไฟล์ " . basename($path) . ' ที่สำรองไว้กลับมา');
        if (!$create) throw new RuntimeException("ยังไม่มีกุญแจเข้ารหัสไฟล์ชุดที่ {$n}");
        if (!vault_key_write($path, random_bytes(32)) && !is_file($path)) throw new RuntimeException('สร้างกุญแจเข้ารหัสไฟล์ไม่ได้ — เว็บเซิร์ฟเวอร์ไม่มีสิทธิ์เขียนโฟลเดอร์ ' . basename(dirname($path)));
    }
    $key = vault_key_parse((string)file_get_contents($path));
    if ($key === null) throw new RuntimeException("ไฟล์กุญแจเข้ารหัสชุดที่ {$n} เสียหายหรืออ่านไม่ได้");
    $id = bin2hex(vault_key_id($key));
    if ($known === '') $db->prepare('INSERT INTO app_settings (`key`,`value`) VALUES (?,?) ON DUPLICATE KEY UPDATE `value` = VALUES(`value`)')->execute(["vault_key_{$n}", $id]);
    elseif ($known !== $id) throw new RuntimeException("กุญแจเข้ารหัสไฟล์ชุดที่ {$n} ไม่ตรงกับที่ระบบใช้อยู่ — ให้ผู้ดูแลระบบนำกุญแจเดิมกลับมา");
    return $cache[$n] = $key;
}

/** กุญแจห่อของระดับ → [กุญแจ, key id 8 ไบต์] */
function vault_kek(int $tier, string $salt, bool $create = false): array
{
    $ikm = vault_key(1, $create);
    if ($tier >= 2) $ikm .= vault_key(2, $create);
    return [hash_hkdf('sha256', $ikm, 32, "cgts-vault-tier{$tier}", $salt), vault_key_id($ikm)];
}

/* ───────── เข้ารหัส / ถอดรหัส ───────── */
function vault_read(mixed $h, int $n): string
{
    $s = '';
    while (strlen($s) < $n && !feof($h)) {
        $x = fread($h, $n - strlen($s));
        if ($x === false) break;
        $s .= $x;
    }
    return $s;
}

function vault_nonce(string $prefix, int $i, bool $last): string { return $prefix . pack('N', $i) . ($last ? "\1" : "\0"); }

/** ระดับที่ไฟล์ถูกเข้ารหัสอยู่ (0 = ไม่เข้ารหัส) */
function vault_file_tier(string $path): int
{
    $h = @fopen($path, 'rb');
    if (!$h) return 0;
    $s = fread($h, 9);
    fclose($h);
    return is_string($s) && strlen($s) === 9 && str_starts_with($s, VAULT_MAGIC) ? ord($s[8]) : 0;
}

function vault_encrypt(string $src, string $dst, int $tier): void
{
    $size = filesize($src);
    $salt = random_bytes(16); $prefix = random_bytes(7); $iv = random_bytes(12); $dek = random_bytes(32);
    [$kek, $kid] = vault_kek($tier, $salt, true);
    $aad = VAULT_MAGIC . chr($tier) . $kid . $salt . pack('J', $size) . $prefix;
    $tag = '';
    $wrapped = openssl_encrypt($dek, 'aes-256-gcm', $kek, OPENSSL_RAW_DATA, $iv, $tag, $aad, 16);
    $in = fopen($src, 'rb'); $out = fopen($dst, 'wb');
    if (!$in || !$out || $wrapped === false) throw new RuntimeException('เข้ารหัสไฟล์ไม่สำเร็จ');
    try {
        $put = function (string $s) use ($out) { if (fwrite($out, $s) !== strlen($s)) throw new RuntimeException('เขียนไฟล์เข้ารหัสไม่สำเร็จ (พื้นที่ดิสก์เต็ม?)'); };
        $put($aad . $iv . $tag . $wrapped);
        $n = max(1, intdiv($size + VAULT_CHUNK - 1, VAULT_CHUNK));
        for ($i = 0; $i < $n; $i++) {
            $want = min(VAULT_CHUNK, $size - $i * VAULT_CHUNK);
            $p = $want > 0 ? vault_read($in, $want) : '';
            if (strlen($p) !== $want) throw new RuntimeException('อ่านไฟล์ต้นทางไม่ครบ');
            $ct = openssl_encrypt($p, 'aes-256-gcm', $dek, OPENSSL_RAW_DATA, vault_nonce($prefix, $i, $i === $n - 1), $tag, '', 16);
            if ($ct === false) throw new RuntimeException('เข้ารหัสไฟล์ไม่สำเร็จ');
            $put($tag . $ct);
        }
        if (!fflush($out)) throw new RuntimeException('เขียนไฟล์เข้ารหัสไม่สำเร็จ');
    } finally { fclose($in); fclose($out); }
}

/** เปิดไฟล์ → [handle, ขนาดจริง, กุญแจไฟล์|null, nonce prefix] — ตรวจกุญแจให้เสร็จก่อนเริ่มส่งข้อมูล */
function vault_open(string $path): array
{
    $h = fopen($path, 'rb');
    if (!$h) throw new RuntimeException('เปิดไฟล์ไม่ได้');
    if (vault_file_tier($path) === 0) return [$h, filesize($path), null, ''];
    $head = vault_read($h, VAULT_HEAD);
    $tier = ord($head[8]);
    if (strlen($head) !== VAULT_HEAD || $tier > 2) { fclose($h); throw new RuntimeException('หัวไฟล์เข้ารหัสเสียหาย'); }
    [$kek, $kid] = vault_kek($tier, substr($head, 17, 16));
    if (!hash_equals($kid, substr($head, 9, 8))) { fclose($h); throw new RuntimeException('ไฟล์นี้เข้ารหัสด้วยกุญแจชุดอื่น'); }
    $dek = openssl_decrypt(substr($head, 76, 32), 'aes-256-gcm', $kek, OPENSSL_RAW_DATA, substr($head, 48, 12), substr($head, 60, 16), substr($head, 0, 48));
    if ($dek === false) { fclose($h); throw new RuntimeException('ถอดรหัสไฟล์ไม่ได้ — หัวไฟล์ถูกแก้ไขหรือเสียหาย'); }
    return [$h, unpack('J', substr($head, 33, 8))[1], $dek, substr($head, 41, 7)];
}

/** ส่งเนื้อไฟล์ที่ถอดรหัสแล้วเป็นท่อน ๆ ให้ $sink(string) */
function vault_stream(array $opened, callable $sink): void
{
    [$h, $size, $dek, $prefix] = $opened;
    try {
        $n = max(1, intdiv($size + VAULT_CHUNK - 1, VAULT_CHUNK));
        for ($i = 0; $i < $n; $i++) {
            $want = min(VAULT_CHUNK, $size - $i * VAULT_CHUNK);
            if ($dek === null) { $p = $want > 0 ? vault_read($h, $want) : ''; }
            else {
                $tag = vault_read($h, 16);
                $ct  = $want > 0 ? vault_read($h, $want) : '';
                $p = strlen($tag) === 16 ? openssl_decrypt($ct, 'aes-256-gcm', $dek, OPENSSL_RAW_DATA, vault_nonce($prefix, $i, $i === $n - 1), $tag) : false;
            }
            if ($p === false || strlen($p) !== $want) throw new RuntimeException('เนื้อไฟล์เสียหายหรือถูกแก้ไข');
            $sink($p);
        }
    } finally { fclose($h); }
}

/** SHA-256 ของเนื้อไฟล์จริง (ไม่ใช่ของข้อมูลที่เข้ารหัส) */
function vault_sha256(string $path): string
{
    $c = hash_init('sha256');
    vault_stream(vault_open($path), function ($s) use ($c) { hash_update($c, $s); });
    return hash_final($c);
}

function vault_decrypt_to(string $src, string $dst): void
{
    $o = fopen($dst, 'wb');
    if (!$o) throw new RuntimeException('เขียนไฟล์ชั่วคราวไม่ได้');
    try { vault_stream(vault_open($src), function ($s) use ($o) { if (fwrite($o, $s) !== strlen($s)) throw new RuntimeException('เขียนไฟล์ชั่วคราวไม่ครบ'); }); }
    finally { fclose($o); }
}

/** ปรับไฟล์บนดิสก์ให้อยู่ในระดับที่กำหนด — ตรวจว่าถอดกลับได้ตรงทุกไบต์ก่อนแทนที่ไฟล์เดิม */
function vault_protect(string $path, int $tier): bool
{
    $cur = vault_file_tier($path);
    if ($cur === $tier) return false;
    $sum = vault_sha256($path);
    $plain = $path; $tmp = $path . '.vtmp' . bin2hex(random_bytes(4));
    try {
        if ($cur > 0) { $plain = $tmp . 'p'; vault_decrypt_to($path, $plain); }
        if ($tier > 0) vault_encrypt($plain, $tmp, $tier); else { rename($plain, $tmp); }
        if (!hash_equals($sum, vault_sha256($tmp))) throw new RuntimeException('ตรวจสอบไฟล์หลังเข้ารหัสไม่ผ่าน');
        if (!@rename($tmp, $path)) throw new RuntimeException('แทนที่ไฟล์เดิมไม่ได้ (ไฟล์กำลังถูกใช้งาน?)');
    } finally {
        if ($plain !== $path && is_file($plain)) @unlink($plain);
        if (is_file($tmp)) @unlink($tmp);
    }
    return true;
}

/* ───────── ระดับตามฐานข้อมูล ───────── */
/** ชั้นสูงสุดของไฟล์ (0–3) จากทุกสำนวน/ขั้นตอนที่อ้างถึงไฟล์นี้ */
function vault_level_of_stored(PDO $db, string $stored): int
{
    $lv = 0;
    $q = $db->prepare('SELECT f.cls AS a, c.cls AS b FROM case_files f LEFT JOIN cases c ON c.id = f.case_id WHERE f.stored_name = ?');
    $q->execute([$stored]);
    foreach ($q->fetchAll() as $r) $lv = max($lv, vault_level($r['a']), vault_level($r['b']));
    try {
        $q = $db->prepare('SELECT c.cls FROM case_events e JOIN cases c ON c.id = e.case_id WHERE e.attachment_path = ?');
        $q->execute([$stored]);
        foreach ($q->fetchAll(PDO::FETCH_COLUMN) as $c) $lv = max($lv, vault_level($c));
    } catch (PDOException) {}   // ยังไม่มีคอลัมน์ไฟล์แนบขั้นตอน
    return $lv;
}

/**
 * เข้ารหัส/ถอดไฟล์ให้ตรงชั้นความลับ (เรียกหลังบันทึกแถวในฐานข้อมูลแล้ว)
 * คืนข้อความผิดพลาด หรือ null ถ้าสำเร็จ — ไฟล์เดิมยังอยู่ครบเสมอ ผู้ดูแลเห็นไฟล์ที่ค้างในหน้าตั้งค่าความปลอดภัย
 */
function vault_sync(PDO $db, string $stored): ?string
{
    try {
        $path = vault_upload_dir() . basename($stored);
        if ($stored !== '' && is_file($path)) vault_protect($path, vault_tier(vault_level_of_stored($db, $stored)));
        return null;
    } catch (Throwable $e) {
        audit('vault_error', null, mb_substr(basename($stored) . ': ' . $e->getMessage(), 0, 500));
        return $e->getMessage();
    }
}

/** ไฟล์ทั้งหมดของสำนวน (แนบเรื่อง + แนบขั้นตอน) */
function vault_sync_case(PDO $db, string $caseId): void
{
    $q = $db->prepare('SELECT stored_name FROM case_files WHERE case_id = ? AND stored_name IS NOT NULL');
    $q->execute([$caseId]);
    $names = $q->fetchAll(PDO::FETCH_COLUMN);
    try {
        $q = $db->prepare('SELECT attachment_path FROM case_events WHERE case_id = ? AND attachment_path IS NOT NULL');
        $q->execute([$caseId]);
        $names = array_merge($names, $q->fetchAll(PDO::FETCH_COLUMN));
    } catch (PDOException) {}
    foreach (array_unique($names) as $n) vault_sync($db, (string)$n);
}

/* ───────── การยืนยันรหัสผ่านซ้ำ (ลับมาก/ลับที่สุด) ───────── */
function vault_unlocked(): bool
{
    $u = $_SESSION['vault_unlock'] ?? null;
    return is_array($u) && (int)($u['uid'] ?? 0) === (int)($_SESSION['user_id'] ?? -1) && (int)($u['until'] ?? 0) > time();
}
