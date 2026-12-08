<?php
/**
 * api/_migrate.php — ส่วนกลางของการย้ายเครื่องเซิร์ฟเวอร์ (ใช้โดย migrate_export.php / migrate_import.php)
 *   mx_dump_db()   dump ฐานข้อมูลทั้งหมดเป็น SQL (raw deflate สำหรับใส่ใน zip หรือ gzip สำหรับไฟล์สำรอง)
 *   mx_exec_sql()  รันไฟล์ SQL ทีละคำสั่งจาก offset ที่กำหนดภายในเวลาที่กำหนด (ทำต่อได้หลายรอบ)
 *   ZipReader      อ่าน/แตกไฟล์ zip แบบ stream (STORE/DEFLATE, ZIP64) ไม่โหลดทั้งไฟล์เข้าหน่วยความจำ
 */

/* 1) dump ฐานข้อมูล → ไฟล์ชั่วคราวแบบ raw deflate (คำนวณ CRC ของข้อมูลดิบไปพร้อมกัน) */
function mx_dump_db(PDO $db, string $tmp, int $encoding = ZLIB_ENCODING_RAW): array
{
    $fh   = fopen($tmp, 'wb');
    $zctx = function_exists('deflate_init') ? deflate_init($encoding, ['level' => 6]) : null;
    $crc  = hash_init('crc32b');
    $raw  = 0;
    $w = function (string $s) use ($fh, $zctx, $crc, &$raw) {
        hash_update($crc, $s); $raw += strlen($s);
        fwrite($fh, $zctx ? deflate_add($zctx, $s, ZLIB_NO_FLUSH) : $s);
    };

    $dbName = (string)$db->query('SELECT DATABASE()')->fetchColumn();
    $w("-- vec.cgts — ส่งออกเพื่อย้ายระบบ\n-- ฐานข้อมูลต้นทาง: $dbName · " . date('Y-m-d H:i:s') . "\n"
     . "-- นำเข้า: mysql -u <user> -p <database> < database.sql  (จะแทนที่ตารางเดิมทั้งหมด)\n\n"
     . "SET NAMES utf8mb4;\nSET time_zone = '+07:00';\nSET FOREIGN_KEY_CHECKS = 0;\nSET UNIQUE_CHECKS = 0;\n"
     . "SET SQL_MODE = 'NO_AUTO_VALUE_ON_ZERO';\n\n");

    $objs  = $db->query('SHOW FULL TABLES')->fetchAll(PDO::FETCH_NUM);
    $views = [];
    $stats = ['tables' => 0, 'rows' => 0];
    foreach ($objs as [$table, $type]) {
        if ($type !== 'BASE TABLE') { $views[] = $table; continue; }
        $q = '`' . str_replace('`', '``', $table) . '`';
        $create = $db->query("SHOW CREATE TABLE $q")->fetch(PDO::FETCH_NUM)[1];
        $w("-- ----------------------------------------\n-- $table\nDROP TABLE IF EXISTS $q;\n$create;\n");

        $cols = $db->prepare('SELECT COLUMN_NAME, DATA_TYPE FROM information_schema.COLUMNS
                              WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? ORDER BY ORDINAL_POSITION');
        $cols->execute([$table]);
        $kinds = [];
        foreach ($cols->fetchAll(PDO::FETCH_NUM) as [, $dt]) {
            $dt = strtolower($dt);
            $kinds[] = preg_match('/blob|binary/', $dt) ? 'bin'
                     : (preg_match('/^(tinyint|smallint|mediumint|int|bigint|decimal|float|double|bit)$/', $dt) ? 'num' : 'str');
        }

        $db->setAttribute(PDO::MYSQL_ATTR_USE_BUFFERED_QUERY, false);
        $rs = $db->query("SELECT * FROM $q");
        $batch = []; $len = 0; $head = "INSERT INTO $q VALUES\n";
        while ($row = $rs->fetch(PDO::FETCH_NUM)) {
            $vals = [];
            foreach ($row as $i => $v) {
                if ($v === null) { $vals[] = 'NULL'; continue; }
                $k = $kinds[$i] ?? 'str';
                $vals[] = $k === 'num' && is_numeric($v) ? (string)$v
                        : ($k === 'bin' ? ($v === '' ? "''" : '0x' . bin2hex($v)) : $db->quote((string)$v));
            }
            $line = '(' . implode(',', $vals) . ')';
            $batch[] = $line; $len += strlen($line);
            $stats['rows']++;
            if ($len > 1_000_000 || count($batch) >= 500) { $w($head . implode(",\n", $batch) . ";\n"); $batch = []; $len = 0; }
        }
        if ($batch) $w($head . implode(",\n", $batch) . ";\n");
        $rs->closeCursor();
        $db->setAttribute(PDO::MYSQL_ATTR_USE_BUFFERED_QUERY, true);
        $w("\n");
        $stats['tables']++;
    }
    foreach ($views as $v) {
        $q = '`' . str_replace('`', '``', $v) . '`';
        $def = $db->query("SHOW CREATE VIEW $q")->fetch(PDO::FETCH_NUM)[1];
        $def = preg_replace('/\sDEFINER=`[^`]*`@`[^`]*`/', '', $def);
        $w("DROP VIEW IF EXISTS $q;\n$def;\n\n");
    }
    $w("SET FOREIGN_KEY_CHECKS = 1;\nSET UNIQUE_CHECKS = 1;\n");
    if ($zctx) fwrite($fh, deflate_add($zctx, '', ZLIB_FINISH));
    fclose($fh);
    return ['crc' => (int)hexdec(hash_final($crc)), 'raw' => $raw, 'deflated' => (bool)$zctx] + $stats;
}


/**
 * รันคำสั่ง SQL จากไฟล์ตั้งแต่ $offset จนหมดเวลา $budget วินาที — คืน offset ถัดไป (อยู่ที่ขอบคำสั่งเสมอ)
 * แยกคำสั่งด้วย ; ที่อยู่นอกเครื่องหมายคำพูด (รองรับ '…', "…", `…`, \ escape และ '' ซ้อน) · ข้ามบรรทัด -- comment
 * แต่ละรอบเป็น connection ใหม่ จึงตั้งค่า session (charset / time_zone / FK checks) ใหม่ทุกครั้ง
 */
function mx_exec_sql(PDO $db, string $file, int $offset, float $budget = 4.0): array
{
    foreach (["SET NAMES utf8mb4", "SET time_zone = '+07:00'", "SET FOREIGN_KEY_CHECKS = 0",
              "SET UNIQUE_CHECKS = 0", "SET SQL_MODE = 'NO_AUTO_VALUE_ON_ZERO'"] as $q) $db->exec($q);
    $size = filesize($file);
    $fh = fopen($file, 'rb');
    if (!$fh) throw new RuntimeException('เปิดไฟล์ SQL ไม่ได้');
    fseek($fh, $offset);
    $t0 = microtime(true);
    $buf = ''; $quote = null; $n = 0; $done = $offset;
    while (($line = fgets($fh)) !== false) {
        $lineStart = ftell($fh) - strlen($line);
        if ($quote === null && $buf === '' && (trim($line) === '' || str_starts_with(ltrim($line), '-- ') || trim($line) === '--')) {
            $done = $lineStart + strlen($line);
            continue;
        }
        $len = strlen($line); $pos = 0; $segStart = 0;
        while ($pos < $len) {
            if ($quote !== null) {
                $pos += strcspn($line, $quote . '\\', $pos);
                if ($pos >= $len) break;
                if ($line[$pos] === '\\' && $quote !== '`') { $pos += 2; continue; }
                if ($pos + 1 < $len && $line[$pos + 1] === $quote) { $pos += 2; continue; }
                $quote = null; $pos++;
            } else {
                $pos += strcspn($line, "'\"`;", $pos);
                if ($pos >= $len) break;
                $c = $line[$pos];
                if ($c !== ';') { $quote = $c; $pos++; continue; }
                $stmt = trim($buf . substr($line, $segStart, $pos - $segStart));
                $buf = ''; $pos++; $segStart = $pos;
                if ($stmt !== '') {
                    try { $db->exec($stmt); }
                    catch (Throwable $e) {
                        throw new RuntimeException('คำสั่ง SQL ล้มเหลวที่ตำแหน่ง ' . $lineStart . ': ' . $e->getMessage()
                            . ' — ' . mb_substr($stmt, 0, 160) . (strlen($stmt) > 160 ? '…' : ''));
                    }
                    $n++;
                }
                $done = $lineStart + $pos;
                if (microtime(true) - $t0 > $budget) { fclose($fh); return ['offset' => $done, 'size' => $size, 'done' => false, 'statements' => $n]; }
            }
        }
        $buf .= substr($line, $segStart);
        if ($quote === null && trim($buf) === '') $buf = '';
    }
    fclose($fh);
    if (trim($buf) !== '') { $db->exec(trim($buf)); $n++; }
    return ['offset' => $size, 'size' => $size, 'done' => true, 'statements' => $n];
}

/** อ่านไฟล์ zip แบบ stream — รองรับ STORE / DEFLATE และ ZIP64 */
final class ZipReader
{
    private $fh;
    private array $entries = [];
    private const MAX32 = 0xFFFFFFFF;

    public function __construct(string $path)
    {
        $this->fh = @fopen($path, 'rb');
        if (!$this->fh) throw new RuntimeException('เปิดไฟล์ zip ไม่ได้');
        $size = fstat($this->fh)['size'];
        $tail = min($size, 65557);
        fseek($this->fh, $size - $tail);
        $buf = fread($this->fh, $tail);
        $p = strrpos($buf, "PK\x05\x06");
        if ($p === false) throw new RuntimeException('ไม่ใช่ไฟล์ zip หรือไฟล์ไม่สมบูรณ์ (อัปโหลดไม่ครบ?)');
        $e = unpack('vdisk/vcdDisk/vnDisk/vtotal/VcdSize/VcdOff', substr($buf, $p + 4, 16));
        $total = $e['total']; $cdOff = $e['cdOff']; $cdSize = $e['cdSize'];
        if ($p >= 20 && substr($buf, $p - 20, 4) === "PK\x06\x07") {
            $z64off = unpack('P', substr($buf, $p - 20 + 8, 8))[1];
            fseek($this->fh, $z64off);
            $z = fread($this->fh, 56);
            if (substr($z, 0, 4) !== "PK\x06\x06") throw new RuntimeException('โครงสร้าง ZIP64 ไม่ถูกต้อง');
            $total  = unpack('P', substr($z, 32, 8))[1];
            $cdSize = unpack('P', substr($z, 40, 8))[1];
            $cdOff  = unpack('P', substr($z, 48, 8))[1];
        }
        fseek($this->fh, $cdOff);
        $cd = fread($this->fh, $cdSize);
        $pos = 0;
        for ($i = 0; $i < $total; $i++) {
            if (substr($cd, $pos, 4) !== "PK\x01\x02") throw new RuntimeException('สารบัญไฟล์ zip เสียหาย');
            $h = unpack('vflag/vmethod/Vdt/Vcrc/Vcomp/Vraw/vnlen/vxlen/vclen/vdisk/vattr/Vext/Voff', substr($cd, $pos + 8, 38));
            $name  = substr($cd, $pos + 46, $h['nlen']);
            $extra = substr($cd, $pos + 46 + $h['nlen'], $h['xlen']);
            $pos  += 46 + $h['nlen'] + $h['xlen'] + $h['clen'];
            $raw = $h['raw']; $comp = $h['comp']; $off = $h['off'];
            for ($x = 0; $x + 4 <= strlen($extra);) {
                $id = unpack('vid/vlen', substr($extra, $x, 4));
                if ($id['id'] === 0x0001) {
                    $d = substr($extra, $x + 4, $id['len']); $k = 0;
                    if ($raw  === self::MAX32) { $raw  = unpack('P', substr($d, $k, 8))[1]; $k += 8; }
                    if ($comp === self::MAX32) { $comp = unpack('P', substr($d, $k, 8))[1]; $k += 8; }
                    if ($off  === self::MAX32) { $off  = unpack('P', substr($d, $k, 8))[1]; }
                }
                $x += 4 + $id['len'];
            }
            if (str_ends_with($name, '/')) continue;
            $this->entries[$name] = ['flag' => $h['flag'], 'method' => $h['method'], 'crc' => $h['crc'],
                                     'comp' => $comp, 'raw' => $raw, 'off' => $off];
        }
    }

    public function __destruct() { if ($this->fh) fclose($this->fh); }

    public function entries(): array { return $this->entries; }
    public function has(string $name): bool { return isset($this->entries[$name]); }

    /** แตกไฟล์ไปยัง $dest (เขียนไฟล์ .part แล้วค่อยเปลี่ยนชื่อ) หรือคืนเนื้อหาถ้า $dest = null (ไฟล์เล็ก) */
    public function extract(string $name, ?string $dest = null): ?string
    {
        $e = $this->entries[$name] ?? null;
        if (!$e) throw new RuntimeException("ไม่พบ $name ในไฟล์ zip");
        if ($e['flag'] & 1) throw new RuntimeException("$name ถูกเข้ารหัส — ไม่รองรับ");
        if (!in_array($e['method'], [0, 8], true)) throw new RuntimeException("$name ใช้วิธีบีบอัดที่ไม่รองรับ ({$e['method']})");
        fseek($this->fh, $e['off']);
        $lh = fread($this->fh, 30);
        if (substr($lh, 0, 4) !== "PK\x03\x04") throw new RuntimeException("ส่วนหัวของ $name เสียหาย");
        $l = unpack('vnlen/vxlen', substr($lh, 26, 4));
        fseek($this->fh, $e['off'] + 30 + $l['nlen'] + $l['xlen']);

        $out = $dest === null ? null : fopen($dest . '.part', 'wb');
        if ($dest !== null && !$out) throw new RuntimeException("เขียนไฟล์ $dest ไม่ได้ — ตรวจสิทธิ์โฟลเดอร์");
        $mem = '';
        $inf = $e['method'] === 8 ? inflate_init(ZLIB_ENCODING_RAW) : null;
        $crc = hash_init('crc32b');
        $left = $e['comp'];
        while ($left > 0) {
            $chunk = fread($this->fh, (int)min($left, 1 << 20));
            if ($chunk === false || $chunk === '') throw new RuntimeException("ข้อมูลของ $name ไม่ครบ");
            $left -= strlen($chunk);
            $data = $inf ? inflate_add($inf, $chunk, $left > 0 ? ZLIB_SYNC_FLUSH : ZLIB_FINISH) : $chunk;
            if ($data === false) throw new RuntimeException("คลายการบีบอัด $name ไม่สำเร็จ");
            hash_update($crc, $data);
            if ($out) fwrite($out, $data); else $mem .= $data;
        }
        if ($out) fclose($out);
        if ((int)hexdec(hash_final($crc)) !== $e['crc']) {
            if ($dest !== null) @unlink($dest . '.part');
            throw new RuntimeException("$name เสียหาย (CRC ไม่ตรง)");
        }
        if ($dest === null) return $mem;
        if (is_file($dest)) @unlink($dest);
        if (!rename($dest . '.part', $dest)) throw new RuntimeException("เขียนไฟล์ $dest ไม่ได้");
        return null;
    }
}
