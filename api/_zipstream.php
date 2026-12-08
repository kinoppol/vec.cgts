<?php
/**
 * _zipstream.php — เขียนไฟล์ ZIP ส่งออกทาง output ทีละส่วน (ไม่สร้างทั้งไฟล์ในหน่วยความจำ / ดิสก์)
 *  - รองรับ ZIP64 (ไฟล์/ทั้งชุดเกิน 4 GB, เกิน 65535 รายการ) และชื่อไฟล์ UTF-8 (ภาษาไทย)
 *  - addPath(): STORE (ไฟล์อัปโหลดส่วนใหญ่เป็น PDF/รูปที่บีบอัดแล้ว) — คำนวณ CRC ก่อนส่ง
 *  - addDeflated(): ไฟล์ที่บีบอัด (raw deflate) ไว้แล้วในไฟล์ชั่วคราว พร้อม crc/ขนาดเดิม
 */
final class ZipStream
{
    private int $offset = 0;
    private array $cd = [];
    private const MAX32 = 0xFFFFFFFF;

    private function out(string $b): void
    {
        echo $b;
        $this->offset += strlen($b);
    }

    private static function dosTime(int $ts): int
    {
        $d = getdate($ts);
        if ($d['year'] < 1980) return (1 << 21) | (1 << 16);
        return (($d['year'] - 1980) << 25) | ($d['mon'] << 21) | ($d['mday'] << 16)
             | ($d['hours'] << 11) | ($d['minutes'] << 5) | ($d['seconds'] >> 1);
    }

    private static function p64(int $n): string { return pack('P', $n); }

    private function header(string $name, int $method, int $crc, int $comp, int $raw, int $mtime): array
    {
        $zip64 = $comp >= self::MAX32 || $raw >= self::MAX32;
        $extra = $zip64 ? pack('vv', 0x0001, 16) . self::p64($raw) . self::p64($comp) : '';
        $entry = ['name' => $name, 'method' => $method, 'crc' => $crc, 'comp' => $comp, 'raw' => $raw,
                  'dt' => self::dosTime($mtime), 'off' => $this->offset];
        $this->out(pack('VvvvVVVVvv', 0x04034b50, $zip64 ? 45 : 20, 0x0800, $method, $entry['dt'], $crc,
                        $zip64 ? self::MAX32 : $comp, $zip64 ? self::MAX32 : $raw, strlen($name), strlen($extra))
                   . $name . $extra);
        return $entry;
    }

    private function pipe(string $path): void
    {
        $fh = fopen($path, 'rb');
        if (!$fh) throw new RuntimeException('อ่านไฟล์ไม่ได้: ' . $path);
        while (!feof($fh)) {
            $buf = fread($fh, 1 << 20);
            if ($buf === false || $buf === '') break;
            $this->out($buf);
            if (connection_aborted()) { fclose($fh); exit; }
            flush();
        }
        fclose($fh);
    }

    public function addString(string $name, string $data, ?int $mtime = null): void
    {
        $crc = crc32($data);
        $this->cd[] = $this->header($name, 0, $crc, strlen($data), strlen($data), $mtime ?? time());
        $this->out($data);
    }

    public function addPath(string $path, string $name): bool
    {
        $size = @filesize($path);
        $crcHex = @hash_file('crc32b', $path);
        if ($size === false || $crcHex === false) return false;
        $this->cd[] = $this->header($name, 0, (int)hexdec($crcHex), $size, $size, (int)@filemtime($path) ?: time());
        $this->pipe($path);
        return true;
    }

    public function addDeflated(string $tmpPath, string $name, int $crc, int $rawSize): void
    {
        $this->cd[] = $this->header($name, 8, $crc, (int)filesize($tmpPath), $rawSize, time());
        $this->pipe($tmpPath);
    }

    public function finish(string $comment = ''): void
    {
        $cdStart = $this->offset;
        foreach ($this->cd as $e) {
            $need = [];
            if ($e['raw']  >= self::MAX32) $need[] = self::p64($e['raw']);
            if ($e['comp'] >= self::MAX32) $need[] = self::p64($e['comp']);
            if ($e['off']  >= self::MAX32) $need[] = self::p64($e['off']);
            $extra = $need ? pack('vv', 0x0001, 8 * count($need)) . implode('', $need) : '';
            $v = $need ? 45 : 20;
            $this->out(pack('VvvvvVVVVvvvvvVV', 0x02014b50, $v, $v, 0x0800, $e['method'], $e['dt'], $e['crc'],
                            min($e['comp'], self::MAX32), min($e['raw'], self::MAX32), strlen($e['name']), strlen($extra),
                            0, 0, 0, 0, min($e['off'], self::MAX32)) . $e['name'] . $extra);
        }
        $cdSize = $this->offset - $cdStart;
        $n = count($this->cd);
        if ($n >= 0xFFFF || $cdStart >= self::MAX32 || $cdSize >= self::MAX32) {
            $z64 = $this->offset;
            $this->out(pack('V', 0x06064b50) . self::p64(44) . pack('vvVV', 45, 45, 0, 0)
                       . self::p64($n) . self::p64($n) . self::p64($cdSize) . self::p64($cdStart));
            $this->out(pack('VV', 0x07064b50, 0) . self::p64($z64) . pack('V', 1));
        }
        $this->out(pack('VvvvvVVv', 0x06054b50, 0, 0, min($n, 0xFFFF), min($n, 0xFFFF),
                        min($cdSize, self::MAX32), min($cdStart, self::MAX32), strlen($comment)) . $comment);
        flush();
    }
}
