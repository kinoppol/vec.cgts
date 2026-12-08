<?php
/**
 * api/_self_update.php — อัปเดตโค้ดของระบบจาก GitHub ด้วย git (ใช้โดย api/self_update.php)
 *
 * ขั้นตอน: fetch --prune origin → reset --hard <upstream> → opcache_reset → (request ถัดไป) migrate ฐานข้อมูล
 *  - ใช้ fetch + reset --hard ไม่ใช้ pull → ไม่มี merge conflict; ไฟล์ที่ไม่ได้ track (config/db.php, uploads/ ฯลฯ) ไม่ถูกแตะ
 *  - argv ของ git เขียนตายตัว รันแบบ array ผ่าน proc_open (ไม่ผ่าน shell) → ไม่มี shell injection
 *  - ปิดฟีเจอร์ได้ด้วย define('CGTS_SELF_UPDATE', false) ใน config/db.php
 */

final class CgtsSelfUpdate
{
    private string $root;

    public function __construct(?string $root = null)
    {
        $this->root = rtrim(str_replace('\\', '/', $root ?? dirname(__DIR__)), '/');
    }

    public function root(): string { return $this->root; }

    private static function isWindows(): bool { return DIRECTORY_SEPARATOR === '\\'; }

    /* ───────── รันคำสั่ง (array argv, ไม่ผ่าน shell) ───────── */
    private static function run(array $argv, int $timeout, string $cwd, array $env = []): array
    {
        $tmp = tempnam(sys_get_temp_dir(), 'upd');
        if ($tmp === false) return ['code' => -1, 'out' => 'สร้างไฟล์ชั่วคราวไม่ได้', 'timeout' => false];
        $baseEnv = getenv();
        $proc = @proc_open($argv, [0 => ['pipe', 'r'], 1 => ['file', $tmp, 'w'], 2 => ['redirect', 1]],
                           $pipes, $cwd, array_merge(is_array($baseEnv) ? $baseEnv : [], $env));
        if (!is_resource($proc)) { @unlink($tmp); return ['code' => -1, 'out' => 'เริ่มคำสั่งไม่ได้', 'timeout' => false]; }
        fclose($pipes[0]);
        $deadline = microtime(true) + $timeout; $exit = -1; $timedOut = false;
        while (true) {
            $st = proc_get_status($proc);
            if (!$st['running']) { $exit = (int)$st['exitcode']; break; }
            if (microtime(true) > $deadline) { $timedOut = true; proc_terminate($proc); break; }
            usleep(50000);
        }
        proc_close($proc);
        $out = (string)@file_get_contents($tmp); @unlink($tmp);
        return ['code' => $timedOut ? -1 : $exit, 'out' => rtrim($out), 'timeout' => $timedOut];
    }

    private function git(array $args, int $timeout = 30): array
    {
        $env = ['GIT_TERMINAL_PROMPT' => '0', 'LC_ALL' => 'C', 'LANG' => 'C'];
        if (!self::isWindows() && !getenv('HOME')) $env['HOME'] = sys_get_temp_dir();
        return self::run(
            ['git', '-c', 'safe.directory=' . $this->root, '-c', 'core.quotepath=off', ...$args],
            $timeout, $this->root, $env
        );
    }

    /* ───────── ความพร้อม ───────── */

    /** คืนข้อความเหตุผลถ้าใช้ปุ่มอัปเดตไม่ได้ (null = พร้อม) */
    public function unavailable(): ?string
    {
        if (defined('CGTS_SELF_UPDATE') && !CGTS_SELF_UPDATE)
            return 'ปิดการอัปเดตผ่านหน้าเว็บไว้ (CGTS_SELF_UPDATE = false ใน config/db.php)';
        if (!is_dir($this->root . '/.git'))
            return 'ไม่ได้ติดตั้งระบบด้วย git clone (ไม่พบโฟลเดอร์ .git)';
        $disabled = array_map('trim', explode(',', (string)ini_get('disable_functions')));
        if (!function_exists('proc_open') || in_array('proc_open', $disabled, true))
            return 'proc_open ถูกปิดใน php.ini (disable_functions) — เอาออกแล้วรีสตาร์ตเว็บเซิร์ฟเวอร์';
        $v = $this->git(['--version'], 10);
        if ($v['code'] !== 0 || !str_contains($v['out'], 'git version'))
            return 'ไม่พบคำสั่ง git ใน PATH ของเว็บเซิร์ฟเวอร์ — ติดตั้ง git (apt-get install -y git)';
        return null;
    }

    /** ตรวจสิทธิ์เขียนไฟล์ของบัญชีเว็บ — คืน ['msg','fix','files'] หรือ null */
    public function permissionProblem(): ?array
    {
        $bad = [];
        foreach ([$this->root, $this->root . '/.git', $this->root . '/.git/objects', $this->root . '/.git/refs'] as $p)
            if (!is_writable($p)) $bad[] = $this->rel($p);

        $user = null;
        if (!self::isWindows() && function_exists('posix_geteuid')) {
            $uid = posix_geteuid();
            $pw  = function_exists('posix_getpwuid') ? posix_getpwuid($uid) : null;
            $user = $pw['name'] ?? (string)$uid;
            $skip = ['uploads', 'data', 'node_modules', '.git/lfs'];
            $it = new RecursiveIteratorIterator(
                new RecursiveCallbackFilterIterator(
                    new RecursiveDirectoryIterator($this->root, FilesystemIterator::SKIP_DOTS),
                    function (SplFileInfo $f) use ($skip) {
                        $rel = $this->rel($f->getPathname());
                        foreach ($skip as $s) if ($rel === $s || str_starts_with($rel, $s . '/')) return false;
                        return true;
                    }),
                RecursiveIteratorIterator::SELF_FIRST);
            $n = 0;
            foreach ($it as $f) {
                if (++$n > 50000) break;
                if (@fileowner($f->getPathname()) !== $uid) { $bad[] = $this->rel($f->getPathname()); if (count($bad) >= 12) break; }
            }
        }
        if (!$bad) return null;
        $bad = array_values(array_unique($bad));
        return [
            'msg'   => ($user ? "บัญชีเว็บ ($user)" : 'บัญชีที่เว็บเซิร์ฟเวอร์ใช้') . ' เขียนไฟล์ของระบบได้ไม่ครบ (มักเกิดจากเคยรัน git ด้วย root)',
            'fix'   => $user ? "chown -R $user:$user " . $this->root : 'ให้บัญชีของเว็บเซิร์ฟเวอร์มีสิทธิ์เขียนโฟลเดอร์ ' . $this->root . ' ทั้งหมดรวม .git',
            'files' => array_slice($bad, 0, 12),
        ];
    }

    private function rel(string $p): string
    {
        $p = str_replace('\\', '/', $p);
        return ltrim(str_starts_with($p, $this->root) ? substr($p, strlen($this->root)) : $p, '/') ?: '.';
    }

    /* ───────── สถานะ (ไม่ใช้เครือข่าย) ───────── */

    public function upstream(): string
    {
        $r = $this->git(['rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{u}'], 10);
        return ($r['code'] === 0 && preg_match('~^[\w./-]+$~', $r['out'])) ? $r['out'] : 'origin/main';
    }

    public function status(): array
    {
        $head = $this->git(['log', '-1', '--format=%H%x1f%ct%x1f%an%x1f%s'], 10);
        [$sha, $ts, $author, $subject] = array_pad(explode("\x1f", $head['out']), 4, '');
        $branch = $this->git(['rev-parse', '--abbrev-ref', 'HEAD'], 10)['out'];
        $up     = $this->upstream();
        $dirty  = $this->git(['status', '--porcelain', '--untracked-files=no'], 20);
        $files  = array_values(array_filter(array_map(fn($l) => trim(substr($l, 3)), explode("\n", $dirty['out']))));
        $remote = $this->git(['remote', 'get-url', 'origin'], 10);
        $ab     = $this->aheadBehind($up);
        return [
            'commit'   => ['sha' => $sha, 'short' => substr($sha, 0, 7), 'time' => $ts ? date('c', (int)$ts) : null, 'author' => $author, 'subject' => $subject],
            'version'  => $ts ? 'v0.' . date('ymdHi', (int)$ts) : null,
            'branch'   => $branch,
            'upstream' => $up,
            'remote'   => $remote['code'] === 0 ? self::cleanUrl($remote['out']) : null,
            'modified' => array_slice($files, 0, 50),
            'modified_count' => count($files),
            'ahead'    => $ab['ahead'],
            'behind'   => $ab['behind'],
        ];
    }

    /** ตัดชื่อผู้ใช้/token ออกจาก URL ของ remote ก่อนแสดง */
    private static function cleanUrl(string $u): string
    {
        return preg_replace('~^(https?://)[^/@]+@~i', '$1', $u);
    }

    private function aheadBehind(string $up): array
    {
        $r = $this->git(['rev-list', '--left-right', '--count', 'HEAD...' . $up], 15);
        if ($r['code'] === 0 && preg_match('/^(\d+)\s+(\d+)$/', $r['out'], $m)) return ['ahead' => (int)$m[1], 'behind' => (int)$m[2]];
        return ['ahead' => 0, 'behind' => 0];
    }

    /* ───────── ใช้เครือข่าย ───────── */

    /** git fetch — ลองซ้ำเมื่อ DNS ล้ม; คืน ['ok','out','hint'] */
    public function fetch(): array
    {
        $r = ['code' => -1, 'out' => '', 'timeout' => false];
        for ($i = 0; $i < 3; $i++) {
            $r = $this->git(['fetch', '--prune', 'origin'], 120);
            if ($r['code'] === 0) return ['ok' => true, 'out' => $r['out'], 'hint' => null];
            if (!preg_match('/Could not resolve host|Temporary failure in name resolution/i', $r['out'])) break;
            sleep(2);
        }
        return ['ok' => false, 'out' => $r['out'], 'hint' => self::explain($r)];
    }

    public static function explain(array $r): string
    {
        $o = $r['out'];
        if ($r['timeout'])                                                  return 'git ใช้เวลานานเกินกำหนด — ตรวจการเชื่อมต่ออินเทอร์เน็ตของเซิร์ฟเวอร์ / proxy';
        if (preg_match('/Could not resolve host|name resolution/i', $o))    return 'เซิร์ฟเวอร์แปลงชื่อ github.com ไม่ได้ (DNS) — ตรวจ /etc/resolv.conf หรือไฟร์วอลล์ขาออก';
        if (preg_match('/could not read Username|Authentication failed|Permission denied \(publickey\)|Repository not found/i', $o))
                                                                            return 'ไม่มีสิทธิ์อ่าน repository — ถ้าเป็น repo ส่วนตัว ให้ตั้ง deploy key แบบ read-only ให้บัญชีเว็บ';
        if (preg_match('/dubious ownership/i', $o))                         return 'เจ้าของไฟล์ไม่ตรงกับบัญชีเว็บ — แก้เจ้าของโฟลเดอร์ระบบ (chown -R)';
        if (preg_match('/Permission denied|unable to (create|write|unlink)|cannot lock ref|index\.lock/i', $o))
                                                                            return 'บัญชีเว็บเขียนไฟล์ใน .git หรือโฟลเดอร์ระบบไม่ได้ — แก้สิทธิ์/เจ้าของไฟล์ หรือมี git อื่นทำงานค้างอยู่ (ลบ .git/index.lock)';
        if (preg_match('/Failed to connect|Connection timed out|Connection refused|SSL/i', $o))
                                                                            return 'เชื่อมต่อ GitHub ไม่ได้ — ตรวจไฟร์วอลล์ขาออกพอร์ต 443 / proxy';
        return 'git ทำงานไม่สำเร็จ — ดูรายละเอียดด้านล่าง';
    }

    /** รายการ commit ที่ยังไม่มี (หลัง fetch) */
    public function incoming(string $up, int $limit = 50): array
    {
        $r = $this->git(['log', '--format=%H%x1f%ct%x1f%an%x1f%s', '-n', (string)$limit, 'HEAD..' . $up], 20);
        if ($r['code'] !== 0 || $r['out'] === '') return [];
        return array_map(function ($l) {
            [$sha, $ts, $an, $s] = array_pad(explode("\x1f", $l), 4, '');
            return ['sha' => $sha, 'short' => substr($sha, 0, 7), 'time' => $ts ? date('c', (int)$ts) : null, 'author' => $an, 'subject' => $s];
        }, explode("\n", $r['out']));
    }

    public function revParse(string $ref): ?string
    {
        $r = $this->git(['rev-parse', '--verify', '--quiet', $ref . '^{commit}'], 10);
        return ($r['code'] === 0 && preg_match('/^[0-9a-f]{40}$/', $r['out'])) ? $r['out'] : null;
    }

    public function reset(string $sha): array
    {
        $r = $this->git(['reset', '--hard', $sha], 120);
        return ['ok' => $r['code'] === 0, 'out' => $r['out'], 'hint' => $r['code'] === 0 ? null : self::explain($r)];
    }
}
