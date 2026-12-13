/* ============================================================
   admin-roles.jsx — จัดการชื่อบทบาทผู้ใช้งาน
   เข้าถึงได้โดย: admin เท่านั้น
   ============================================================ */

function RoleLabelsPage({ roleLabels, onUpdate }) {
  const [drafts, setDrafts] = useState({});
  const [saving, setSaving] = useState({});
  const [flash,  setFlash]  = useState('');
  const [errMsg, setErrMsg] = useState('');

  useEffect(() => {
    const d = {};
    ROLE_ORDER.forEach(r => { d[r] = roleLabel(r, roleLabels); });
    setDrafts(d);
  }, [roleLabels]);

  function isDirty(role) {
    return (drafts[role] || '') !== roleLabel(role, roleLabels);
  }

  async function save(role) {
    const label = (drafts[role] || '').trim();
    if (!label) { setErrMsg('ชื่อบทบาทต้องไม่ว่างเปล่า'); return; }
    setSaving(s => ({ ...s, [role]: true }));
    setErrMsg('');
    try {
      await api.saveRoleLabel({ role, label });
      onUpdate({ ...roleLabels, [role]: label });
      showFlash('บันทึกชื่อบทบาท "' + label + '" เรียบร้อย');
    } catch(e) { setErrMsg(e.message); }
    setSaving(s => ({ ...s, [role]: false }));
  }

  function showFlash(msg) {
    setFlash(msg);
    setTimeout(() => setFlash(''), 3500);
  }

  const ROLE_DESC = {
    officer:          'เจ้าหน้าที่ปฏิบัติงาน รับเรื่อง และดำเนินการสำนวน',
    dir_legal:        'ผู้อำนวยการกลุ่มนิติการ กำกับดูแลงานสอบสวน',
    dir_legal2:       'ผู้อำนวยการกลุ่ม (สิทธิ์เท่า dir_legal) — กลุ่มที่ดูแลกำหนดจากหัวหน้ากลุ่ม',
    dir_legal3:       'ผู้อำนวยการกลุ่ม (สิทธิ์เท่า dir_legal) — กลุ่มที่ดูแลกำหนดจากหัวหน้ากลุ่ม',
    dir_admin:        'ผู้อำนวยการ' + officeName() + ' ติดตามภาพรวมสำนัก',
    secretary:        'เลขาธิการ สอศ.',
    deputy_secretary: 'รองเลขาธิการ สอศ.',
    admin:            'ผู้ดูแลระบบ มีสิทธิ์เต็มในทุกส่วนของระบบ',
  };

  return (
    <div className="fade-in">
      <PageHead title="จัดการชื่อบทบาท" sub="กำหนดชื่อที่แสดงสำหรับแต่ละบทบาทผู้ใช้งานในระบบ"
        info={<>ชื่อบทบาทที่แก้ไขจะแสดงใน <b>ส่วนหัว, แถบด้านข้าง, ตารางผู้ใช้</b> และ <b>แบบฟอร์มต่าง ๆ</b> ทั่วทั้งระบบ
          ผู้ใช้ที่ล็อกอินอยู่จะเห็นชื่อใหม่ทันทีหลังบันทึก</>}/>

      {errMsg && (
        <div className="notice notice-err" style={{marginBottom:16}}>
          <Icon name="alert"/><div>{errMsg}</div>
        </div>
      )}
      {flash && (
        <div className="notice notice-ok" style={{marginBottom:16}}>
          <Icon name="checkCircle"/><div>{flash}</div>
        </div>
      )}

      <div className="card">
        <div className="table-wrap">
          <table className="tbl">
            <thead>
              <tr>
                <th style={{width:220}}>ค่าในระบบ (role)</th>
                <th>ชื่อที่แสดง</th>
                <th style={{width:90,textAlign:'center'}}></th>
              </tr>
            </thead>
            <tbody>
              {ROLE_ORDER.map(role => {
                const dirty = isDirty(role);
                const busy  = !!saving[role];
                return (
                  <tr key={role}>
                    <td>
                      <code style={{
                        background:'var(--surface-2)',padding:'3px 9px',
                        borderRadius:4,fontSize:12,display:'inline-block',
                        border:'1px solid var(--line)',fontFamily:'monospace',
                      }}>{role}</code>
                      <div className="faint tiny" style={{marginTop:4}}>{ROLE_DESC[role]}</div>
                    </td>
                    <td>
                      <input type="text" className="input"
                        style={{padding:'6px 10px',fontSize:14,width:'100%',maxWidth:360}}
                        value={drafts[role] || ''}
                        onChange={e => setDrafts(d => ({...d, [role]: e.target.value}))}
                        onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); save(role); } }}/>
                    </td>
                    <td style={{textAlign:'center'}}>
                      <button className="btn btn-sm"
                        style={{
                          background: dirty && !busy ? 'var(--maroon)' : 'var(--line)',
                          color:      dirty && !busy ? '#fff' : 'var(--ink-3)',
                          transition: 'all .18s', minWidth:68,
                        }}
                        disabled={!dirty || busy}
                        onClick={() => save(role)}>
                        {busy ? '…' : 'บันทึก'}
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

/* ---------------- SystemSettingsPage — ตั้งค่าระบบ (admin) ---------------- */
/* ---------------- โครงสร้างฐานข้อมูล (migration) ---------------- */
function SchemaMigrationCard() {
  const [st, setSt]       = React.useState(null);
  const [err, setErr]     = React.useState('');
  const [busy, setBusy]   = React.useState(false);
  const [log, setLog]     = React.useState(null);
  const [showAll, setShowAll] = React.useState(false);

  const check = () => {
    setErr('');
    return api.getSchemaStatus().then(setSt).catch(e => setErr(e.message || 'ตรวจสอบไม่สำเร็จ'));
  };
  React.useEffect(() => { check(); }, []);

  const apply = async () => {
    if (!confirm('ปรับโครงสร้างฐานข้อมูลให้ตรงกับเวอร์ชันปัจจุบัน?\n\nระบบจะสร้างตาราง/เพิ่มคอลัมน์ที่ขาดเท่านั้น (ไม่ลบข้อมูล)\nแนะนำให้สำรองข้อมูลก่อน')) return;
    setBusy(true); setErr(''); setLog(null);
    try {
      const r = await api.applySchema();
      setLog(r.log); setSt(r.status);
    } catch (e) { setErr(e.message || 'ปรับโครงสร้างไม่สำเร็จ'); }
    setBusy(false);
  };

  const needs = st && (!st.up_to_date || !st.version_match);
  const problemTables = st ? st.tables.filter(t => !t.exists || t.missing_columns.length) : [];

  return (
    <div className="card card-pad" style={{maxWidth:720,marginTop:16}}>
      <div className="vcenter between" style={{marginBottom:12}}>
        <div className="vcenter" style={{gap:8}}>
          <Icon name="database" style={{width:18,height:18,color:'var(--maroon)'}}/>
          <h3 style={{fontSize:15,margin:0}}>โครงสร้างฐานข้อมูล (Migration)</h3>
        </div>
        {st && (needs
          ? <span className="badge badge-warn">ต้องอัปเดต</span>
          : <span className="badge badge-ok">เป็นปัจจุบัน</span>)}
      </div>

      {err && <div className="notice notice-err" style={{marginBottom:12}}><Icon name="alert"/><div>{err}</div></div>}
      {!st && !err && <SkeletonRows rows={4}/>}

      {st && <>
        <table className="tbl" style={{marginBottom:12}}><tbody>
          <tr><td className="muted" style={{width:200}}>ฐานข้อมูล</td><td className="tnum">{st.database} · {st.server_version}</td></tr>
          <tr><td className="muted">เวอร์ชันโครงสร้างในระบบ</td><td className="tnum">{st.code_version}</td></tr>
          <tr><td className="muted">เวอร์ชันในฐานข้อมูล</td><td className="tnum">{st.db_version || <span className="faint">ยังไม่เคยบันทึก</span>}
            {!st.version_match && <span className="badge badge-warn" style={{marginLeft:8}}>ไม่ตรง</span>}</td></tr>
          <tr><td className="muted">ตารางตาม schema.sql</td><td>{st.tables.length} ตาราง
            {st.missing_tables > 0 && <span className="badge badge-danger" style={{marginLeft:8}}>ขาด {st.missing_tables} ตาราง</span>}
            {st.missing_columns > 0 && <span className="badge badge-danger" style={{marginLeft:8}}>ขาด {st.missing_columns} คอลัมน์</span>}</td></tr>
        </tbody></table>

        {problemTables.length > 0 && (
          <div className="notice notice-warn" style={{marginBottom:12}}>
            <Icon name="alert"/>
            <div>
              <b>รายการที่ต้องเพิ่ม</b>
              <ul style={{margin:'6px 0 0 18px',padding:0}}>
                {problemTables.map(t => (
                  <li key={t.name} className="sm">
                    <code>{t.name}</code>{!t.exists ? ' — ยังไม่มีตาราง' : ': ' + t.missing_columns.join(', ')}
                  </li>
                ))}
              </ul>
            </div>
          </div>
        )}
        {st.up_to_date && !st.version_match && (
          <div className="faint sm" style={{marginBottom:12}}>โครงสร้างตารางครบแล้ว แต่ยังไม่ได้รัน data migration ของเวอร์ชันนี้ ({st.data_migrations.join(', ')})</div>
        )}

        {log && (
          <div style={{background:'#1a1a1a',color:'#e5e5e5',borderRadius:8,padding:'12px 14px',fontFamily:'monospace',fontSize:12.5,lineHeight:1.7,marginBottom:12,maxHeight:260,overflow:'auto'}}>
            {log.length === 0 && <div>ไม่มีอะไรต้องเปลี่ยน</div>}
            {log.map((l, i) => <div key={i} style={{color: l.ok ? '#4ade80' : '#f87171'}}>{l.ok ? '✓' : '✗'} {l.msg}</div>)}
          </div>
        )}

        <div className="vcenter between" style={{flexWrap:'wrap',gap:8}}>
          <button className="btn btn-ghost btn-sm" onClick={()=>setShowAll(v=>!v)}>
            {showAll ? 'ซ่อนรายการตาราง' : 'ดูรายการตารางทั้งหมด'}
          </button>
          <div className="vcenter" style={{gap:8}}>
            <button className="btn btn-outline" disabled={busy} onClick={check}>
              <Icon name="refresh" style={{width:15,height:15}}/> ตรวจสอบอีกครั้ง
            </button>
            <button className="btn btn-primary" disabled={busy} onClick={apply}>
              <Icon name="database" style={{width:15,height:15}}/> {busy ? 'กำลังปรับโครงสร้าง…' : 'อัปเดตโครงสร้างฐานข้อมูล'}
            </button>
          </div>
        </div>

        {showAll && (
          <div className="table-wrap" style={{marginTop:12,maxHeight:320,overflow:'auto',border:'1px solid var(--line)',borderRadius:8}}>
            <table className="tbl">
              <thead><tr><th>ตาราง</th><th style={{width:90}}>คอลัมน์</th><th>สถานะ</th></tr></thead>
              <tbody>
                {st.tables.map(t => (
                  <tr key={t.name}>
                    <td className="tnum">{t.name}</td>
                    <td className="tnum muted">{t.columns}</td>
                    <td className="sm">{!t.exists
                      ? <span className="badge badge-danger">ยังไม่มี</span>
                      : t.missing_columns.length
                        ? <span className="badge badge-warn">ขาด {t.missing_columns.join(', ')}</span>
                        : <span className="badge badge-ok">ครบ</span>}</td>
                  </tr>
                ))}
                {st.extra_tables.map(n => (
                  <tr key={'x'+n}><td className="tnum faint">{n}</td><td></td><td className="tiny faint">ไม่มีใน schema.sql (ไม่แตะต้อง)</td></tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <div className="faint tiny" style={{marginTop:10}}>
          ระบบตรวจและอัปเดตให้อัตโนมัติเมื่อมีเวอร์ชันใหม่ · เพิ่มได้อย่างเดียว ไม่ลบตาราง/คอลัมน์หรือเปลี่ยนชนิดข้อมูลเดิม · แนะนำให้สำรองข้อมูลก่อนอัปเดต
        </div>
      </>}
    </div>
  );
}

/* ---------------- อัปเดตระบบจาก GitHub (admin) ---------------- */
/* เรียก api/self_update.php โดยตรง (ไม่ผ่าน apiFetch) เพื่อเก็บ hint / output ของ git ไว้แสดง */
async function suCall(action, body) {
  const res = await fetch((window.__APP_BASE__ || '') + '/api/self_update.php' + (action ? '?action=' + action : ''), {
    method: action ? 'POST' : 'GET', credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    body: action ? JSON.stringify(body || {}) : undefined,
  });
  const j = await res.json().catch(() => ({ error: 'เซิร์ฟเวอร์ตอบกลับไม่ถูกต้อง (HTTP ' + res.status + ')' }));
  if (!res.ok || j.error) { const e = new Error(j.error || res.statusText); Object.assign(e, { hint: j.hint, output: j.output, permission: j.permission }); throw e; }
  return j;
}

const SU_STEPS = [
  { key: 'preflight', ic: 'shieldCheck', l: 'ตรวจความพร้อมและสิทธิ์ไฟล์' },
  { key: 'fetch',     ic: 'download',    l: 'ดาวน์โหลดเวอร์ชันใหม่จาก GitHub' },
  { key: 'apply',     ic: 'layers',      l: 'ติดตั้งไฟล์เวอร์ชันใหม่' },
  { key: 'finalize',  ic: 'database',    l: 'อัปเดตฐานข้อมูลและล้างแคช' },
  { key: 'reload',    ic: 'refresh',     l: 'โหลดระบบใหม่' },
];

const suDate = iso => iso ? new Date(iso).toLocaleString('th-TH', { dateStyle: 'medium', timeStyle: 'short' }) : '—';

function SuGitOutput({ text }) {
  if (!text) return null;
  return (
    <details style={{marginTop:8}}>
      <summary className="tiny muted" style={{cursor:'pointer'}}>ผลลัพธ์จาก git</summary>
      <pre className="su-pre">{text}</pre>
    </details>
  );
}

/* หน้าต่างแสดงความคืบหน้าระหว่างอัปเดต (แอนิเมชัน) */
function SuProgressOverlay({ step, failed, error, done, result, elapsed, countdown, onClose, onReload }) {
  const cur = SU_STEPS[Math.min(step, SU_STEPS.length - 1)];
  const pct = done ? 100 : Math.round((step / SU_STEPS.length) * 100);
  const state = failed ? 'fail' : done ? 'done' : 'run';
  return (
    <div className="su-overlay" role="dialog" aria-modal="true" aria-live="polite">
      <div className={"su-panel su-" + state}>
        <div className="su-hero">
          <div className="su-orbit">
            <span className="su-ring"/>
            <span className="su-dot su-dot-a"/><span className="su-dot su-dot-b"/><span className="su-dot su-dot-c"/>
            <div className="su-core" key={state + step}>
              <Icon name={failed ? 'x' : done ? 'check' : cur.ic} style={{width:34,height:34}}/>
            </div>
          </div>
          <h3 style={{margin:'18px 0 4px',fontSize:18}}>
            {failed ? 'อัปเดตไม่สำเร็จ' : done ? 'อัปเดตเรียบร้อย' : 'กำลังอัปเดตระบบ…'}
          </h3>
          <div className="muted sm">
            {failed ? 'ระบบหยุดที่ขั้นตอน “' + cur.l + '”'
              : done ? (countdown > 0 ? 'กำลังโหลดระบบเวอร์ชันใหม่ใน ' + countdown + ' วินาที' : 'กำลังโหลดระบบเวอร์ชันใหม่…')
              : cur.l + ' · ' + elapsed + ' วินาที'}
          </div>
        </div>

        <div className="su-bar"><div className={"su-bar-fill" + (state === 'run' ? ' su-striped' : '')} style={{width: Math.max(pct, 4) + '%'}}/></div>
        <div className="vcenter between tiny faint tnum" style={{marginTop:4}}>
          <span>{done ? 'เสร็จสิ้น' : 'ขั้นตอน ' + (Math.min(step, SU_STEPS.length - 1) + 1) + ' / ' + SU_STEPS.length}</span><span>{pct}%</span>
        </div>

        <ol className="su-steps">
          {SU_STEPS.map((s, i) => {
            const st = done || i < step ? 'ok' : i === step ? (failed ? 'err' : 'active') : 'wait';
            return (
              <li key={s.key} className={"su-step su-step-" + st}>
                <span className="su-step-ic">
                  {st === 'ok' ? <Icon name="check" style={{width:14,height:14}}/>
                    : st === 'err' ? <Icon name="x" style={{width:14,height:14}}/>
                    : st === 'active' ? <span className="su-spin"/> : <span className="su-wait"/>}
                </span>
                <span>{s.l}</span>
              </li>
            );
          })}
        </ol>

        {done && result && result.to && (
          <div className="notice notice-ok su-pop" style={{marginTop:12}}>
            <Icon name="checkCircle"/>
            <div className="sm">อัปเดตจาก <code>{result.from.short}</code> → <code>{result.to.short}</code> ({result.commits} commit)
              {result.migrated > 0 && <> · ปรับฐานข้อมูล {result.migrated} รายการ</>}</div>
          </div>
        )}
        {failed && error && (
          <div className="notice notice-err" style={{marginTop:12}}>
            <Icon name="alert"/>
            <div style={{minWidth:0}}>
              <b>{error.message}</b>
              {error.hint && <div className="sm" style={{marginTop:4}}>{error.hint}</div>}
              <SuGitOutput text={error.output}/>
            </div>
          </div>
        )}

        {!done && !failed && <div className="tiny faint" style={{marginTop:14,textAlign:'center'}}>กรุณาอย่าปิดหรือรีเฟรชหน้านี้จนกว่าจะเสร็จ</div>}
        {(failed || done) && (
          <div className="vcenter" style={{justifyContent:'flex-end',gap:8,marginTop:14}}>
            {failed && <button className="btn btn-outline" onClick={onClose}>ปิด</button>}
            {done && <button className="btn btn-primary" onClick={onReload}><Icon name="refresh" style={{width:15,height:15}}/> โหลดระบบใหม่ตอนนี้</button>}
          </div>
        )}
      </div>
    </div>
  );
}

function SystemUpdateCard() {
  const [info, setInfo]       = React.useState(null);
  const [loadErr, setLoadErr] = React.useState('');
  const [checking, setChecking] = React.useState(false);
  const [check, setCheck]     = React.useState(null);     // ผลตรวจอัปเดตล่าสุด
  const [checkErr, setCheckErr] = React.useState(null);
  const [run, setRun]         = React.useState(null);     // {step, failed, error, done, result}
  const [elapsed, setElapsed] = React.useState(0);
  const [countdown, setCountdown] = React.useState(0);

  const load = () => { setLoadErr(''); return suCall().then(setInfo).catch(e => setLoadErr(e.message)); };
  React.useEffect(() => { load(); }, []);

  const running = run && !run.failed && !run.done;
  /* นับเวลา + เตือนก่อนปิดหน้าระหว่างอัปเดต */
  React.useEffect(() => {
    if (!running) return;
    const t0 = Date.now(); setElapsed(0);
    const iv = setInterval(() => setElapsed(Math.floor((Date.now() - t0) / 1000)), 500);
    const warn = e => { e.preventDefault(); e.returnValue = ''; };
    window.addEventListener('beforeunload', warn);
    return () => { clearInterval(iv); window.removeEventListener('beforeunload', warn); };
  }, [running]);
  /* อัปเดตเสร็จ → นับถอยหลังแล้วโหลดหน้าใหม่ (index.php ตรวจ filemtime ของ .jsx และ migrate ให้อัตโนมัติ) */
  React.useEffect(() => {
    if (!run || !run.done) return;
    setCountdown(4);
    const iv = setInterval(() => setCountdown(c => {
      if (c <= 1) { clearInterval(iv); window.location.reload(); return 0; }
      return c - 1;
    }), 1000);
    return () => clearInterval(iv);
  }, [run && run.done]);

  const doCheck = async () => {
    setChecking(true); setCheckErr(null);
    try {
      const r = await suCall('fetch');
      setCheck(r);
      setInfo(i => ({ ...i, status: r.status }));
    } catch (e) { setCheckErr(e); setCheck(null); }
    setChecking(false);
  };

  const doUpdate = async () => {
    const st = (check && check.status) || info.status;
    const n = check ? check.incoming.length : 0;
    let msg = 'อัปเดตระบบเป็นเวอร์ชันล่าสุดจาก GitHub ตอนนี้?' + (n ? '\n\nมี ' + n + ' รายการเปลี่ยนแปลงใหม่' : '');
    if (st.modified_count) msg += '\n\n⚠ ไฟล์ที่ถูกแก้บนเซิร์ฟเวอร์ ' + st.modified_count + ' ไฟล์จะถูกทับด้วยเวอร์ชันจาก GitHub (ย้อนคืนไม่ได้)';
    msg += '\n\nระหว่างอัปเดต ผู้ใช้คนอื่นอาจใช้งานสะดุดชั่วครู่ · แนะนำให้สำรองข้อมูลก่อน';
    if (!confirm(msg)) return;

    const r = { step: 0, failed: false, error: null, done: false, result: null };
    setRun({ ...r });
    const go = s => { r.step = s; setRun({ ...r }); };
    const pause = ms => new Promise(res => setTimeout(res, ms));   // ให้เห็นแต่ละขั้นตอนชัดขึ้น
    try {
      await suCall('preflight'); await pause(400);
      go(1);
      const f = await suCall('fetch');
      if (!f.target) throw Object.assign(new Error('ไม่พบเวอร์ชันบน GitHub'), { hint: 'ตรวจว่า branch ' + f.status.upstream + ' มีอยู่บน remote' });
      await pause(300);
      go(2);
      const a = await suCall('apply', { target: f.target, allow_modified: true });
      await pause(300);
      go(3);
      const z = await suCall('finalize');
      if (!z.ok) throw Object.assign(new Error('ติดตั้งโค้ดแล้ว แต่ปรับโครงสร้างฐานข้อมูลไม่สำเร็จ'),
        { hint: 'ไปที่ ตั้งค่าระบบ › ฐานข้อมูล เพื่อตรวจสอบ', output: z.log.filter(l => !l.ok).map(l => l.msg).join('\n') });
      await pause(300);
      go(4);
      r.result = { ...a, migrated: z.log.length, unchanged: a.unchanged };
      if (a.unchanged) r.result = null;
      await pause(500);
      r.done = true; setRun({ ...r });
    } catch (e) {
      r.failed = true; r.error = e; setRun({ ...r });
      load();
    }
  };

  if (loadErr) return <div className="notice notice-err"><Icon name="alert"/><div>{loadErr}</div></div>;
  if (!info) return <div className="card card-pad"><SkeletonRows rows={4}/></div>;

  const st = info.status;
  const behind = check ? check.incoming.length : null;

  return (
    <>
      {run && <SuProgressOverlay {...run} elapsed={elapsed} countdown={countdown}
        onClose={() => setRun(null)} onReload={() => window.location.reload()}/>}

      <div className="card card-pad">
        <div className="vcenter between" style={{marginBottom:12}}>
          <div className="vcenter" style={{gap:8}}>
            <Icon name="refresh" style={{width:18,height:18,color:'var(--maroon)'}}/>
            <h3 style={{fontSize:15,margin:0}}>อัปเดตระบบจาก GitHub</h3>
          </div>
          {!info.available ? <span className="badge badge-danger">ใช้งานไม่ได้</span>
            : behind === null ? <span className="badge">ยังไม่ได้ตรวจ</span>
            : behind > 0 ? <span className="badge badge-warn su-pop">มีเวอร์ชันใหม่ {behind} รายการ</span>
            : <span className="badge badge-ok su-pop">เป็นเวอร์ชันล่าสุด</span>}
        </div>

        {!info.available && (
          <div className="notice notice-warn">
            <Icon name="alert"/>
            <div><b>ใช้ปุ่มอัปเดตไม่ได้บนเซิร์ฟเวอร์นี้</b><div className="sm" style={{marginTop:4}}>{info.reason}</div>
              <div className="sm" style={{marginTop:6}}>อัปเดตด้วยตนเองบนเซิร์ฟเวอร์: <code>git -C &lt;โฟลเดอร์ระบบ&gt; pull</code></div></div>
          </div>
        )}

        {st && <table className="tbl" style={{marginBottom:12}}><tbody>
          <tr><td className="muted" style={{width:180}}>เวอร์ชันปัจจุบัน</td>
            <td><b className="tnum">{st.version || '—'}</b> <code className="tiny">{st.commit.short}</code>
              <div className="sm">{st.commit.subject}</div>
              <div className="tiny faint">{suDate(st.commit.time)} · {st.commit.author}</div></td></tr>
          <tr><td className="muted">Branch</td><td className="tnum">{st.branch} → {st.upstream}</td></tr>
          {st.remote && <tr><td className="muted">Repository</td><td className="tnum sm" style={{wordBreak:'break-all'}}>{st.remote}</td></tr>}
        </tbody></table>}

        {info.permission && (
          <div className="notice notice-err" style={{marginBottom:12}}>
            <Icon name="alert"/>
            <div style={{minWidth:0}}><b>{info.permission.msg}</b>
              <div className="sm" style={{marginTop:4}}>แก้ด้วยคำสั่ง (รันในนาม root): <code>{info.permission.fix}</code></div>
              <div className="tiny faint" style={{marginTop:4}}>ตัวอย่างไฟล์: {info.permission.files.join(', ')}</div></div>
          </div>
        )}
        {st && st.ahead > 0 && (
          <div className="notice notice-err" style={{marginBottom:12}}>
            <Icon name="alert"/>
            <div>เครื่องนี้มี <b>{st.ahead} commit</b> ที่ยังไม่ได้ push ขึ้น GitHub — ระบบจะไม่อัปเดตเพื่อไม่ให้ commit เหล่านั้นหายไป</div>
          </div>
        )}
        {st && st.modified_count > 0 && (
          <div className="notice notice-warn" style={{marginBottom:12}}>
            <Icon name="alert"/>
            <div style={{minWidth:0}}><b>ไฟล์ที่ถูกแก้บนเซิร์ฟเวอร์ {st.modified_count} ไฟล์จะถูกทับเมื่ออัปเดต</b>
              <div className="tiny" style={{marginTop:4,wordBreak:'break-all'}}>{st.modified.slice(0, 10).join(', ')}{st.modified_count > 10 ? ' …' : ''}</div></div>
          </div>
        )}

        {checking && (
          <div className="su-scan"><span className="su-scan-ic"><Icon name="download" style={{width:18,height:18}}/></span>
            <div><b className="sm">กำลังตรวจหาเวอร์ชันใหม่จาก GitHub…</b><div className="su-dots"><i/><i/><i/></div></div></div>
        )}
        {checkErr && (
          <div className="notice notice-err" style={{marginBottom:12}}>
            <Icon name="alert"/>
            <div style={{minWidth:0}}><b>{checkErr.message}</b>{checkErr.hint && <div className="sm" style={{marginTop:4}}>{checkErr.hint}</div>}
              <SuGitOutput text={checkErr.output}/></div>
          </div>
        )}
        {check && !checking && check.incoming.length > 0 && (
          <div className="su-commits fade-in">
            <div className="sm" style={{fontWeight:600,marginBottom:6}}>รายการเปลี่ยนแปลงใหม่ ({check.incoming.length}{check.incoming.length >= 50 ? '+' : ''})</div>
            <ul>
              {check.incoming.map((c, i) => (
                <li key={c.sha} style={{animationDelay: Math.min(i, 12) * 40 + 'ms'}}>
                  <code className="tiny">{c.short}</code> <span className="sm">{c.subject}</span>
                  <span className="tiny faint"> · {suDate(c.time)}</span>
                </li>
              ))}
            </ul>
          </div>
        )}

        {info.available && (
          <div className="vcenter" style={{justifyContent:'flex-end',gap:8,flexWrap:'wrap',marginTop:12}}>
            <button className="btn btn-outline" disabled={checking || running} onClick={doCheck}>
              <Icon name="refresh" className={checking ? 'su-rotating' : ''} style={{width:15,height:15}}/> {checking ? 'กำลังตรวจ…' : 'ตรวจอัปเดต'}
            </button>
            <button className={"btn btn-primary" + (behind > 0 ? ' su-attn' : '')}
              disabled={checking || running || !!info.permission || (st && st.ahead > 0) || behind === 0 || behind === null}
              title={behind === null ? 'กด “ตรวจอัปเดต” ก่อน' : ''} onClick={doUpdate}>
              <Icon name="download" style={{width:15,height:15}}/> อัปเดตตอนนี้
            </button>
          </div>
        )}
        <div className="faint tiny" style={{marginTop:10}}>
          ใช้ <code>git fetch</code> + <code>reset --hard</code> · ไฟล์ที่ไม่ได้อยู่ใน git (config/db.php, uploads/, คีย์เข้ารหัส) จะไม่ถูกแตะ ·
          หลังอัปเดตระบบจะปรับโครงสร้างฐานข้อมูลให้อัตโนมัติ · แนะนำให้สำรองข้อมูลก่อนอัปเดต
        </div>
      </div>

      {info.history.length > 0 && (
        <div className="card card-pad" style={{marginTop:16}}>
          <h3 style={{fontSize:15,margin:'0 0 10px'}}>ประวัติการอัปเดต</h3>
          <div className="table-wrap"><table className="tbl">
            <thead><tr><th style={{width:160}}>เวลา</th><th style={{width:150}}>ผู้ดำเนินการ</th><th>รายละเอียด</th></tr></thead>
            <tbody>{info.history.map((h, i) => (
              <tr key={i}>
                <td className="tnum sm">{suDate(String(h.created_at).replace(' ', 'T'))}</td>
                <td className="sm">{h.display_name || '—'}</td>
                <td className="sm">{h.action === 'self_update_fail' && <span className="badge badge-danger" style={{marginRight:6}}>ล้มเหลว</span>}{h.detail}</td>
              </tr>
            ))}</tbody>
          </table></div>
        </div>
      )}
    </>
  );
}

const SETTINGS_TABS = [
  { id: 'general',  label: 'ทั่วไป',             icon: 'home' },
  { id: 'security', label: 'ความปลอดภัย',        icon: 'shieldCheck' },
  { id: 'upload',   label: 'ไฟล์อัปโหลด',        icon: 'upload' },
  { id: 'case',     label: 'รหัสสำนวน / เลขรับ', icon: 'hash' },
  { id: 'database', label: 'ฐานข้อมูล',          icon: 'database' },
  { id: 'ai',       label: 'ผู้ช่วย AI',          icon: 'sparkle' },
  { id: 'dsig',     label: 'ลายเซ็นดิจิทัล',       icon: 'stamp' },
  { id: 'update',   label: 'อัปเดตระบบ',          icon: 'refresh' },
];

/* เตือนผู้ดูแลระบบเมื่อขนาดไฟล์อัปโหลดที่มีผลจริงต่ำกว่าที่แนะนำ (1024 MB) — onOpen: ไปหน้าตั้งค่า */
function UploadLimitNotice({ limits, onOpen, style }) {
  const [own, setOwn] = React.useState(null);
  React.useEffect(() => { if (!limits) api.getSettings().then(s => setOwn(s.upload_limits)).catch(() => {}); }, []);
  const l = limits || own;
  if (!l || !l.below_recommended) return null;
  const settingLow = l.setting_mb < l.recommended_mb;
  return (
    <div className="notice notice-warn" style={{marginBottom:14,...style}}>
      <Icon name="alert"/>
      <div style={{flex:1}}>
        <b>อัปโหลดไฟล์ได้สูงสุดเพียง {l.effective_label} ต่อไฟล์ — ต่ำกว่าที่แนะนำ {l.recommended_mb} MB</b>
        <div className="sm" style={{marginTop:4}}>
          {l.server_below && <div>• เซิร์ฟเวอร์: <code>upload_max_filesize = {l.ini_upload_max}</code>, <code>post_max_size = {l.ini_post_max}</code> — แก้ใน {l.ini_file} เป็น <code>1024M</code> และ <code>1100M</code> ขึ้นไป แล้วรีสตาร์ตเว็บเซิร์ฟเวอร์ (ถ้าใช้ nginx ให้เพิ่ม <code>client_max_body_size</code> ด้วย)</div>}
          {settingLow && <div>• ตั้งค่าระบบ: กำหนดไว้ {l.setting_mb} MB — เพิ่มได้ที่ ตั้งค่าระบบ → ไฟล์อัปโหลด</div>}
        </div>
        {onOpen && <button className="btn btn-outline btn-sm" style={{marginTop:8}} onClick={onOpen}>ไปที่ตั้งค่าไฟล์อัปโหลด</button>}
      </div>
    </div>
  );
}

/* การเข้ารหัสไฟล์ตามชั้นความลับ (api/vault.php) */
const VAULT_ROWS = [
  { l: 'ปกติ (ไม่ลับ)',       how: 'ไม่เข้ารหัส',                                   open: 'เข้าสู่ระบบ' },
  { l: 'ลับ',                how: 'AES-256-GCM กุญแจแยกรายไฟล์ · กุญแจระบบ 1 ชุด',     open: 'เข้าสู่ระบบ (ถอดรหัสให้อัตโนมัติ)' },
  { l: 'ลับมาก / ลับที่สุด',   how: 'AES-256-GCM กุญแจแยกรายไฟล์ · กุญแจระบบ 2 ชุดรวมกัน', open: 'เข้าสู่ระบบ + ยืนยันรหัสผ่านซ้ำ' },
];
function VaultCard() {
  const [d, setD] = React.useState(null);
  const [err, setErr] = React.useState('');
  const [run, setRun] = React.useState(null);      // {offset,total}
  const [done, setDone] = React.useState(null);    // {changed, errors}
  const [probe, setProbe] = React.useState(null);  // null | 'busy' | {open:[...], ok}
  const post = (a, body) => apiFetch('/api/vault.php?action=' + a, { method: 'POST', body: JSON.stringify(body || {}) });
  const load = () => apiFetch('/api/vault.php').then(setD).catch(e => setErr(e.message));
  // ลองเปิดไฟล์ทดสอบด้วยลิงก์ตรงจากเบราว์เซอร์ — ต้องเปิดไม่ได้
  const checkLinks = async () => {
    setProbe('busy');
    try {
      const p = await post('probe');
      const open = [];
      try {
        for (const path of p.paths) {
          const r = await fetch((window.__APP_BASE__ || '') + '/' + path, { credentials: 'omit', cache: 'no-store' });
          if (r.ok && (await r.text()).includes('cgts-probe')) open.push(path.split('/')[0]);
        }
      } finally { await post('probe_end', { name: p.name }); }
      setProbe({ open, tested: p.paths.length });
    } catch (e) { setProbe(null); setErr(e.message); }
  };
  React.useEffect(() => { load(); checkLinks(); }, []);
  const start = async () => {
    setErr(''); setDone(null);
    let offset = 0, changed = 0; const errors = [];
    try {
      for (;;) {
        const r = await post('run', { offset });
        offset = r.offset; changed += r.changed; errors.push(...r.errors);
        setRun({ offset, total: r.total });
        if (r.done) break;
      }
      setDone({ changed, errors });
    } catch (e) { setErr(e.message); }
    setRun(null); load();
  };
  if (!d) return <div className="card card-pad" style={{maxWidth:720,marginBottom:18}}>{err ? <div className="notice notice-err"><Icon name="alert"/><div>{err}</div></div> : <SkeletonRows rows={3}/>}</div>;
  const left = d.tiers.reduce((n, t) => n + t.files - t.ok, 0);
  const keyErr = d.keys.filter(k => k.error);
  const hasKey = d.keys.some(k => k.exists);
  return (
    <div className="card card-pad" style={{maxWidth:720,marginBottom:18}}>
      <h3 style={{fontSize:15,marginBottom:6}}>การเข้ารหัสไฟล์ตามชั้นความลับ</h3>
      <div className="faint tiny" style={{marginBottom:10}}>ทำงานอัตโนมัติเมื่อแนบไฟล์หรือลงนาม ผู้ใช้ไม่ต้องตั้งค่าใด ๆ · ใช้ชั้นที่สูงกว่าระหว่างไฟล์กับสำนวน · ทุกชั้นต้องเข้าสู่ระบบก่อนเปิด</div>
      <div className="table-wrap"><table className="tbl"><thead><tr><th>ชั้น</th><th>การเก็บ</th><th>การเปิด</th><th>ไฟล์</th></tr></thead><tbody>
        {VAULT_ROWS.map((r, i) => <tr key={i}><td><b>{r.l}</b></td><td className="sm">{r.how}</td><td className="sm">{r.open}</td>
          <td className="sm tnum">{d.tiers[i].files}{d.tiers[i].ok < d.tiers[i].files && <div style={{color:'var(--danger)'}}>ค้าง {d.tiers[i].files - d.tiers[i].ok}</div>}</td></tr>)}
      </tbody></table></div>
      {err && <div className="notice notice-err" style={{marginTop:10}}><Icon name="alert"/><div>{err}</div></div>}
      {keyErr.map(k => <div key={k.n} className="notice notice-err" style={{marginTop:10}}><Icon name="alert"/><div>{k.error}</div></div>)}
      {probe && probe !== 'busy' && (probe.open.length
        ? <div className="notice notice-err" style={{marginTop:10}}><Icon name="alert"/><div><b>เปิดไฟล์ด้วยลิงก์ตรงได้ในโฟลเดอร์ {probe.open.join(', ')}</b> — เว็บเซิร์ฟเวอร์ไม่อ่าน .htaccess ให้ตั้ง <code>AllowOverride All</code> (Apache) หรือ <code>deny all</code> ให้โฟลเดอร์เหล่านี้ (nginx)</div></div>
        : probe.tested > 0 && <div className="notice notice-ok" style={{marginTop:10}}><Icon name="checkCircle"/><div>ทดสอบแล้ว: เปิดไฟล์ด้วยลิงก์ตรงจากภายนอกไม่ได้</div></div>)}
      {left > 0 && <div className="notice notice-warn" style={{marginTop:10}}><Icon name="alert"/><div style={{flex:1}}>
        มีไฟล์ {left} ไฟล์ที่ยังเก็บไม่ตรงกับชั้นความลับ (เช่น ไฟล์ที่แนบก่อนมีระบบเข้ารหัส)
        <div style={{marginTop:8}}><button className="btn btn-primary btn-sm" onClick={start} disabled={!!run || keyErr.length > 0}><Icon name="lock" style={{width:14,height:14}}/> {run ? `กำลังเข้ารหัส ${run.offset}/${run.total}…` : 'เข้ารหัสไฟล์ที่ค้าง'}</button></div></div></div>}
      {done && <div className={'notice ' + (done.errors.length ? 'notice-err' : 'notice-ok')} style={{marginTop:10}}><Icon name={done.errors.length ? 'alert' : 'checkCircle'}/><div>ปรับแล้ว {done.changed} ไฟล์{done.errors.map((e, i) => <div key={i} className="tiny">{e}</div>)}</div></div>}
      {hasKey && <div className="notice notice-warn" style={{marginTop:10}}><Icon name="alert"/><div className="sm"><b>สำรองไฟล์กุญแจไว้นอกเครื่องนี้</b> — ถ้ากุญแจหาย จะเปิดไฟล์ชั้นลับไม่ได้ถาวร
        {d.keys.filter(k => k.exists).map(k => <div key={k.n}><code style={{wordBreak:'break-all'}}>{k.file}</code></div>)}</div></div>}
    </div>
  );
}

/* tab: ส่วนที่จะแสดง — ส่งมาจากแท็บหลักของเมนู "ตั้งค่าระบบ" (แท็บชั้นเดียว ไม่มีแท็บซ้อนในหน้า) */
function SystemSettingsPage({ tab: fixedTab }) {
  const [settings, setSettings] = React.useState(null);
  const [prefix,   setPrefix]   = React.useState('');
  const [nextSeq,  setNextSeq]  = React.useState('');
  const [office,   setOffice]   = React.useState('');
  const [maxSess,  setMaxSess]  = React.useState('3');
  const [maxUp,    setMaxUp]    = React.useState('20');
  const [preview,  setPreview]  = React.useState('');
  const [saving,   setSaving]   = React.useState(false);
  const [msg,      setMsg]      = React.useState('');
  const tab = SETTINGS_TABS.some(t => t.id === fixedTab) ? fixedTab : 'general';
  const tabInfo = SETTINGS_TABS.find(t => t.id === tab);

  const loadPreview = () => api.getNextCaseId().then(r=>setPreview(r.next_case_id||'')).catch(()=>{});

  React.useEffect(() => {
    api.getSettings().then(s => {
      setSettings(s);
      setPrefix(s.case_id_prefix || 'CMP');
      setNextSeq(s.case_id_next_seq || '');
      setOffice(s.office_name || officeName());
      setMaxSess(s.max_sessions || '3');
      setMaxUp(s.max_upload_mb || '20');
    }).catch(() => {});
    loadPreview();
  }, []);

  const save = async () => {
    setSaving(true); setMsg('');
    try {
      const payload = { case_id_prefix: prefix.trim() || 'CMP' };
      if (nextSeq.trim()) payload.case_id_next_seq = nextSeq.trim();
      if (String(maxSess) !== String(settings.max_sessions || '3')) payload.max_sessions = Number(maxSess) || 3;
      if (String(maxUp) !== String(settings.max_upload_mb || '20')) payload.max_upload_mb = Number(maxUp) || 20;
      const officeChanged = office.trim() && office.trim() !== officeName();
      if (officeChanged) payload.office_name = office.trim();
      const s = await api.saveSettings(payload);
      if (officeChanged) { window.location.reload(); return; }   // โหลดใหม่ให้ชื่อหน่วยงาน/ชื่อบทบาทอัปเดตทุกหน้า
      setSettings(s);
      setPrefix(s.case_id_prefix || 'CMP');
      setNextSeq(s.case_id_next_seq || '');
      setMaxSess(s.max_sessions || '3');
      setMaxUp(s.max_upload_mb || '20');
      if (s.upload_limits && window.__APP_SETTINGS__) window.__APP_SETTINGS__.max_upload_bytes = s.upload_limits.effective_bytes;
      await loadPreview();
      setMsg('บันทึกแล้ว');
    } catch(e) { setMsg('เกิดข้อผิดพลาด: ' + e.message); }
    setSaving(false);
  };

  if (!settings) return <div style={{maxWidth:720}}><SkeletonCard lines={6}/></div>;

  return (
    <div className="fade-in">
      <PageHead title={"ตั้งค่าระบบ — " + tabInfo.label} sub="การตั้งค่าสำหรับผู้ดูแลระบบ"
        info={tab === 'dsig' ? DSIG_SETTINGS_INFO : null}/>
      {tab === 'ai' ? <div style={{maxWidth:980}}><AiSettingsPage embedded/></div>
       : tab === 'dsig' ? <div style={{maxWidth:820}}><DigitalSignSettingsPage/></div>
       : tab === 'database' ? <div style={{maxWidth:720}}><SchemaMigrationCard/></div>
       : tab === 'update' ? <div style={{maxWidth:820}}><SystemUpdateCard/></div> : <>
      {tab === 'security' && <VaultCard/>}
      <div className="card card-pad" style={{maxWidth:720}}>
        {tab === 'general' && <>
        <h3 style={{fontSize:15,marginBottom:16}}>หน่วยงาน</h3>
        <div className="field">
          <label>ชื่อหน่วยงาน (สำนัก)</label>
          <input className="input" value={office} maxLength={100} placeholder="สำนักนิติการ"
            onChange={e=>setOffice(e.target.value)}/>
          <div className="faint tiny" style={{marginTop:4}}>
            แสดงในหัวข้อหน้าภาพรวมและชื่อบทบาท ผอ.สำนัก — เมื่อบันทึก ระบบจะแทนชื่อเดิมในชื่อบทบาท ชื่อบัญชี และหมายเหตุขั้นตอน SLA ให้ด้วย
          </div>
        </div>
        </>}
        {tab === 'security' && <>
        <h3 style={{fontSize:15,marginBottom:16}}>การลงชื่อเข้าใช้</h3>
        <div className="field">
          <label>จำนวนอุปกรณ์สูงสุดที่ลงชื่อเข้าใช้พร้อมกันได้ (ต่อผู้ใช้)</label>
          <div className="vcenter" style={{gap:8}}>
            <input className="input" style={{width:90,fontWeight:600}} type="number" min="1" max="20"
              value={maxSess} onChange={e=>setMaxSess(e.target.value.replace(/\D/g,'').slice(0,2))}/>
            <span className="faint sm">อุปกรณ์ (1–20, ค่าเริ่มต้น 3)</span>
          </div>
          <div className="faint tiny" style={{marginTop:4}}>
            ผู้ใช้กำหนดจำนวนของตัวเองให้น้อยกว่านี้ได้ที่เมนู "ความปลอดภัยบัญชี" · เมื่อเข้าสู่ระบบเกินจำนวน อุปกรณ์ที่ไม่ได้ใช้งานนานที่สุดจะถูกออกจากระบบ · การลดค่านี้มีผลกับเซสชันที่ใช้งานอยู่ทันที
          </div>
        </div>
        <div className="faint tiny" style={{marginTop:4}}>
          การยืนยันตัวตน 2 ขั้นตอน (2FA) ผู้ใช้แต่ละคนเลือกเปิดใช้เองได้ที่เมนู "ความปลอดภัยบัญชี" · ระงับเซสชันหรือรีเซ็ต 2FA ของผู้ใช้ได้ที่หน้า "จัดการผู้ใช้" (ปุ่มรูปโล่)
        </div>
        </>}
        {tab === 'upload' && <>
        <UploadLimitNotice limits={settings.upload_limits}/>
        <h3 style={{fontSize:15,marginBottom:16}}>ไฟล์อัปโหลด</h3>
        <div className="field">
          <label>ขนาดไฟล์อัปโหลดสูงสุด (ต่อไฟล์)</label>
          <div className="vcenter" style={{gap:8}}>
            <input className="input" style={{width:90,fontWeight:600}} type="number" min="1" max="2048"
              value={maxUp} onChange={e=>setMaxUp(e.target.value.replace(/\D/g,'').slice(0,4))}/>
            <span className="faint sm">MB (1–2048, ค่าเริ่มต้น 20, แนะนำ 1024 ขึ้นไป)</span>
          </div>
          <div className="faint tiny" style={{marginTop:4}}>
            ใช้กับไฟล์แนบเรื่องร้องเรียน เอกสารในสำนวน และไฟล์ที่ประชาชนแนบผ่านหน้ายื่นเรื่อง
            {settings.upload_limits && <> · เซิร์ฟเวอร์ (PHP) รับได้สูงสุด <b>{settings.upload_limits.server_cap_label}</b> — มีผลจริง <b>{settings.upload_limits.effective_label}</b></>}
          </div>
          {settings.upload_limits && settings.upload_limits.server_cap_bytes > 0 && Number(maxUp) * 1048576 > settings.upload_limits.server_cap_bytes && (
            <div className="notice notice-warn" style={{marginTop:8}}>
              <Icon name="alert"/><div>ค่าที่ตั้งเกินที่เซิร์ฟเวอร์รับได้ ({settings.upload_limits.server_cap_label}) — ต้องเพิ่ม <code>upload_max_filesize</code> และ <code>post_max_size</code> ใน php.ini ด้วย</div>
            </div>
          )}
        </div>
        </>}
        {tab === 'case' && <>
        <h3 style={{fontSize:15,marginBottom:16}}>รหัสสำนวน / เลขรับ</h3>
        <div className="field">
          <label>Prefix รหัสสำนวน</label>
          <div className="vcenter" style={{gap:8}}>
            <input className="input" style={{width:120,fontFamily:'monospace',fontWeight:600,textTransform:'uppercase'}}
              value={prefix} maxLength={10}
              onChange={e=>setPrefix(e.target.value.toUpperCase().replace(/[^A-Z0-9ก-๙]/g,''))}
            />
          </div>
          <div className="faint tiny" style={{marginTop:4}}>ใช้ตัวอักษรภาษาอังกฤษหรือตัวเลข ไม่มีขีด (-) จะเพิ่มให้อัตโนมัติ</div>
        </div>
        <div className="field">
          <label>เลขลำดับถัดไป <span className="faint" style={{fontWeight:400}}>(ปล่อยว่าง = ต่อจากเลขล่าสุดอัตโนมัติ)</span></label>
          <div className="vcenter" style={{gap:8}}>
            <input className="input" style={{width:120,fontFamily:'monospace',fontWeight:600}} type="number" min="1"
              value={nextSeq} placeholder="อัตโนมัติ"
              onChange={e=>setNextSeq(e.target.value.replace(/\D/g,''))}
            />
            {preview && <span className="faint sm">รหัสถัดไป: <b style={{fontFamily:'monospace',color:'var(--maroon)'}}>{preview}</b></span>}
          </div>
          <div className="faint tiny" style={{marginTop:4}}>ใช้ครั้งเดียว — หลังออกเลขแล้วจะกลับเป็นอัตโนมัติ</div>
        </div>
        </>}
        {msg && <div className={'notice '+(msg.startsWith('บันทึก')?'notice-ok':'notice-err')} style={{marginTop:8}}>{msg}</div>}
        <div style={{marginTop:16,display:'flex',justifyContent:'flex-end'}}>
          <button className="btn btn-primary" disabled={saving} onClick={save}>
            <Icon name="save" style={{width:15,height:15}}/> {saving?'กำลังบันทึก…':'บันทึก'}
          </button>
        </div>
      </div>
      </>}
    </div>
  );
}

/* ---------------- TestDataPage — จัดการข้อมูลทดสอบระบบ (admin) ---------------- */
function TestDataPage({ cases = [], onChanged }) {
  const [info, setInfo]   = React.useState(null);
  const [err, setErr]     = React.useState('');
  const [msg, setMsg]     = React.useState('');

  const [sel, setSel]         = React.useState({});   // {caseId: true}
  const [q, setQ]             = React.useState('');
  const [delPw, setDelPw]     = React.useState('');
  const [delErr, setDelErr]   = React.useState('');
  const [delBusy, setDelBusy] = React.useState(false);
  const [confirmDel, setConfirmDel] = React.useState(false);

  const [mainNext, setMainNext] = React.useState('');
  const [mainPw, setMainPw]     = React.useState('');
  const [mainBusy, setMainBusy] = React.useState(false);

  const [grpNext, setGrpNext] = React.useState({});
  const [grpPw, setGrpPw]     = React.useState('');
  const [grpBusy, setGrpBusy] = React.useState(0);

  const load = () => api.getTestDataInfo().then(setInfo).catch(e => setErr(e.message));
  React.useEffect(() => { load(); }, []);

  const flash = (m) => { setMsg(m); setErr(''); setTimeout(()=>setMsg(''), 4000); };

  const kw = q.trim().toLowerCase();
  const rows = cases.filter(c => !kw || c.id.toLowerCase().includes(kw) || (c.subject||'').toLowerCase().includes(kw));
  const idList = Object.keys(sel).filter(id => sel[id]);
  const allVisibleSelected = rows.length > 0 && rows.every(c => sel[c.id]);
  const toggle = (id) => setSel(s => ({ ...s, [id]: !s[id] }));
  const toggleAll = () => {
    if (allVisibleSelected) { const n={...sel}; rows.forEach(c=>delete n[c.id]); setSel(n); }
    else setSel(s => { const n={...s}; rows.forEach(c=>n[c.id]=true); return n; });
  };

  const doDelete = async () => {
    setDelBusy(true); setErr(''); setDelErr(''); setMsg('');
    try {
      const r = await api.testDataAction({ action:'bulk_delete', ids: idList, password: delPw });
      // ลบสำเร็จ — ล้างเฉพาะรายการที่ลบจริง
      setSel(s => { const n={...s}; (r.deleted||[]).forEach(id=>delete n[id]); return n; });
      setDelPw('');
      const failed = r.failed || [];
      if (failed.length) {
        setDelErr(`✓ รหัสผ่านถูกต้อง · ลบสำเร็จ ${r.deleted.length} · ลบไม่ได้ ${failed.length} เรื่อง: ` + failed.map(f=>`${f.id} (${f.error})`).join(', '));
      } else {
        setConfirmDel(false);
        flash(`✓ รหัสผ่านถูกต้อง · ลบสำเร็จ ${r.deleted.length} เรื่อง` + (r.not_found.length ? ` · ไม่พบ ${r.not_found.length} เรื่อง (${r.not_found.join(', ')})` : ''));
      }
      if (onChanged) onChanged(); load();
    } catch(e) {
      // แสดงในกล่องยืนยัน (ไม่ปิดกล่อง ไม่ล้างการเลือก — ข้อมูลยังไม่ถูกลบ)
      setDelErr(/รหัสผ่าน/.test(e.message) ? '✗ รหัสผ่าน admin ไม่ถูกต้อง — ยังไม่ได้ลบข้อมูลใด ๆ' : ('ยังไม่ได้ลบข้อมูล: ' + e.message));
    }
    setDelBusy(false);
  };

  const saveMainSeq = async () => {
    setMainBusy(true); setErr('');
    try {
      const r = await api.testDataAction({ action:'reset_main_seq', next_seq: parseInt(mainNext,10), password: mainPw });
      flash(`ตั้งเลขทะเบียนหลักถัดไป: ${r.next_id}`);
      setMainNext(''); setMainPw(''); load();
    } catch(e) { setErr(e.message); }
    setMainBusy(false);
  };

  const saveGroupSeq = async (gid) => {
    setGrpBusy(gid); setErr('');
    try {
      await api.testDataAction({ action:'reset_group_seq', group_id: gid, next_seq: parseInt(grpNext[gid],10), password: grpPw });
      flash('บันทึกเลขรับกลุ่มแล้ว');
      setGrpNext(s=>({ ...s, [gid]:'' })); load();
    } catch(e) { setErr(e.message); }
    setGrpBusy(0);
  };

  if (!info) return <div className="fade-in"><PageHead title="จัดการข้อมูลทดสอบ" sub="สำหรับผู้ดูแลระบบเท่านั้น"/>{err ? <div className="notice notice-danger"><Icon name="alert"/><div>{err}</div></div> : <LoadingSpinner/>}</div>;

  return (
    <div className="fade-in">
      <PageHead title="จัดการข้อมูลทดสอบ" sub="ลบเรื่องทดสอบ + รีเซ็ตเลขทะเบียน — สำหรับผู้ดูแลระบบเท่านั้น"/>

      {msg && <div className="notice notice-ok" style={{marginBottom:14}}><Icon name="checkCircle"/><div>{msg}</div></div>}
      {err && <div className="notice notice-danger" style={{marginBottom:14}}><Icon name="alert"/><div>{err}</div></div>}

      <div className="card card-pad" style={{marginBottom:18,borderLeft:'3px solid var(--danger)'}}>
        <h3 style={{fontSize:15,marginBottom:6,color:'var(--danger)'}}><Icon name="alert" style={{width:16,height:16}}/> ลบเรื่องทดสอบ (หลายเรื่องพร้อมกัน)</h3>
        <div className="notice notice-danger" style={{marginBottom:12}}><Icon name="alert"/><div>การดำเนินการนี้<b>มีความเสี่ยงสูงและไม่สามารถย้อนกลับได้</b> — จะลบสำนวน ไฟล์ ไทม์ไลน์ การเกษียน การแจ้งเตือน และเลขรับกลุ่มที่เกี่ยวข้องทั้งหมด</div></div>
        <input className="input" value={q} onChange={e=>setQ(e.target.value)} placeholder="ค้นหา รหัส / ชื่อเรื่อง…" style={{maxWidth:340,marginBottom:10}}/>
        <div className="table-wrap" style={{maxHeight:360,overflowY:'auto',border:'1px solid var(--line)',borderRadius:8}}>
          <table className="tbl">
            <thead><tr>
              <th style={{width:40,textAlign:'center'}}><input type="checkbox" checked={allVisibleSelected} onChange={toggleAll}/></th>
              <th>เลขทะเบียน</th><th>ชื่อเรื่อง</th><th>สถานะล่าสุด</th>
            </tr></thead>
            <tbody>
              {rows.map(c => (
                <tr key={c.id} onClick={()=>toggle(c.id)} style={{cursor:'pointer',background: sel[c.id]?'var(--danger-bg,#fef2f2)':undefined}}>
                  <td style={{textAlign:'center'}} onClick={e=>e.stopPropagation()}><input type="checkbox" checked={!!sel[c.id]} onChange={()=>toggle(c.id)}/></td>
                  <td><div className="code sm">{c.id}</div></td>
                  <td style={{maxWidth:360}}><div style={{whiteSpace:'nowrap',overflow:'hidden',textOverflow:'ellipsis'}}>{c.subject}</div></td>
                  <td><StatusBadge s={c.status}/></td>
                </tr>
              ))}
              {rows.length===0 && <tr><td colSpan={4} className="faint sm" style={{textAlign:'center',padding:'14px'}}>ไม่พบเรื่อง</td></tr>}
            </tbody>
          </table>
        </div>
        <div className="faint tiny" style={{marginTop:6}}>เลือก {idList.length} จาก {cases.length} เรื่อง</div>
        {!confirmDel
          ? <button className="btn btn-outline" style={{marginTop:12,color:'var(--danger)',borderColor:'var(--danger)'}} disabled={idList.length===0} onClick={()=>{setConfirmDel(true);setDelErr('');}}>
              <Icon name="x" style={{width:15,height:15}}/> ดำเนินการลบ {idList.length||''} เรื่อง
            </button>
          : <div style={{marginTop:12,padding:'14px 16px',background:'var(--danger-bg,#fef2f2)',borderRadius:8}}>
              <div style={{fontWeight:600,marginBottom:8,color:'var(--danger)'}}>ยืนยันการลบถาวร {idList.length} เรื่อง</div>
              {/* รายการที่จะถูกลบ — แสดงให้เห็นชัดโดยไม่ขึ้นกับช่องค้นหา */}
              <div style={{maxHeight:120,overflowY:'auto',background:'var(--surface)',borderRadius:6,padding:'8px 10px',marginBottom:10,fontSize:12,fontFamily:'monospace',lineHeight:1.8}}>
                {idList.map(id => <span key={id} style={{display:'inline-block',marginRight:8}}>{id}</span>)}
              </div>
              <label style={{fontSize:13,fontWeight:600,display:'block',marginBottom:4}}>กรอกรหัสผ่าน admin เพื่อยืนยัน</label>
              <input className="input" type="password" value={delPw} onChange={e=>{setDelPw(e.target.value);setDelErr('');}} placeholder="รหัสผ่าน admin" style={{maxWidth:280}} autoFocus/>
              {delErr && <div className="tiny" style={{color:'var(--danger)',fontWeight:600,marginTop:6}}>{delErr}</div>}
              <div className="vcenter" style={{gap:8,marginTop:10}}>
                <button className="btn btn-ghost" onClick={()=>{setConfirmDel(false);setDelPw('');setDelErr('');}} disabled={delBusy}>ยกเลิก</button>
                <button className="btn btn-primary" style={{background:'var(--danger)'}} disabled={delBusy || !delPw} onClick={doDelete}>{delBusy?'กำลังลบ…':'ยืนยันลบถาวร'}</button>
              </div>
            </div>}
      </div>

      <div className="card card-pad" style={{marginBottom:18}}>
        <h3 style={{fontSize:15,marginBottom:10}}>เลขทะเบียนหนังสือหลัก (ระบบ)</h3>
        <div className="faint sm" style={{marginBottom:10}}>รูปแบบ {info.main.prefix}XXXX · เลขล่าสุดในระบบ: <b className="tnum">{String(info.main.max_seq).padStart(4,'0')}</b>{info.main.next_override ? ` · ตั้งเลขถัดไปไว้: ${String(info.main.next_override).padStart(4,'0')}` : ''}</div>
        <div className="vcenter" style={{gap:8,flexWrap:'wrap'}}>
          <input className="input" type="number" min="1" value={mainNext} onChange={e=>setMainNext(e.target.value)} placeholder="เลขถัดไป" style={{width:120}}/>
          <input className="input" type="password" value={mainPw} onChange={e=>setMainPw(e.target.value)} placeholder="รหัสผ่าน admin" style={{width:200}}/>
          <button className="btn btn-primary" disabled={mainBusy || !mainNext || !mainPw} onClick={saveMainSeq}>{mainBusy?'กำลังบันทึก…':'บันทึก'}</button>
        </div>
        <div className="faint tiny" style={{marginTop:6}}>ต้องมากกว่าเลขล่าสุดที่มีอยู่ ({String(info.main.max_seq).padStart(4,'0')}) เพื่อป้องกันเลขซ้ำ</div>
      </div>

      <div className="card card-pad">
        <h3 style={{fontSize:15,marginBottom:10}}>เลขรับหนังสือของกลุ่ม (ปี {info.year})</h3>
        {info.groups.length === 0
          ? <div className="faint sm">ยังไม่มีกลุ่ม</div>
          : <div style={{display:'flex',flexDirection:'column',gap:10}}>
              {info.groups.map(g => (
                <div key={g.id} className="between" style={{gap:12,flexWrap:'wrap',padding:'10px 0',borderBottom:'1px solid var(--line)'}}>
                  <div style={{minWidth:200}}>
                    <div style={{fontWeight:600}}>{g.name}</div>
                    <div className="faint tiny">{g.recv_prefix || '(ยังไม่ตั้ง prefix)'} · เลขล่าสุด {String(g.max_seq).padStart(5,'0')}{g.next_override ? ` · ตั้งถัดไป ${String(g.next_override).padStart(5,'0')}` : ''}</div>
                  </div>
                  <div className="vcenter" style={{gap:8}}>
                    <input className="input" type="number" min="1" value={grpNext[g.id]||''} onChange={e=>setGrpNext(s=>({...s,[g.id]:e.target.value}))} placeholder="เลขถัดไป" style={{width:110}}/>
                    <button className="btn btn-outline btn-sm" disabled={grpBusy===g.id || !grpNext[g.id] || !grpPw} onClick={()=>saveGroupSeq(g.id)}>{grpBusy===g.id?'…':'บันทึก'}</button>
                  </div>
                </div>
              ))}
              <div className="vcenter" style={{gap:8,marginTop:6}}>
                <Icon name="lock" style={{width:15,height:15,color:'var(--ink-3)'}}/>
                <input className="input" type="password" value={grpPw} onChange={e=>setGrpPw(e.target.value)} placeholder="รหัสผ่าน admin (ใช้กับการบันทึกเลขกลุ่ม)" style={{maxWidth:320}}/>
              </div>
            </div>}
      </div>
    </div>
  );
}

/* ============================================================
   BackupPage — สำรองข้อมูลสำนวนเป็นไฟล์ .zip ตามช่วงเวลา
   admin / dir_admin: คดี + เรื่องธุรการทั่วไป ; head_secretary: เฉพาะธุรการทั่วไป
   ============================================================ */
function BackupPage({ currentUser, onChanged }) {
  const role = currentUser?.role;
  const canAll = role === 'admin' || role === 'dir_admin';

  const today = new Date();
  const iso = (d) => d.toISOString().slice(0, 10);
  const firstOfMonth = new Date(today.getFullYear(), today.getMonth(), 1);

  const [from, setFrom] = React.useState(iso(firstOfMonth));
  const [to, setTo]     = React.useState(iso(today));
  const [scope, setScope] = React.useState(canAll ? 'both' : 'general');
  const [busy, setBusy] = React.useState(false);
  const [err, setErr]   = React.useState('');
  const [msg, setMsg]   = React.useState('');
  const [log, setLog]   = React.useState(null);

  // นำเข้าเพื่อกู้คืน
  const [rFile, setRFile]   = React.useState(null);
  const [rOver, setROver]   = React.useState(false);
  const [rBusy, setRBusy]   = React.useState(false);
  const [rErr, setRErr]     = React.useState('');
  const [rResult, setRResult] = React.useState(null);
  const [rConfirm, setRConfirm] = React.useState(false);

  const loadLog = () => api.getBackupLog().then(setLog).catch(() => setLog([]));
  React.useEffect(() => { loadLog(); }, []);

  const SCOPE_LABEL = { both:'ทั้งหมด', legal:'เฉพาะคดี', general:'เรื่องธุรการทั่วไป' };
  const fmtSize = (b) => { b = +b||0; return b >= 1048576 ? (b/1048576).toFixed(1)+' MB' : Math.round(b/1024)+' KB'; };
  const fmtWhen = (s) => { const d = new Date((s||'').replace(' ','T')); return isNaN(d) ? (s||'') : d.toLocaleString('th-TH', {dateStyle:'medium', timeStyle:'short'}); };

  const scopeOptions = canAll
    ? [
        { v:'both',    l:'ทั้งหมด',              d:'ทั้งคดีและเรื่องธุรการทั่วไป' },
        { v:'legal',   l:'เฉพาะคดี',            d:'เรื่องที่มอบหมายกลุ่มงานนิติการ' },
        { v:'general', l:'เฉพาะเรื่องธุรการทั่วไป', d:'เรื่องที่มอบหมายกลุ่มบริหารงานทั่วไป' },
      ]
    : [{ v:'general', l:'เรื่องธุรการทั่วไป', d:'เรื่องที่มอบหมายกลุ่มบริหารงานทั่วไป' }];

  const doBackup = async () => {
    setErr(''); setMsg('');
    if (!from || !to) { setErr('กรุณาระบุช่วงวันที่ให้ครบ'); return; }
    if (from > to)    { setErr('วันที่เริ่มต้องไม่อยู่หลังวันที่สิ้นสุด'); return; }
    setBusy(true);
    try {
      const base = window.__APP_BASE__ || '';
      const url  = `${base}/api/backup.php?from=${from}&to=${to}&scope=${scope}`;
      let res  = await fetch(url, { credentials: 'same-origin' });
      if (!res.ok) {
        const j = await res.json().catch(() => ({}));
        if (j.code === 'unlock_required' && await promptFileUnlock()) res = await fetch(url, { credentials: 'same-origin' });
        if (!res.ok) throw new Error(j.error || 'สำรองข้อมูลไม่สำเร็จ');
      }
      const count = res.headers.get('X-Backup-Count') || '?';
      const blob  = await res.blob();
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `backup_${scope}_${from}_${to}.zip`;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 4000);
      setMsg(`ดาวน์โหลดไฟล์สำรองเรียบร้อย — ${count} เรื่อง`);
      loadLog();
    } catch(e) { setErr(e.message); }
    setBusy(false);
  };

  const doRestore = async () => {
    setRErr(''); setRResult(null); setRConfirm(false);
    if (!rFile) { setRErr('กรุณาเลือกไฟล์สำรอง (.zip) ก่อน'); return; }
    setRBusy(true);
    try {
      const r = await api.restoreBackup(rFile, rOver);
      setRResult(r);
      setRFile(null); setROver(false);
      loadLog(); if (onChanged) onChanged();
    } catch(e) { setRErr(e.message); }
    setRBusy(false);
  };

  return (
    <div className="fade-in">
      <PageHead title="สำรองข้อมูล" sub="ส่งออกสำนวนตามช่วงเวลาเป็นไฟล์ .zip (แยกโฟลเดอร์รายเรื่อง)"
        info={<>ไฟล์ .zip จะแยกเป็นโฟลเดอร์ย่อยตามเลขที่สำนวน แต่ละโฟลเดอร์มี <b>case.json</b> (รายละเอียดเรื่อง + ไฟล์)
          และโฟลเดอร์ <b>files/</b> เก็บไฟล์แนบทั้งหมด · ไฟล์ชั้นลับใน zip <b>ถูกถอดรหัสแล้ว</b> เพื่อให้กู้คืนที่เครื่องอื่นได้ — เก็บไฟล์ zip ไว้ในที่ปลอดภัย</>}/>

      {msg && <div className="notice notice-ok" style={{marginBottom:14}}><Icon name="checkCircle"/><div>{msg}</div></div>}
      {err && <div className="notice notice-danger" style={{marginBottom:14}}><Icon name="alert"/><div>{err}</div></div>}

      <div className="card card-pad" style={{maxWidth:640}}>
        <div className="grid" style={{gridTemplateColumns:'1fr 1fr', gap:16, marginBottom:18}}>
          <div>
            <label style={{fontSize:13,fontWeight:600,display:'block',marginBottom:6}}>ตั้งแต่วันที่</label>
            <input className="input" type="date" value={from} max={to} onChange={e=>setFrom(e.target.value)} style={{width:'100%'}}/>
          </div>
          <div>
            <label style={{fontSize:13,fontWeight:600,display:'block',marginBottom:6}}>ถึงวันที่</label>
            <input className="input" type="date" value={to} min={from} onChange={e=>setTo(e.target.value)} style={{width:'100%'}}/>
          </div>
        </div>

        <div style={{marginBottom:18}}>
          <label style={{fontSize:13,fontWeight:600,display:'block',marginBottom:8}}>ขอบเขตข้อมูล</label>
          <div style={{display:'flex',flexDirection:'column',gap:8}}>
            {scopeOptions.map(o => (
              <label key={o.v} className={"choice " + (scope===o.v ? "active" : "")} style={{cursor:'pointer'}}>
                <input type="radio" name="scope" checked={scope===o.v} onChange={()=>setScope(o.v)} style={{marginRight:4}}/>
                <div style={{flex:1}}>
                  <div className="ct">{o.l}</div>
                  <div className="cd">{o.d}</div>
                </div>
              </label>
            ))}
          </div>
        </div>


        <button className="btn btn-primary" onClick={doBackup} disabled={busy}>
          <Icon name="download" style={{width:16,height:16}}/> {busy ? 'กำลังสร้างไฟล์สำรอง…' : 'ดาวน์โหลดไฟล์สำรอง (.zip)'}
        </button>
      </div>

      {/* นำเข้าข้อมูลเพื่อกู้คืน */}
      <div className="card card-pad" style={{maxWidth:640, marginTop:18}}>
        <h3 style={{fontSize:15, marginBottom:4}}>นำเข้าข้อมูลเพื่อกู้คืน</h3>
        <div className="faint tiny" style={{marginBottom:14}}>อัปโหลดไฟล์สำรอง (.zip) ที่ส่งออกจากระบบนี้ เพื่อกู้คืนสำนวนและไฟล์แนบ</div>

        {rErr && <div className="notice notice-danger" style={{marginBottom:12}}><Icon name="alert"/><div>{rErr}</div></div>}
        {rResult && <div className="notice notice-ok" style={{marginBottom:12}}><Icon name="checkCircle"/><div>
          กู้คืนสำเร็จ {rResult.imported.length} เรื่อง
          {rResult.skipped.length > 0 && <> · ข้าม {rResult.skipped.length} เรื่อง</>}
          {rResult.errors.length > 0 && <> · ผิดพลาด {rResult.errors.length} เรื่อง</>}
          {rResult.skipped.length > 0 && <div className="tiny faint" style={{marginTop:6}}>ข้าม: {rResult.skipped.join(' · ')}</div>}
          {rResult.errors.length > 0 && <div className="tiny" style={{marginTop:6, color:'var(--danger)'}}>{rResult.errors.join(' · ')}</div>}
        </div></div>}

        <input type="file" accept=".zip" onChange={e=>{ setRFile(e.target.files[0]||null); setRResult(null); setRErr(''); }} style={{marginBottom:12}}/>
        {rFile && <div className="faint sm" style={{marginBottom:12}}><Icon name="file" style={{width:14,height:14}}/> {rFile.name} ({Math.round(rFile.size/1024)} KB)</div>}

        {canAll && <label className="vcenter" style={{gap:8, marginBottom:14, cursor:'pointer'}}>
          <input type="checkbox" checked={rOver} onChange={e=>setROver(e.target.checked)}/>
          <span className="sm">เขียนทับเรื่องที่มีอยู่แล้ว (ถ้าไม่เลือก จะข้ามเรื่องที่ซ้ำ)</span>
        </label>}

        <div className="notice notice-warn" style={{marginBottom:14}}><Icon name="alert"/><div>
          {rOver
            ? <b>โหมดเขียนทับ:</b>
            : 'ค่าเริ่มต้น:'} {rOver
              ? ' เรื่องที่มีเลขซ้ำจะถูกลบและแทนที่ด้วยข้อมูลจากไฟล์สำรอง (ไม่สามารถย้อนกลับได้)'
              : ' เรื่องที่มีเลขซ้ำอยู่แล้วจะถูกข้าม เพิ่มเฉพาะเรื่องใหม่'}
        </div></div>

        {!rConfirm
          ? <button className="btn btn-primary" onClick={()=>{ if(!rFile){setRErr('กรุณาเลือกไฟล์สำรอง (.zip) ก่อน');return;} setRConfirm(true); }} disabled={rBusy}>
              <Icon name="filePlus" style={{width:16,height:16}}/> นำเข้าและกู้คืน
            </button>
          : <div className="vcenter" style={{gap:8}}>
              <span className="sm" style={{fontWeight:600}}>ยืนยันการกู้คืน?</span>
              <button className="btn btn-primary" onClick={doRestore} disabled={rBusy}>{rBusy ? 'กำลังกู้คืน…' : 'ยืนยัน'}</button>
              <button className="btn btn-outline" onClick={()=>setRConfirm(false)} disabled={rBusy}>ยกเลิก</button>
            </div>}
      </div>

      {/* ประวัติการสำรองข้อมูล */}
      <div className="card card-pad" style={{maxWidth:820, marginTop:18}}>
        <h3 style={{fontSize:15, marginBottom:4}}>ประวัติการสำรองข้อมูล</h3>
        <div className="faint tiny" style={{marginBottom:12}}>
          {canAll ? 'บันทึกว่าใครสั่งสำรองข้อมูลเมื่อใด และขอบเขตใด' : 'ประวัติการสำรองข้อมูลของคุณ'}
        </div>
        {log === null
          ? <SkeletonRows rows={4}/>
          : log.length === 0
            ? <div className="faint sm" style={{padding:'12px 0'}}>ยังไม่มีประวัติการสำรองข้อมูล</div>
            : <div style={{overflowX:'auto'}}>
                <table className="tbl" style={{width:'100%', fontSize:13, borderCollapse:'collapse'}}>
                  <thead><tr style={{textAlign:'left', color:'var(--ink-3)'}}>
                    <th style={{padding:'8px 10px'}}>เมื่อ</th>
                    <th style={{padding:'8px 10px'}}>ผู้สั่งสำรอง</th>
                    <th style={{padding:'8px 10px'}}>ขอบเขต</th>
                    <th style={{padding:'8px 10px'}}>ช่วงข้อมูล</th>
                    <th style={{padding:'8px 10px', textAlign:'right'}}>จำนวนเรื่อง</th>
                    <th style={{padding:'8px 10px', textAlign:'right'}}>ขนาด</th>
                  </tr></thead>
                  <tbody>
                    {log.map(r => (
                      <tr key={r.id} style={{borderTop:'1px solid var(--line)'}}>
                        <td style={{padding:'8px 10px', whiteSpace:'nowrap'}}>{fmtWhen(r.created_at)}</td>
                        <td style={{padding:'8px 10px'}}>{r.user_name || ('#'+(r.user_id||'?'))}</td>
                        <td style={{padding:'8px 10px'}}>{SCOPE_LABEL[r.scope] || r.scope}</td>
                        <td style={{padding:'8px 10px', whiteSpace:'nowrap'}}>{thDate(r.date_from)} – {thDate(r.date_to)}</td>
                        <td style={{padding:'8px 10px', textAlign:'right'}} className="tnum">{r.case_count}</td>
                        <td style={{padding:'8px 10px', textAlign:'right'}} className="tnum">{fmtSize(r.size_bytes)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>}
      </div>
    </div>
  );
}

/* ---------------- ส่งออกข้อมูลเพื่อย้ายเครื่องเซิร์ฟเวอร์ (admin) ---------------- */
const mxSize = b => b >= 1073741824 ? (b / 1073741824).toFixed(2) + ' GB' : b >= 1048576 ? (b / 1048576).toFixed(1) + ' MB'
  : b >= 1024 ? Math.round(b / 1024) + ' KB' : b + ' B';

function MigrateExportPage() {
  const [info, setInfo]     = React.useState(null);
  const [err, setErr]       = React.useState('');
  const [pw, setPw]         = React.useState('');
  const [withKey, setWithKey] = React.useState(true);
  const [stage, setStage]   = React.useState('idle');   // idle | auth | preparing | downloading
  const [msg, setMsg]       = React.useState('');
  const [secs, setSecs]     = React.useState(0);
  const frameRef = React.useRef(null);

  const load = () => apiFetch('/api/migrate_export.php').then(setInfo).catch(e => setErr(e.message));
  React.useEffect(() => { load(); }, []);

  /* เตรียมไฟล์อยู่ (dump ฐานข้อมูล) → รอ cookie mx_dl จากเซิร์ฟเวอร์ = เริ่มส่งไฟล์แล้ว */
  React.useEffect(() => {
    if (stage !== 'preparing') return;
    const t0 = Date.now(); setSecs(0);
    const iv = setInterval(() => {
      setSecs(Math.floor((Date.now() - t0) / 1000));
      if (/(?:^|;\s*)mx_dl=/.test(document.cookie)) {
        document.cookie = 'mx_dl=; Max-Age=0; path=/';
        setStage('downloading'); load();
      }
      /* iframe ได้หน้า JSON กลับมา = เกิดข้อผิดพลาด */
      try {
        const d = frameRef.current && frameRef.current.contentDocument;
        const txt = d && d.body && d.body.innerText;
        if (txt && txt.trim().startsWith('{')) {
          const j = JSON.parse(txt); setErr(j.error || 'ส่งออกไม่สำเร็จ'); setStage('idle');
          d.body.innerHTML = '';
        }
      } catch (e) {}
    }, 400);
    return () => clearInterval(iv);
  }, [stage]);

  const start = async () => {
    setErr(''); setMsg('');
    if (!pw) { setErr('กรุณากรอกรหัสผ่าน admin เพื่อยืนยัน'); return; }
    setStage('auth');
    try {
      const r = await apiFetch('/api/migrate_export.php', { method: 'POST', body: JSON.stringify({ password: pw, include_key: withKey }) });
      setPw('');
      document.cookie = 'mx_dl=; Max-Age=0; path=/';
      setStage('preparing');
      frameRef.current.src = (window.__APP_BASE__ || '') + '/api/migrate_export.php?token=' + encodeURIComponent(r.token);
    } catch (e) { setErr(e.message); setStage('idle'); }
  };

  if (!info && !err) return <div className="card card-pad" style={{maxWidth:760}}><SkeletonRows rows={5}/></div>;
  const total = info ? info.database.bytes + info.uploads.bytes : 0;
  const busy = stage === 'auth' || stage === 'preparing';

  return (
    <div className="fade-in">
      <PageHead title="ย้ายเครื่องเซิร์ฟเวอร์" sub="ส่งออกข้อมูลทั้งระบบเป็นไฟล์ .zip บนเครื่องเดิม แล้วนำเข้าบนเครื่องใหม่"/>
      <iframe ref={frameRef} title="download" style={{display:'none'}}/>
      <div className="card card-pad" style={{maxWidth:760}}>
        <div className="vcenter" style={{gap:8,marginBottom:12}}>
          <Icon name="send" style={{width:18,height:18,color:'var(--maroon)'}}/>
          <h3 style={{fontSize:15,margin:0}}>ส่งออกข้อมูลเพื่อย้ายระบบ</h3>
        </div>

        {info && <table className="tbl" style={{marginBottom:12}}><tbody>
          <tr><td className="muted" style={{width:200}}>ฐานข้อมูล</td>
            <td className="tnum">{info.database.name} · {info.database.tables} ตาราง · ~{info.database.rows.toLocaleString()} แถว · {mxSize(info.database.bytes)}
              <div className="tiny faint">{info.database.server}</div></td></tr>
          <tr><td className="muted">ไฟล์อัปโหลด (uploads/)</td><td className="tnum">{info.uploads.files.toLocaleString()} ไฟล์ · {mxSize(info.uploads.bytes)}</td></tr>
          <tr><td className="muted">คีย์เข้ารหัส</td><td>{info.has_key ? <code>config/ai_secret.key</code> : <span className="faint">ยังไม่มี (ยังไม่เคยตั้งค่า AI / ลายเซ็น)</span>}
            {info.vault_keys > 0 && <div className="tiny muted">กุญแจไฟล์ชั้นความลับ {info.vault_keys} ชุด — ใส่ในไฟล์ย้ายระบบเสมอ เพราะถ้าขาดจะเปิดไฟล์ลับไม่ได้</div>}</td></tr>
          <tr><td className="muted">ขนาดไฟล์โดยประมาณ</td><td className="tnum"><b>≤ {mxSize(total)}</b> <span className="tiny faint">(ฐานข้อมูลถูกบีบอัดใน zip)</span></td></tr>
        </tbody></table>}

        <div className="notice notice-warn" style={{marginBottom:12}}>
          <Icon name="alert"/>
          <div className="sm">ไฟล์นี้มี<b>ข้อมูลทั้งหมดของระบบ</b> — ข้อมูลส่วนบุคคล ไฟล์แนบ รหัสผ่านที่เข้ารหัสแล้ว และคีย์เข้ารหัส
            เก็บไว้ในที่ปลอดภัยและลบทิ้งเมื่อย้ายเสร็จ (PDPA) · การส่งออกถูกบันทึกในบันทึกการใช้งาน</div>
        </div>

        {info && info.has_key && (
          <label className="vcenter sm" style={{gap:8,marginBottom:12,cursor:'pointer'}}>
            <input type="checkbox" checked={withKey} disabled={busy} onChange={e => setWithKey(e.target.checked)}/>
            รวมคีย์เข้ารหัส (config/ai_secret.key) — จำเป็นเพื่อให้ API key ของผู้ช่วย AI และภาพลายเซ็นเดิมใช้งานได้บนเครื่องใหม่
          </label>
        )}

        <div className="field" style={{maxWidth:360}}>
          <label>ยืนยันรหัสผ่าน admin</label>
          <input className="input" type="password" autoComplete="current-password" value={pw} disabled={busy}
            onChange={e => setPw(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') start(); }}/>
        </div>

        {err && <div className="notice notice-err" style={{margin:'12px 0'}}><Icon name="alert"/><div>{err}</div></div>}

        {(stage === 'preparing' || stage === 'downloading') && (
          <div className={"mx-status" + (stage === 'downloading' ? ' mx-done' : '')}>
            <span className="mx-box">
              <Icon name={stage === 'downloading' ? 'download' : 'database'} style={{width:20,height:20}}/>
            </span>
            <div style={{flex:1,minWidth:0}}>
              <b className="sm">{stage === 'preparing' ? 'กำลังเตรียมไฟล์ — ส่งออกฐานข้อมูล… (' + secs + ' วินาที)' : 'เริ่มดาวน์โหลดแล้ว'}</b>
              <div className="tiny muted">{stage === 'preparing'
                ? 'เมื่อเตรียมเสร็จ เบราว์เซอร์จะเริ่มดาวน์โหลดอัตโนมัติ — อย่าปิดหน้านี้'
                : 'ดูความคืบหน้าในแถบดาวน์โหลดของเบราว์เซอร์ · ขนาดประมาณ ' + mxSize(total) + ' · เมื่อเสร็จให้ทำตาม README-ย้ายระบบ.txt ในไฟล์ zip'}</div>
              {stage === 'preparing' && <div className="mx-bar"><i/></div>}
            </div>
            {stage === 'downloading' && <button className="btn btn-ghost btn-sm" onClick={() => setStage('idle')}>ปิด</button>}
          </div>
        )}

        <div className="vcenter" style={{justifyContent:'flex-end',marginTop:12}}>
          <button className="btn btn-primary" disabled={busy || !info} onClick={start}>
            <Icon name="download" className={busy ? 'su-rotating' : ''} style={{width:15,height:15}}/>
            {stage === 'auth' ? ' กำลังตรวจรหัสผ่าน…' : stage === 'preparing' ? ' กำลังเตรียมไฟล์…' : ' ส่งออกเป็น .zip'}
          </button>
        </div>

        <details style={{marginTop:14}}>
          <summary className="sm" style={{cursor:'pointer',fontWeight:600}}>ขั้นตอนติดตั้งบนเครื่องใหม่</summary>
          <ol className="sm" style={{margin:'8px 0 0 18px',padding:0,lineHeight:1.8}}>
            <li>ติดตั้ง PHP 8+, MariaDB 10+, git แล้ว <code>git clone</code> โค้ดของระบบ</li>
            <li>เปิด <code>install.php</code> บนเครื่องใหม่ ตั้งค่าการเชื่อมต่อฐานข้อมูลให้เสร็จ</li>
            <li>เข้าสู่ระบบด้วย admin ของเครื่องใหม่ → เมนูนี้ → <b>นำเข้าข้อมูลจากเครื่องเดิม</b> (ด้านล่าง) แล้วเลือกไฟล์ .zip<br/><span className="tiny faint">หรือทำเอง: <code>mysql -u &lt;user&gt; -p &lt;ฐานข้อมูล&gt; &lt; database.sql</code> แล้วคัดลอก <code>uploads/</code> และ <code>config/ai_secret.key</code></span></li>
            <li>ให้บัญชีเว็บเป็นเจ้าของไฟล์ (<code>chown -R www-data:www-data …</code>) แล้วเข้าสู่ระบบด้วยบัญชีเดิม</li>
          </ol>
        </details>
      </div>

      <MigrateImportCard/>

      {info && info.history.length > 0 && (
        <div className="card card-pad" style={{maxWidth:760,marginTop:16}}>
          <h3 style={{fontSize:15,margin:'0 0 10px'}}>ประวัติการส่งออก</h3>
          <div className="table-wrap"><table className="tbl">
            <thead><tr><th style={{width:160}}>เวลา</th><th style={{width:150}}>ผู้ส่งออก</th><th>รายละเอียด</th></tr></thead>
            <tbody>{info.history.map((h, i) => (
              <tr key={i}><td className="tnum sm">{suDate(String(h.created_at).replace(' ', 'T'))}</td>
                <td className="sm">{h.display_name || '—'}</td><td className="sm">{h.detail}</td></tr>
            ))}</tbody>
          </table></div>
        </div>
      )}
    </div>
  );
}

/* ---------------- นำเข้าไฟล์ย้ายระบบ (บนเครื่องใหม่) ---------------- */
async function mxCall(action, body, raw) {
  const res = await fetch((window.__APP_BASE__ || '') + '/api/migrate_import.php' + (action ? '?action=' + action : ''), {
    method: action ? 'POST' : 'GET', credentials: 'same-origin',
    headers: { 'Content-Type': raw ? 'application/octet-stream' : 'application/json' },
    body: raw || (action ? JSON.stringify(body || {}) : undefined),
  });
  const j = await res.json().catch(() => ({ error: res.status === 413 ? 'ก้อนข้อมูลใหญ่เกินที่เซิร์ฟเวอร์รับ' : 'เซิร์ฟเวอร์ตอบกลับไม่ถูกต้อง (HTTP ' + res.status + ')' }));
  if (!res.ok || j.error) { const e = new Error(j.error || res.statusText); Object.assign(e, { status: res.status, data: j }); throw e; }
  return j;
}

const MX_STEPS = [
  { key: 'backup',  ic: 'shieldCheck', l: 'สำรองฐานข้อมูลปัจจุบันไว้ก่อน' },
  { key: 'extract', ic: 'layers',      l: 'แตกไฟล์ฐานข้อมูลจาก zip' },
  { key: 'db',      ic: 'database',    l: 'นำเข้าฐานข้อมูล' },
  { key: 'files',   ic: 'paperclip',   l: 'คัดลอกไฟล์แนบและคีย์เข้ารหัส' },
  { key: 'finish',  ic: 'checkCircle', l: 'ปรับโครงสร้างฐานข้อมูลและเก็บกวาด' },
];

function MxImportOverlay({ step, sub, failed, error, done, result, elapsed, onRetry, onAbort, onLogin }) {
  const cur = MX_STEPS[Math.min(step, MX_STEPS.length - 1)];
  const pct = done ? 100 : Math.round(((step + (sub ? sub.frac : 0)) / MX_STEPS.length) * 100);
  const state = failed ? 'fail' : done ? 'done' : 'run';
  return (
    <div className="su-overlay" role="dialog" aria-modal="true" aria-live="polite">
      <div className={"su-panel su-" + state}>
        <div className="su-hero">
          <div className="su-orbit">
            <span className="su-ring"/>
            <span className="su-dot su-dot-a"/><span className="su-dot su-dot-b"/><span className="su-dot su-dot-c"/>
            <div className="su-core" key={state + step}>
              <Icon name={failed ? 'x' : done ? 'check' : cur.ic} style={{width:34,height:34}}/>
            </div>
          </div>
          <h3 style={{margin:'18px 0 4px',fontSize:18}}>{failed ? 'นำเข้าไม่สำเร็จ' : done ? 'ย้ายข้อมูลเรียบร้อย' : 'กำลังนำเข้าข้อมูล…'}</h3>
          <div className="muted sm">
            {failed ? 'หยุดที่ขั้นตอน “' + cur.l + '”'
              : done ? 'ข้อมูลจากเครื่องเดิมพร้อมใช้งานแล้ว'
              : cur.l + (sub && sub.text ? ' · ' + sub.text : '') + ' · ' + elapsed + ' วินาที'}
          </div>
        </div>

        <div className="su-bar"><div className={"su-bar-fill" + (state === 'run' ? ' su-striped' : '')} style={{width: Math.max(pct, 3) + '%'}}/></div>
        <div className="vcenter between tiny faint tnum" style={{marginTop:4}}>
          <span>{done ? 'เสร็จสิ้น' : 'ขั้นตอน ' + (Math.min(step, MX_STEPS.length - 1) + 1) + ' / ' + MX_STEPS.length}</span><span>{pct}%</span>
        </div>

        <ol className="su-steps">
          {MX_STEPS.map((s, i) => {
            const st = done || i < step ? 'ok' : i === step ? (failed ? 'err' : 'active') : 'wait';
            return (
              <li key={s.key} className={"su-step su-step-" + st}>
                <span className="su-step-ic">
                  {st === 'ok' ? <Icon name="check" style={{width:14,height:14}}/>
                    : st === 'err' ? <Icon name="x" style={{width:14,height:14}}/>
                    : st === 'active' ? <span className="su-spin"/> : <span className="su-wait"/>}
                </span>
                <span style={{flex:1}}>{s.l}</span>
                {st === 'active' && sub && sub.text && <span className="tiny tnum muted">{sub.text}</span>}
              </li>
            );
          })}
        </ol>

        {done && result && (
          <div className="notice notice-ok su-pop" style={{marginTop:12}}>
            <Icon name="checkCircle"/>
            <div className="sm">บัญชีผู้ใช้เปลี่ยนเป็นของเครื่องเดิมแล้ว — <b>กรุณาเข้าสู่ระบบด้วยชื่อผู้ใช้/รหัสผ่านจากเครื่องเดิม</b>
              <div className="tiny" style={{marginTop:4}}>ข้อมูลเดิมของเครื่องนี้สำรองไว้ที่ <code>{result.backup}</code></div>
              {result.skipped && result.skipped.length > 0 && <div className="tiny" style={{marginTop:4}}>ข้ามไฟล์ {result.skipped.length} รายการ (ชื่อไม่ปลอดภัย/.htaccess)</div>}
            </div>
          </div>
        )}
        {failed && error && (
          <div className="notice notice-err" style={{marginTop:12}}>
            <Icon name="alert"/>
            <div style={{minWidth:0}}>
              <b style={{wordBreak:'break-word'}}>{error.message}</b>
              {error.backup && <div className="sm" style={{marginTop:4}}>ข้อมูลเดิมของเครื่องนี้สำรองไว้ที่ <code>{error.backup}</code>
                — กู้คืนได้ด้วย <code>gunzip -c {error.backup.split('/').pop()} | mysql -u &lt;user&gt; -p &lt;ฐานข้อมูล&gt;</code></div>}
              <div className="tiny" style={{marginTop:4}}>กด “ลองอีกครั้ง” เพื่อทำต่อจากจุดที่ค้าง (ไม่เริ่มใหม่ทั้งหมด)</div>
            </div>
          </div>
        )}

        {!done && !failed && <div className="tiny faint" style={{marginTop:14,textAlign:'center'}}>กรุณาอย่าปิดหรือรีเฟรชหน้านี้จนกว่าจะเสร็จ</div>}
        {(failed || done) && (
          <div className="vcenter" style={{justifyContent:'flex-end',gap:8,marginTop:14}}>
            {failed && <button className="btn btn-ghost" onClick={onAbort}>ยกเลิกงาน</button>}
            {failed && <button className="btn btn-primary" onClick={onRetry}><Icon name="refresh" style={{width:15,height:15}}/> ลองอีกครั้ง</button>}
            {done && <button className="btn btn-primary" onClick={onLogin}><Icon name="lock" style={{width:15,height:15}}/> ไปหน้าเข้าสู่ระบบ</button>}
          </div>
        )}
      </div>
    </div>
  );
}

function MigrateImportCard() {
  const [env, setEnv]       = React.useState(null);
  const [file, setFile]     = React.useState(null);
  const [up, setUp]         = React.useState(null);     // {sent, size, speed}
  const [uploading, setUploading] = React.useState(false);
  const [info, setInfo]     = React.useState(null);     // ผลตรวจไฟล์
  const [err, setErr]       = React.useState('');
  const [pw, setPw]         = React.useState('');
  const [confirmTxt, setConfirmTxt] = React.useState('');
  const [run, setRun]       = React.useState(null);
  const [elapsed, setElapsed] = React.useState(0);
  const stopRef  = React.useRef(false);
  const tokenRef = React.useRef(null);
  const fileRef  = React.useRef(null);

  React.useEffect(() => { mxCall().then(setEnv).catch(e => setErr(e.message)); return () => { stopRef.current = true; }; }, []);

  const running = run && !run.failed && !run.done;
  React.useEffect(() => {
    if (!running && !uploading) return;
    const t0 = Date.now(); setElapsed(0);
    const iv = setInterval(() => setElapsed(Math.floor((Date.now() - t0) / 1000)), 500);
    const warn = e => { e.preventDefault(); e.returnValue = ''; };
    window.addEventListener('beforeunload', warn);
    return () => { clearInterval(iv); window.removeEventListener('beforeunload', warn); };
  }, [running, uploading]);

  /* อัปโหลดเป็นก้อน — ก้อนใหญ่เกิน (413) จะลดขนาดลงครึ่งหนึ่งแล้วลองใหม่ · ขัดข้องชั่วคราวลองซ้ำ 3 ครั้ง */
  const upload = async () => {
    if (!file) return;
    setErr(''); setInfo(null); setUploading(true); stopRef.current = false;
    try {
      const init = await mxCall('upload_init', { name: file.name, size: file.size });
      let size = init.chunk_size, off = 0, fails = 0;
      const t0 = Date.now();
      while (off < file.size) {
        if (stopRef.current) throw new Error('ยกเลิกการอัปโหลดแล้ว');
        try {
          const r = await mxCall('chunk&offset=' + off, null, file.slice(off, off + size));
          off = r.received; fails = 0;
        } catch (e) {
          if (e.status === 413 && size > 128 * 1024) { size = Math.floor(size / 2); continue; }
          if (e.status === 409 && e.data && typeof e.data.received === 'number') { off = e.data.received; continue; }
          if (++fails > 3) throw e;
          await new Promise(r => setTimeout(r, 1500 * fails));
          continue;
        }
        const sec = Math.max(0.5, (Date.now() - t0) / 1000);
        setUp({ sent: off, size: file.size, speed: off / sec });
      }
      setInfo(await mxCall('inspect'));
    } catch (e) { setErr(e.message); }
    setUploading(false);
  };

  const cancelUpload = async () => {
    stopRef.current = true;
    await mxCall('cancel').catch(() => {});
    setFile(null); setUp(null); setInfo(null); setUploading(false);
    if (fileRef.current) fileRef.current.value = '';
  };

  const ACTIONS = ['backup', 'extract', 'db', 'files', 'finish'];
  const runFrom = async (startStep) => {
    const r = { step: startStep, sub: null, failed: false, error: null, done: false, result: null };
    const set = () => setRun({ ...r });
    set();
    try {
      for (let s = startStep; s < ACTIONS.length; s++) {
        r.step = s; r.sub = null; set();
        const a = ACTIONS[s];
        if (a === 'db' || a === 'files') {
          for (;;) {
            const x = await mxCall(a, { token: tokenRef.current });
            r.sub = a === 'db'
              ? { frac: x.size ? x.offset / x.size : 1, text: Math.round((x.size ? x.offset / x.size : 1) * 100) + '%' }
              : { frac: x.total ? x.index / x.total : 1, text: x.index.toLocaleString() + ' / ' + x.total.toLocaleString() + ' ไฟล์' };
            set();
            if (x.done) break;
          }
        } else {
          const x = await mxCall(a, { token: tokenRef.current });
          if (a === 'finish') r.result = x;
          await new Promise(res => setTimeout(res, 300));
        }
      }
      r.done = true; r.sub = null; set();
    } catch (e) {
      r.failed = true; r.error = { message: e.message, backup: e.data && e.data.backup }; set();
    }
  };

  const begin = async () => {
    setErr('');
    if (confirmTxt.trim() !== 'ยืนยัน') { setErr('กรุณาพิมพ์คำว่า “ยืนยัน”'); return; }
    if (!confirm('ข้อมูลทั้งหมดในเครื่องนี้ (ผู้ใช้ สำนวน ไฟล์แนบ การตั้งค่า) จะถูกแทนที่ด้วยข้อมูลจากไฟล์นี้\n\nระบบจะสำรองข้อมูลปัจจุบันไว้ก่อน · ดำเนินการต่อ?')) return;
    try {
      const b = await mxCall('begin', { password: pw, confirm: confirmTxt });
      tokenRef.current = b.token; setPw(''); setConfirmTxt('');
      window.__SESSION_REVOKED__ = true;   // ระหว่างนำเข้า ตารางเซสชันถูกแทนที่ — ไม่ให้หน้าอื่นเด้งออกจากระบบกลางทาง
      runFrom(0);
    } catch (e) { setErr(e.message); }
  };

  const abort = async () => {
    if (!confirm('ยกเลิกงานนำเข้านี้? ข้อมูลที่นำเข้าไปแล้วบางส่วนจะยังอยู่ — ใช้ไฟล์สำรองหากต้องการย้อนกลับ')) return;
    await mxCall('abort', { token: tokenRef.current }).catch(() => {});
    window.location.reload();
  };

  const m = info && info.manifest;
  const pct = up ? Math.floor(up.sent / up.size * 100) : 0;
  return (
    <>
      {run && <MxImportOverlay {...run} elapsed={elapsed} onRetry={() => runFrom(run.step)} onAbort={abort}
        onLogin={() => window.location.reload()}/>}
      <div className="card card-pad" style={{maxWidth:760,marginTop:16}}>
        <div className="vcenter" style={{gap:8,marginBottom:12}}>
          <Icon name="upload" style={{width:18,height:18,color:'var(--maroon)'}}/>
          <h3 style={{fontSize:15,margin:0}}>นำเข้าข้อมูลจากเครื่องเดิม</h3>
        </div>
        <div className="sm muted" style={{marginBottom:12}}>
          ใช้บนเครื่องใหม่ที่ติดตั้งระบบเสร็จแล้ว (ผ่าน install.php) — เลือกไฟล์ .zip ที่ส่งออกจากเครื่องเดิม
          {env && env.disk_free ? <span className="faint"> · พื้นที่ว่างบนดิสก์ {mxSize(env.disk_free)}</span> : null}
        </div>
        {env && env.job_active && (
          <div className="notice notice-warn" style={{marginBottom:12}}><Icon name="alert"/>
            <div className="sm">มีงานนำเข้าที่ยังไม่เสร็จค้างอยู่ (หมดอายุใน 2 ชั่วโมงหลังเริ่ม)</div></div>
        )}

        {!info && (
          <div className="vcenter" style={{gap:8,flexWrap:'wrap'}}>
            <input ref={fileRef} type="file" accept=".zip,application/zip" disabled={uploading}
              onChange={e => { setFile(e.target.files[0] || null); setUp(null); setErr(''); }}/>
            <button className="btn btn-primary" disabled={!file || uploading} onClick={upload}>
              <Icon name="upload" style={{width:15,height:15}}/> {uploading ? 'กำลังอัปโหลด…' : 'อัปโหลดและตรวจไฟล์'}
            </button>
            {uploading && <button className="btn btn-ghost" onClick={cancelUpload}>ยกเลิก</button>}
          </div>
        )}

        {up && !info && (
          <div className="mx-status" style={{display:'block'}}>
            <div className="vcenter between sm" style={{marginBottom:6}}>
              <b>{pct < 100 ? 'กำลังอัปโหลด ' + file.name : 'อัปโหลดครบแล้ว — กำลังตรวจไฟล์…'}</b>
              <span className="tnum">{pct}%</span>
            </div>
            <div className="su-bar" style={{marginTop:0}}><div className={"su-bar-fill" + (uploading ? ' su-striped' : '')} style={{width: Math.max(pct, 2) + '%'}}/></div>
            <div className="tiny faint tnum" style={{marginTop:4}}>{mxSize(up.sent)} / {mxSize(up.size)} · {mxSize(Math.round(up.speed))}/วินาที
              {up.speed > 0 && pct < 100 && ' · เหลือประมาณ ' + Math.ceil((up.size - up.sent) / up.speed) + ' วินาที'}</div>
          </div>
        )}

        {err && <div className="notice notice-err" style={{margin:'12px 0'}}><Icon name="alert"/><div>{err}</div></div>}

        {info && (
          <div className="fade-in">
            <table className="tbl" style={{marginBottom:12}}><tbody>
              <tr><td className="muted" style={{width:200}}>ไฟล์</td><td className="sm" style={{wordBreak:'break-all'}}>{file ? file.name : '—'} <span className="badge badge-ok su-pop" style={{marginLeft:6}}>ตรวจแล้ว ถูกต้อง</span></td></tr>
              <tr><td className="muted">ส่งออกจาก</td><td className="sm">{m.source_host || '—'} · {suDate(m.exported_at)} · {m.exported_by || '—'}</td></tr>
              <tr><td className="muted">ฐานข้อมูล</td><td className="tnum sm">{m.database.tables} ตาราง · {Number(m.database.rows).toLocaleString()} แถว · SQL {mxSize(info.sql_bytes)}</td></tr>
              <tr><td className="muted">ไฟล์แนบ</td><td className="tnum sm">{info.files.toLocaleString()} ไฟล์ · {mxSize(info.file_bytes)}</td></tr>
              <tr><td className="muted">คีย์เข้ารหัส</td><td className="sm">{info.has_key ? 'มี (จะติดตั้งให้ — คีย์เดิมของเครื่องนี้ถ้ามีจะถูกเก็บเป็น .bak)' : <span className="faint">ไม่มีในไฟล์ — ต้องตั้งค่า AI / ลายเซ็นใหม่</span>}</td></tr>
              {m.git_commit && <tr><td className="muted">เวอร์ชันโค้ดต้นทาง</td><td className="tnum sm"><code>{String(m.git_commit).slice(0, 7)}</code> <span className="tiny faint">— ถ้าเครื่องนี้ใหม่กว่า ระบบจะปรับโครงสร้างฐานข้อมูลให้หลังนำเข้า</span></td></tr>}
            </tbody></table>

            <div className="notice notice-err" style={{marginBottom:12}}>
              <Icon name="alert"/>
              <div className="sm"><b>ข้อมูลทั้งหมดในเครื่องนี้จะถูกแทนที่</b> — ผู้ใช้ สำนวน ไฟล์แนบ และการตั้งค่า จะเป็นของเครื่องเดิมทั้งหมด
                ระบบจะสำรองฐานข้อมูลปัจจุบันไว้ใน <code>data/migrate/</code> ก่อน · หลังนำเข้าต้องเข้าสู่ระบบใหม่ด้วยบัญชีของเครื่องเดิม</div>
            </div>
            <div className="vcenter" style={{gap:12,flexWrap:'wrap',alignItems:'flex-end'}}>
              <div className="field" style={{margin:0,flex:'1 1 200px'}}>
                <label>รหัสผ่าน admin (ของเครื่องนี้)</label>
                <input className="input" type="password" autoComplete="current-password" value={pw} onChange={e => setPw(e.target.value)}/>
              </div>
              <div className="field" style={{margin:0,flex:'1 1 200px'}}>
                <label>พิมพ์คำว่า <b>ยืนยัน</b></label>
                <input className="input" value={confirmTxt} onChange={e => setConfirmTxt(e.target.value)}
                  onKeyDown={e => { if (e.key === 'Enter') begin(); }}/>
              </div>
            </div>
            <div className="vcenter" style={{justifyContent:'flex-end',gap:8,marginTop:12}}>
              <button className="btn btn-ghost" onClick={cancelUpload}>ยกเลิก / เลือกไฟล์ใหม่</button>
              <button className="btn btn-primary" disabled={!pw || confirmTxt.trim() !== 'ยืนยัน'} onClick={begin}>
                <Icon name="database" style={{width:15,height:15}}/> นำเข้าและแทนที่ข้อมูล
              </button>
            </div>
          </div>
        )}
      </div>
    </>
  );
}

Object.assign(window, { RoleLabelsPage, SystemSettingsPage, TestDataPage, BackupPage, MigrateExportPage, MigrateImportCard, UploadLimitNotice });
