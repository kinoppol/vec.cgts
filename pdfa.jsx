/* ============================================================
   pdfa.jsx — ส่งออก PDF ตามมาตรฐาน PDF/A-3b (ISO 19005-3) ในเบราว์เซอร์
   ใช้ร่วมกัน 2 ส่วน:
   - หนังสือที่ลงนาม (signature.jsx): pdfaPrepare → ประทับกล่องลงนาม → pdfaFinalize
       · ไฟล์ต้นทางที่แก้ให้เข้าเกณฑ์ได้ → คงข้อความ/เวกเตอร์เดิม (mode 'keep')
       · ไฟล์ที่แก้ไม่ได้ (เช่น ไม่ฝังฟอนต์ ใช้สี CMYK) → แปลงแต่ละหน้าเป็นภาพ 200 dpi (mode 'image')
   - ศูนย์รายงาน (app.jsx): pdfaFromHtml — จัดหน้า HTML ใน iframe แล้วเขียนเป็นข้อความจริง ฝังฟอนต์ Sarabun
   pdfaPrepare ตรวจเฉพาะข้อกำหนดที่พบบ่อย ไม่ใช่ตัวตรวจ PDF/A เต็มรูปแบบ (ใช้ veraPDF ถ้าต้องการรับรองไฟล์)
   ============================================================ */

const PDFA_FONTKIT = { src: 'https://unpkg.com/@pdf-lib/fontkit@1.1.1/dist/fontkit.umd.min.js',
                       sri: 'sha384-2p6U+1mmqF10USehFeRiyG2ESG9FwIqN+jxULn5w9jjQIihSn9Pt13dVCn/Hawjn' };
const PDFA_FONTS = {
  regular: { src: 'https://unpkg.com/@expo-google-fonts/sarabun@0.4.1/400Regular/Sarabun_400Regular.ttf',
             sri: 'sha384-+DiSGrtd7FS8hSPGfm3Ooz5HcDhXh9bOm9h3E/+fukpI3hZcqImELrDcMpdDj9vB' },
  bold:    { src: 'https://unpkg.com/@expo-google-fonts/sarabun@0.4.1/700Bold/Sarabun_700Bold.ttf',
             sri: 'sha384-wHL0myoShdCN8CICB/O7eGQN7O2k5a46JGMBq572Ccz4uvYQrTvoG/ZLUkmeQ0rU' },
};
const PDFA_PRODUCER = 'CGTS PDF/A-3 (pdf-lib)';
const PDFA_RASTER_DPI = 200;

/* ───────────── โปรไฟล์สี sRGB (ICC v2 matrix/TRC) สำหรับ OutputIntent ───────────── */
let _pdfaIcc = null;
function pdfaSrgbIcc() {
  if (_pdfaIcc) return _pdfaIcc;
  const s15 = (v) => Math.round(v * 65536);
  const ascii = (s) => Array.from(s, ch => ch.charCodeAt(0));
  const u32 = (v) => [(v >>> 24) & 255, (v >>> 16) & 255, (v >>> 8) & 255, v & 255];
  const xyz = (x, y, z) => [...ascii('XYZ '), 0, 0, 0, 0, ...u32(s15(x)), ...u32(s15(y)), ...u32(s15(z))];
  const name = 'sRGB IEC61966-2.1';
  const desc = [...ascii('desc'), 0, 0, 0, 0, ...u32(name.length + 1), ...ascii(name), 0, ...new Array(4 + 4 + 2 + 1 + 67).fill(0)];
  const cprt = [...ascii('text'), 0, 0, 0, 0, ...ascii('Public Domain'), 0];
  const N = 1024;
  const trc = [...ascii('curv'), 0, 0, 0, 0, ...u32(N)];
  for (let i = 0; i < N; i++) {
    const c = i / (N - 1);
    const v = Math.round((c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4)) * 65535);
    trc.push(v >> 8, v & 255);
  }
  const blocks = [desc, cprt, xyz(0.9642, 1, 0.8249), xyz(0.4361, 0.2225, 0.0139), xyz(0.3851, 0.7169, 0.0971), xyz(0.1431, 0.0606, 0.7141), trc];
  const tags = [['desc', 0], ['cprt', 1], ['wtpt', 2], ['rXYZ', 3], ['gXYZ', 4], ['bXYZ', 5], ['rTRC', 6], ['gTRC', 6], ['bTRC', 6]];
  let pos = 128 + 4 + tags.length * 12;
  const at = blocks.map(b => { const p = pos; pos += Math.ceil(b.length / 4) * 4; return p; });
  const out = new Uint8Array(pos);
  out.set(u32(pos), 0);
  out.set([2, 0x10, 0, 0], 8);
  out.set(ascii('mntrRGB XYZ '), 12);
  out.set([0x07, 0xEA, 0, 1, 0, 1, 0, 0, 0, 0, 0, 0], 24);
  out.set(ascii('acsp'), 36);
  out.set([...u32(s15(0.9642)), ...u32(s15(1)), ...u32(s15(0.8249))], 68);
  out.set(u32(tags.length), 128);
  tags.forEach(([t, b], i) => out.set([...ascii(t), ...u32(at[b]), ...u32(blocks[b].length)], 132 + i * 12));
  blocks.forEach((b, i) => out.set(b, at[i]));
  return (_pdfaIcc = out);
}

/* ───────────── เขียน XMP + OutputIntent + ID (เรียกเป็นขั้นสุดท้ายก่อน save) ───────────── */
function pdfaFinalize(pdf, PDFLib, { title, author } = {}) {
  const { PDFName, PDFHexString } = PDFLib;
  const ctx = pdf.context;
  // ตัดอักขระควบคุมที่ XML ไม่รองรับ
  const clean = (s) => String(s || '').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]/g, '').trim();
  const safe = (fn) => { try { return fn(); } catch (e) { return undefined; } };
  const now = new Date(); now.setMilliseconds(0);
  let created = safe(() => pdf.getCreationDate());
  if (!(created instanceof Date) || isNaN(created)) created = now;
  const t = clean(title) || clean(safe(() => pdf.getTitle())) || 'เอกสาร';
  const a = clean(author) || clean(safe(() => pdf.getAuthor()));
  const tool = clean(safe(() => pdf.getCreator())) || 'CGTS';
  // เขียน Info ใหม่ทั้งชุดให้ตรงกับ XMP
  ctx.trailerInfo.Info = ctx.register(ctx.obj({}));
  pdf.setTitle(t); if (a) pdf.setAuthor(a);
  pdf.setCreator(tool); pdf.setProducer(PDFA_PRODUCER);
  pdf.setCreationDate(created); pdf.setModificationDate(now);

  const x = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const iso = (d) => d.toISOString().replace(/\.\d{3}Z$/, 'Z');
  const xmp = `<?xpacket begin="﻿" id="W5M0MpCehiHzreSzNTczkc9d"?>
<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">
<rdf:Description rdf:about="" xmlns:pdfaid="http://www.aiim.org/pdfa/ns/id/"><pdfaid:part>3</pdfaid:part><pdfaid:conformance>B</pdfaid:conformance></rdf:Description>
<rdf:Description rdf:about="" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:format>application/pdf</dc:format><dc:title><rdf:Alt><rdf:li xml:lang="x-default">${x(t)}</rdf:li></rdf:Alt></dc:title>${a ? `<dc:creator><rdf:Seq><rdf:li>${x(a)}</rdf:li></rdf:Seq></dc:creator>` : ''}</rdf:Description>
<rdf:Description rdf:about="" xmlns:xmp="http://ns.adobe.com/xap/1.0/"><xmp:CreatorTool>${x(tool)}</xmp:CreatorTool><xmp:CreateDate>${iso(created)}</xmp:CreateDate><xmp:ModifyDate>${iso(now)}</xmp:ModifyDate></rdf:Description>
<rdf:Description rdf:about="" xmlns:pdf="http://ns.adobe.com/pdf/1.3/"><pdf:Producer>${x(PDFA_PRODUCER)}</pdf:Producer></rdf:Description>
</rdf:RDF></x:xmpmeta>
${(' '.repeat(99) + '\n').repeat(10)}<?xpacket end="w"?>`;
  const meta = ctx.stream(new TextEncoder().encode(xmp), { Type: 'Metadata', Subtype: 'XML' });   // ต้องไม่บีบอัด
  pdf.catalog.set(PDFName.of('Metadata'), ctx.register(meta));

  const icc = ctx.register(ctx.flateStream(pdfaSrgbIcc(), { N: 3 }));
  const label = PDFHexString.fromText('sRGB IEC61966-2.1');
  pdf.catalog.set(PDFName.of('OutputIntents'), ctx.obj([ctx.obj({
    Type: 'OutputIntent', S: 'GTS_PDFA1', OutputConditionIdentifier: label, Info: label, DestOutputProfile: icc })]));
  const id = Array.from(crypto.getRandomValues(new Uint8Array(16)), b => b.toString(16).padStart(2, '0')).join('');
  ctx.trailerInfo.ID = ctx.obj([PDFHexString.of(id), PDFHexString.of(id)]);
}

/* ───────────── อ่านคำสั่งใน content stream ───────────── */
const PDFA_OPS = new Set(('b B b* B* BDC BI BMC BT BX c cm CS cs d d0 d1 Do DP EI EMC ET EX f F f* G g gs h i ID j J K k l m M MP n ' +
  'q Q re RG rg ri s S SC sc SCN scn sh T* Tc Td TD Tf Tj TJ TL Tm Tr Ts Tw Tz v w W W* y \' "').split(' '));

/** เรียก onOp(op, args) ต่อคำสั่ง — args: ตัวเลข, {n:ชื่อ}, {s:ไบต์ของสตริง}, {a:อาร์เรย์} */
function pdfaParseContent(b, onOp) {
  const ws = (c) => c === 0 || c === 9 || c === 10 || c === 12 || c === 13 || c === 32;
  const delim = (c) => c === 40 || c === 41 || c === 60 || c === 62 || c === 91 || c === 93 || c === 123 || c === 125 || c === 47 || c === 37;
  const hexv = (c) => c >= 48 && c <= 57 ? c - 48 : c >= 65 && c <= 70 ? c - 55 : c >= 97 && c <= 102 ? c - 87 : -1;
  let i = 0, args = [];
  const stack = [];
  const push = (v) => (stack.length ? stack[stack.length - 1] : args).push(v);
  while (i < b.length) {
    const c = b[i];
    if (ws(c)) { i++; continue; }
    if (c === 37) { while (i < b.length && b[i] !== 10 && b[i] !== 13) i++; continue; }
    if (c === 47) {
      let s = ''; i++;
      while (i < b.length && !ws(b[i]) && !delim(b[i])) {
        if (b[i] === 35 && hexv(b[i + 1]) >= 0 && hexv(b[i + 2]) >= 0) { s += String.fromCharCode(hexv(b[i + 1]) * 16 + hexv(b[i + 2])); i += 3; }
        else s += String.fromCharCode(b[i++]);
      }
      push({ n: s }); continue;
    }
    if (c === 40) {
      const s = []; let depth = 1; i++;
      while (i < b.length) {
        const ch = b[i++];
        if (ch === 92) {
          const e = b[i++];
          if (e >= 48 && e <= 55) { let v = e - 48; for (let k = 0; k < 2 && b[i] >= 48 && b[i] <= 55; k++) v = v * 8 + b[i++] - 48; s.push(v & 255); }
          else if (e === 13) { if (b[i] === 10) i++; }
          else if (e !== 10) s.push(({ 110: 10, 114: 13, 116: 9, 98: 8, 102: 12 })[e] ?? e);
          continue;
        }
        if (ch === 40) depth++;
        else if (ch === 41 && --depth === 0) break;
        s.push(ch);
      }
      push({ s }); continue;
    }
    if (c === 60 && b[i + 1] !== 60) {
      const h = []; i++;
      while (i < b.length && b[i] !== 62) { const v = hexv(b[i++]); if (v >= 0) h.push(v); }
      i++; if (h.length % 2) h.push(0);
      const s = []; for (let k = 0; k < h.length; k += 2) s.push(h[k] * 16 + h[k + 1]);
      push({ s }); continue;
    }
    if (c === 91 || (c === 60 && b[i + 1] === 60)) { i += c === 91 ? 1 : 2; stack.push([]); continue; }
    if (c === 93 || (c === 62 && b[i + 1] === 62)) { i += c === 93 ? 1 : 2; const a = stack.pop(); if (a) push({ a }); continue; }
    if (delim(c)) { i++; continue; }
    let w = '';
    while (i < b.length && !ws(b[i]) && !delim(b[i])) w += String.fromCharCode(b[i++]);
    if (/^[+-]?(\d+\.?\d*|\.\d+)/.test(w)) { push(parseFloat(w)); continue; }
    if (w === 'true' || w === 'false' || w === 'null') { push(null); continue; }
    if (stack.length) continue;
    if (w === 'ID') {   // ภาพในบรรทัด: ข้ามข้อมูลดิบไปจนถึง EI
      onOp('ID', args); args = []; i++;
      while (i < b.length && !(b[i] === 69 && b[i + 1] === 73 && ws(b[i - 1]) && (i + 2 >= b.length || ws(b[i + 2])))) i++;
      i += 2; continue;
    }
    onOp(w, args); args = [];
  }
}

/* ───────────── ตรวจ/แก้ไฟล์ต้นทางให้เข้าเกณฑ์ PDF/A-3b ───────────── */
const PDFA_BAD_ACTIONS = ['Launch', 'Sound', 'Movie', 'ResetForm', 'ImportData', 'Hide', 'SetOCGState', 'Rendition', 'Trans', 'GoTo3DView', 'JavaScript', 'RichMediaExecute'];
const PDFA_OK_ANNOTS = ['Text', 'Link', 'FreeText', 'Line', 'Square', 'Circle', 'Polygon', 'PolyLine', 'Highlight', 'Underline', 'Squiggly', 'StrikeOut',
  'Stamp', 'Caret', 'Ink', 'Popup', 'FileAttachment', 'Widget', 'PrinterMark', 'TrapNet', 'Watermark', 'Redact'];

/** แก้สิ่งที่แก้ได้ในตัว pdf แล้วคืนรายการปัญหาที่แก้ไม่ได้ (ว่าง = คงไฟล์เดิมได้) */
function pdfaFixSource(pdf, PDFLib) {
  const { PDFName, PDFDict, PDFArray, PDFStream, PDFRawStream, PDFRef, PDFNumber, PDFString, PDFHexString, decodePDFRawStream } = PDFLib;
  const N = (s) => PDFName.of(s);
  const ctx = pdf.context;
  const issues = new Set();
  const nm = (v) => v instanceof PDFName ? v.decodeText() : '';
  const look = (d, k) => { try { return d.lookup(N(k)); } catch (e) { return undefined; } };
  const dictOf = (o) => o instanceof PDFStream ? o.dict : o instanceof PDFDict ? o : null;
  const num = (v, def = 0) => v instanceof PDFNumber ? v.asNumber() : def;
  const cat = pdf.catalog;

  /* ── ระดับเอกสาร ── */
  ['Perms', 'Requirements', 'NeedsRendering', 'AA', 'Collection', 'Metadata', 'OutputIntents'].forEach(k => cat.delete(N(k)));
  const names = look(cat, 'Names');
  if (names instanceof PDFDict) { names.delete(N('JavaScript')); names.delete(N('AlternatePresentations')); names.delete(N('Renditions')); }
  const af = look(cat, 'AcroForm');
  if (af instanceof PDFDict) { af.delete(N('XFA')); af.delete(N('NeedAppearances')); }
  const oc = look(cat, 'OCProperties');
  if (oc instanceof PDFDict) {
    const alts = look(oc, 'Configs');
    const cfgs = [look(oc, 'D'), ...(alts instanceof PDFArray ? Array.from({ length: alts.size() }, (_, i) => alts.lookup(i)) : [])].filter(d => d instanceof PDFDict);
    const ocgs = look(oc, 'OCGs');
    cfgs.forEach((d, i) => {
      d.delete(N('AS'));
      d.set(N('Name'), PDFString.of('Config ' + (i + 1)));
      if (look(d, 'Order') && ocgs instanceof PDFArray) d.set(N('Order'), ctx.obj(ocgs.asArray().slice()));
    });
  }

  /* ── คำอธิบายประกอบ (annotation) และหน้า ── */
  for (const pg of pdf.getPages()) {
    pg.node.delete(N('PresSteps'));
    const an = look(pg.node, 'Annots');
    if (!(an instanceof PDFArray)) continue;
    for (let i = an.size() - 1; i >= 0; i--) {
      const d = an.lookup(i);
      if (!(d instanceof PDFDict)) { an.remove(i); continue; }
      const st = nm(look(d, 'Subtype'));
      const f = num(look(d, 'F'));
      if (f & (1 | 2 | 32)) { an.remove(i); continue; }      // ซ่อนอยู่แล้ว (Invisible/Hidden/NoView)
      if (!PDFA_OK_ANNOTS.includes(st)) { issues.add('มีสื่อหรือวัตถุฝังที่ PDF/A ไม่รองรับ'); continue; }
      if (st !== 'Popup') d.set(N('F'), PDFNumber.of((f | 4) & ~256));
      if (st === 'Widget') d.delete(N('A'));
      const ap = look(d, 'AP');
      if (ap instanceof PDFDict && look(ap, 'N')) { ap.delete(N('D')); ap.delete(N('R')); }
      else if (st !== 'Popup' && st !== 'Link') {
        const r = look(d, 'Rect');
        const v = r instanceof PDFArray ? r.asArray().map((_, k) => num(r.lookup(k))) : [0, 0, 1, 1];
        if (v[0] !== v[2] || v[1] !== v[3]) issues.add('มีช่องฟอร์มหรือหมายเหตุที่ไม่มีภาพแสดงผลในไฟล์');
      }
    }
  }

  /* ── ไล่ทุก object ที่เอกสารใช้จริง ── */
  const seen = new Set(), attach = [];
  const todo = [cat];
  while (todo.length) {
    let o = todo.pop();
    if (o instanceof PDFRef) { if (seen.has(o)) continue; seen.add(o); o = ctx.lookup(o); }
    if (o instanceof PDFName) { if (o === N('DeviceCMYK')) issues.add('ใช้สีแบบ CMYK'); continue; }
    if (o instanceof PDFArray) { if (seen.has(o)) continue; seen.add(o); todo.push(...o.asArray()); continue; }
    const d = dictOf(o);
    if (!d || seen.has(d)) continue;
    seen.add(d);
    d.delete(N('AA'));
    if (d !== cat) d.delete(N('Metadata'));
    for (const k of ['A', 'OpenAction', 'Next', 'PA']) {
      const act = look(d, k);
      if (act instanceof PDFDict) {
        const s = nm(look(act, 'S'));
        if (PDFA_BAD_ACTIONS.includes(s) || (s === 'Named' && !['NextPage', 'PrevPage', 'FirstPage', 'LastPage'].includes(nm(look(act, 'N'))))) d.delete(N(k));
      } else if (act instanceof PDFArray && k === 'Next') d.delete(N(k));
    }
    const sub = nm(look(d, 'Subtype')), type = nm(look(d, 'Type'));
    if (o instanceof PDFStream) {
      const fl = look(d, 'Filter');
      const filters = fl instanceof PDFArray ? fl.asArray().map((_, i) => nm(fl.lookup(i))) : [nm(fl)];
      if (d.get(N('F'))) issues.add('อ้างถึงข้อมูลภายนอกไฟล์');
      if (filters.some(f => ['LZWDecode', 'LZW', 'Crypt', 'JPXDecode'].includes(f))) issues.add('ใช้การบีบอัดที่ PDF/A ไม่รองรับหรือตรวจสอบไม่ได้');
      if (sub === 'Image') { d.delete(N('Interpolate')); d.delete(N('Alternates')); d.delete(N('OPI')); }
      if (sub === 'Form') { d.delete(N('OPI')); d.delete(N('PS')); d.delete(N('Ref')); if (nm(look(d, 'Subtype2')) === 'PS') issues.add('มีคำสั่ง PostScript'); }
      if (sub === 'PS') issues.add('มีคำสั่ง PostScript');
    }
    const gs = look(d, 'ExtGState');
    if (gs instanceof PDFDict) for (const k of gs.keys()) {
      const g = gs.lookup(k);
      if (g instanceof PDFDict) ['TR', 'TR2', 'HTP', 'HT'].forEach(x => g.delete(N(x)));
    }
    if (type === 'FontDescriptor') { d.delete(N('CIDSet')); d.delete(N('CharSet')); }
    if (sub === 'CIDFontType2' && !d.get(N('CIDToGIDMap'))) d.set(N('CIDToGIDMap'), N('Identity'));
    const ef = look(d, 'EF');
    if (ef instanceof PDFDict) {   // ไฟล์แนบใน PDF: A-3 อนุญาต แต่ต้องระบุความสัมพันธ์และชนิดไฟล์
      const fname = look(d, 'UF') || look(d, 'F') || PDFString.of('attachment');
      d.set(N('F'), look(d, 'F') || fname); d.set(N('UF'), fname);
      if (!look(d, 'AFRelationship')) d.set(N('AFRelationship'), N('Unspecified'));
      for (const k of ef.keys()) {
        const s = ef.lookup(k);
        if (s instanceof PDFStream && !look(s.dict, 'Subtype')) s.dict.set(N('Subtype'), N('application/octet-stream'));
      }
      attach.push(o instanceof PDFDict && ctx.getObjectRef(o) || ctx.register(d));
    }
    todo.push(...d.entries().map(e => e[1]));
  }
  if (attach.length) cat.set(N('AF'), ctx.obj(attach)); else cat.delete(N('AF'));

  /* ── เนื้อหาหน้า: ฟอนต์ที่ใช้จริง / สี / คำสั่ง ── */
  const bytesOf = (s) => {
    if (s instanceof PDFRawStream) {
      const dp = look(s.dict, 'DecodeParms');
      if (dp instanceof PDFDict && num(look(dp, 'Predictor'), 1) > 1) throw new Error('predictor');
      return decodePDFRawStream(s).decode();
    }
    return s.getUnencodedContents ? s.getUnencodedContents() : s.getContents();
  };
  const checkFont = (f) => {
    const st = nm(look(f, 'Subtype'));
    if (st === 'Type3') return;
    let d = f;
    if (st === 'Type0') { const ds = look(f, 'DescendantFonts'); d = ds instanceof PDFArray ? ds.lookup(0) : null; }
    const fd = d instanceof PDFDict ? look(d, 'FontDescriptor') : null;
    if (!(fd instanceof PDFDict) || !['FontFile', 'FontFile2', 'FontFile3'].some(k => look(fd, k))) { issues.add('มีฟอนต์ที่ไม่ได้ฝังในไฟล์'); return; }
    if (st === 'TrueType') {
      const enc = look(f, 'Encoding');
      const base = enc instanceof PDFDict ? nm(look(enc, 'BaseEncoding')) : nm(enc);
      const symbolic = !!(num(look(fd, 'Flags')) & 4);
      if (symbolic ? !!enc : !['WinAnsiEncoding', 'MacRomanEncoding'].includes(base)) issues.add('ฟอนต์กำหนดรหัสอักขระไม่ตรงข้อกำหนด');
    }
  };
  const walked = new Set(), checkedFonts = new Set();
  const walk = (bytes, res, state) => {
    let st = { ...state };
    const saved = [];
    const resource = (cat2, key) => { const r = res && look(res, cat2); return r instanceof PDFDict ? look(r, key) : undefined; };
    const show = (strs) => {
      if (!strs.length) return;
      const f = st.font;
      if (!f) { issues.add('อ้างถึงฟอนต์ที่ไม่มีในไฟล์'); return; }
      if (st.tr !== 3 && !checkedFonts.has(f)) {
        checkedFonts.add(f); checkFont(f);
        const cp = nm(look(f, 'Subtype')) === 'Type3' && look(f, 'CharProcs');
        if (cp instanceof PDFDict) for (const k of cp.keys()) { const s = cp.lookup(k); if (s instanceof PDFStream) walk(bytesOf(s), look(f, 'Resources') || res, { font: null, tr: 0 }); }
      }
      if (nm(look(f, 'Subtype')) === 'Type0' && /^Identity-/.test(nm(look(f, 'Encoding'))))
        for (const s of strs) for (let k = 0; k + 1 < s.length; k += 2) if (!s[k] && !s[k + 1]) { issues.add('มีอักขระที่ฟอนต์ไม่รองรับ'); return; }
    };
    pdfaParseContent(bytes, (op, a) => {
      if (!PDFA_OPS.has(op)) issues.add('มีคำสั่งวาดที่ไม่อยู่ในมาตรฐาน');
      else if (op === 'q') { saved.push({ ...st }); if (saved.length > 26) issues.add('ซ้อนสถานะการวาดลึกเกินกำหนด'); }
      else if (op === 'Q') st = saved.pop() || st;
      else if (op === 'Tf') { const f = a[0] && resource('Font', a[0].n); st.font = f instanceof PDFDict ? f : null; }
      else if (op === 'Tr') st.tr = a[0];
      else if (op === 'k' || op === 'K' || ((op === 'cs' || op === 'CS') && a[0]?.n === 'DeviceCMYK')) issues.add('ใช้สีแบบ CMYK');
      else if (op === 'ID') { if (a.some(v => v && ['CMYK', 'DeviceCMYK'].includes(v.n))) issues.add('ใช้สีแบบ CMYK');
                              if (a.some(v => v && ['LZW', 'LZWDecode'].includes(v.n))) issues.add('ใช้การบีบอัดที่ PDF/A ไม่รองรับหรือตรวจสอบไม่ได้'); }
      else if (op === 'Tj' || op === "'" || op === '"') show(a.filter(v => v && v.s).map(v => v.s));
      else if (op === 'TJ') show((a[0]?.a || []).filter(v => v && v.s).map(v => v.s));
      else if (op === 'gs') { const g = a[0] && resource('ExtGState', a[0].n); const fa = g instanceof PDFDict && look(g, 'Font'); if (fa instanceof PDFArray && fa.lookup(0) instanceof PDFDict) st.font = fa.lookup(0); }
      else if (op === 'Do') {
        const xo = a[0] && resource('XObject', a[0].n);
        if (xo instanceof PDFStream && nm(look(xo.dict, 'Subtype')) === 'Form' && !walked.has(xo)) { walked.add(xo); walk(bytesOf(xo), look(xo.dict, 'Resources') || res, st); }
      } else if (op === 'scn' || op === 'SCN') {
        const p = a.length && a[a.length - 1]?.n && resource('Pattern', a[a.length - 1].n);
        if (p instanceof PDFStream && !walked.has(p)) { walked.add(p); walk(bytesOf(p), look(p.dict, 'Resources') || res, { font: null, tr: 0 }); }
      }
    });
  };
  try {
    for (const pg of pdf.getPages()) {
      const res = pg.node.Resources();
      const c = pg.node.Contents();
      const parts = c instanceof PDFArray ? Array.from({ length: c.size() }, (_, i) => c.lookup(i)) : c ? [c] : [];
      const chunks = parts.filter(s => s instanceof PDFStream).map(bytesOf);
      const all = new Uint8Array(chunks.reduce((n, x) => n + x.length + 1, 0));
      let p = 0; for (const x of chunks) { all.set(x, p); p += x.length; all[p++] = 10; }
      walk(all, res, { font: null, tr: 0 });
      const an = look(pg.node, 'Annots');
      if (an instanceof PDFArray) for (let i = 0; i < an.size(); i++) {
        const ap = look(an.lookup(i), 'AP'), n = ap instanceof PDFDict && look(ap, 'N');
        const forms = n instanceof PDFStream ? [n] : n instanceof PDFDict ? n.keys().map(k => n.lookup(k)) : [];
        for (const s of forms) if (s instanceof PDFStream && !walked.has(s)) { walked.add(s); walk(bytesOf(s), look(s.dict, 'Resources'), { font: null, tr: 0 }); }
      }
    }
  } catch (e) { console.warn('pdfa:', e); issues.add('อ่านโครงสร้างบางส่วนของไฟล์ไม่ได้'); }
  return Array.from(issues);
}

/** แปลงทุกหน้าเป็นภาพตามที่เห็นบนจอ — ใช้เมื่อคงไฟล์เดิมให้เข้าเกณฑ์ PDF/A ไม่ได้ */
async function pdfaRasterize(viewDoc, PDFLib) {
  const out = await PDFLib.PDFDocument.create();
  for (let i = 1; i <= viewDoc.numPages; i++) {
    const p = await viewDoc.getPage(i);
    const v1 = p.getViewport({ scale: 1 });
    const vp = p.getViewport({ scale: Math.min(PDFA_RASTER_DPI / 72, 5000 / Math.max(v1.width, v1.height)) });
    const cv = document.createElement('canvas');
    cv.width = Math.round(vp.width); cv.height = Math.round(vp.height);
    const c2 = cv.getContext('2d');
    c2.fillStyle = '#fff'; c2.fillRect(0, 0, cv.width, cv.height);
    await p.render({ canvasContext: c2, viewport: vp }).promise;
    const blob = await new Promise(r => cv.toBlob(r, 'image/jpeg', 0.9));
    const img = await out.embedJpg(await blob.arrayBuffer());
    out.addPage([v1.width, v1.height]).drawImage(img, { x: 0, y: 0, width: v1.width, height: v1.height });
    cv.width = cv.height = 0;
  }
  return out;
}

/** pdf (โหลดแล้ว) → เอกสารที่พร้อมประทับ: { pdf, mode:'keep'|'image', issues } — viewDoc = เอกสาร pdf.js ของไฟล์เดียวกัน */
async function pdfaPrepare(pdf, PDFLib, viewDoc) {
  let issues;
  try { issues = pdfaFixSource(pdf, PDFLib); }
  catch (e) { console.warn('pdfa:', e); issues = ['อ่านโครงสร้างบางส่วนของไฟล์ไม่ได้']; }
  if (!issues.length) return { pdf, mode: 'keep', issues };
  return { pdf: await pdfaRasterize(viewDoc, PDFLib), mode: 'image', issues };
}

/* ───────────── HTML → PDF/A-3b (ข้อความจริง ฝังฟอนต์ Sarabun) ───────────── */
let _pdfaAssets = null;
function pdfaLoadAssets() {
  if (_pdfaAssets) return _pdfaAssets;
  const fail = () => { throw new Error('โหลดไลบรารีหรือฟอนต์สำหรับสร้าง PDF ไม่ได้ — ตรวจสอบการเชื่อมต่ออินเทอร์เน็ต'); };
  const font = (f) => fetch(f.src, { integrity: f.sri, credentials: 'omit' }).then(r => r.ok ? r.arrayBuffer() : fail(), fail);
  const kit = window.fontkit ? Promise.resolve() : new Promise((res, rej) => {
    const s = document.createElement('script');
    s.src = PDFA_FONTKIT.src; s.integrity = PDFA_FONTKIT.sri; s.crossOrigin = 'anonymous';
    s.onload = res; s.onerror = rej;
    document.head.appendChild(s);
  }).catch(fail);
  _pdfaAssets = Promise.all([signLoadLib('pdflib'), kit, font(PDFA_FONTS.regular), font(PDFA_FONTS.bold)])
    .then(([PDFLib, , regular, bold]) => ({ PDFLib, fontkit: window.fontkit, regular, bold }))
    .catch(e => { _pdfaAssets = null; throw e; });
  return _pdfaAssets;
}

/**
 * สร้าง PDF/A-3b ขนาด A4 จาก HTML → Uint8Array
 * รองรับเท่าที่รายงานของระบบใช้: ข้อความ พื้นสีทึบ เส้นขอบ มุมโค้ง ตาราง flex (ไม่รองรับภาพ/เงา/ความโปร่งใส)
 * ขึ้นหน้าใหม่ระหว่าง element ระดับบนสุดหรือแถวตาราง พร้อมพิมพ์หัวตารางซ้ำ
 */
async function pdfaFromHtml({ title, css, body, watermark, footLeft, footRight, margin = { top: 16, side: 16, bottom: 14 } }) {
  const { PDFLib, fontkit, regular, bold } = await pdfaLoadAssets();
  const { PDFDocument, PDFName } = PDFLib;
  const MM = 96 / 25.4, K = 0.75;                        // px ต่อ มม. / pt ต่อ px
  const PW = 595.276, PH = 841.89;
  const left = margin.side * MM, top = margin.top * MM;
  const contentW = (210 - margin.side * 2) * MM, contentH = (297 - margin.top - margin.bottom) * MM;

  const pdf = await PDFDocument.create();
  pdf.registerFontkit(fontkit);
  const fonts = {};
  for (const [k, buf] of [['F1', regular], ['F2', bold]]) {
    const embed = await pdf.embedFont(buf.slice(0), { subset: true });
    embed.encodeText('า');                               // ให้ ToUnicode ของสระอาถูก แม้ตัวแรกที่พบมาจากการแยก "ำ"
    fonts[k] = { tag: k, embed, kit: fontkit.create(new Uint8Array(buf.slice(0))) };
  }
  const sanitize = (s) => {
    let out = '';
    for (const ch of s.replace(/[​-‏⁠﻿­]/g, '').replace(/ /g, ' '))
      out += /\s/.test(ch) ? ' ' : fonts.F1.kit.hasGlyphForCodePoint(ch.codePointAt(0)) ? ch : '?';
    return out;
  };

  const frame = document.createElement('iframe');
  frame.setAttribute('aria-hidden', 'true');
  frame.style.cssText = `position:fixed;left:-10000px;top:0;border:0;visibility:hidden;width:${contentW}px;height:${contentH}px`;
  document.body.appendChild(frame);
  try {
    const doc = frame.contentDocument, win = frame.contentWindow;
    doc.open();
    doc.write(`<!DOCTYPE html><html lang="th"><head><meta charset="utf-8"><style>${css}
      html,body{margin:0;padding:0;overflow:hidden} body{width:${contentW}px;font-family:PdfaSarabun!important}</style></head><body>${body}</body></html>`);
    doc.close();
    for (const [w, buf] of [['400', regular], ['700', bold]]) {
      const ff = new win.FontFace('PdfaSarabun', buf.slice(0), { weight: w });
      await ff.load(); doc.fonts.add(ff);
    }
    const tw = doc.createTreeWalker(doc.body, 4);
    for (let n; (n = tw.nextNode());) n.data = sanitize(n.data);

    /* ── คำสั่งวาด ── */
    const f2 = (v) => (Math.abs(v) < 0.0005 ? 0 : +v.toFixed(3)).toString();
    const X = (px) => f2((left + px) * K), Y = (px) => f2(PH - (top + px) * K);
    const color = (c) => {                               // "rgb(a)" → [r g b] ผสมบนพื้นขาว หรือ null ถ้าโปร่งใส
      const m = (c.match(/[\d.]+/g) || []).map(Number);
      const a = m.length > 3 ? m[3] : 1;
      return m.length < 3 || !a ? null : m.slice(0, 3).map(v => f2((v * a + 255 * (1 - a)) / 255)).join(' ');
    };
    const pages = [];
    let cur = null;
    const newPage = () => { cur = { ops: [], used: new Set() }; pages.push(cur); };
    const glyphs = (font, text) => {
      const run = font.kit.layout(text);
      const hex = font.embed.encodeText(text).asString().match(/.{4}/g) || [];
      return { run, hex, k: 1000 / font.kit.unitsPerEm };
    };
    const textWidth = (font, text, size) => font.kit.layout(text).advanceWidth / font.kit.unitsPerEm * size;
    /** matrix = "a b c d e f" ของจุดเริ่มเส้นฐาน (หน่วย pt) */
    const drawText = (font, text, sizePt, rgb, matrix) => {
      if (!text.trim()) return;
      const { run, hex, k } = glyphs(font, text);
      let pen = 0, at = 0, rise = 0, tj = '', cluster = false;
      const out = [`BT ${rgb} rg /${font.tag} ${f2(sizePt)} Tf ${matrix} Tm`];
      const flush = () => { if (tj) out.push(`[${tj}] TJ`); tj = ''; };
      run.positions.forEach((p, i) => {
        const y = p.yOffset * k, x = pen + p.xOffset * k;
        const cps = run.glyphs[i].codePoints, nx = run.glyphs[i + 1];
        // ฟอนต์แยก "ำ" เป็น 2 glyph (ํ + า) — ระบุข้อความจริงกำกับ ให้ค้นหา/คัดลอกได้ "ำ" ไม่ใช่ "ำา"
        if (cps.includes(0x0E33) && nx && !nx.codePoints.length) {
          flush(); cluster = true;
          out.push(`/Span <</ActualText <FEFF${cps.map(c => c.toString(16).padStart(4, '0')).join('')}>>> BDC`);
        }
        if (y !== rise) { flush(); out.push(`${f2(y * sizePt / 1000)} Ts`); rise = y; }
        if (Math.abs(x - at) > 0.01) tj += f2(at - x);
        tj += `<${hex[i]}>`;
        at = x + run.glyphs[i].advanceWidth * k;
        pen += p.xAdvance * k;
        if (cluster && !run.glyphs[i].codePoints.length) { flush(); out.push('EMC'); cluster = false; }
      });
      flush();
      if (rise) out.push('0 Ts');
      out.push('ET');
      cur.used.add(font.tag);
      cur.ops.push(out.join('\n'));
    };
    const rectPath = (x, y, w, h, r) => {                // px ในพื้นที่เนื้อหา
      r = Math.min(r || 0, w / 2, h / 2);
      if (r < 0.1) return `${X(x)} ${Y(y + h)} ${f2(w * K)} ${f2(h * K)} re`;
      const q = r * 0.4477, x2 = x + w, y2 = y + h;
      return [`${X(x + r)} ${Y(y)} m ${X(x2 - r)} ${Y(y)} l ${X(x2 - q)} ${Y(y)} ${X(x2)} ${Y(y + q)} ${X(x2)} ${Y(y + r)} c`,
        `${X(x2)} ${Y(y2 - r)} l ${X(x2)} ${Y(y2 - q)} ${X(x2 - q)} ${Y(y2)} ${X(x2 - r)} ${Y(y2)} c`,
        `${X(x + r)} ${Y(y2)} l ${X(x + q)} ${Y(y2)} ${X(x)} ${Y(y2 - q)} ${X(x)} ${Y(y2 - r)} c`,
        `${X(x)} ${Y(y + r)} l ${X(x)} ${Y(y + q)} ${X(x + q)} ${Y(y)} ${X(x + r)} ${Y(y)} c h`].join('\n');
    };

    const drawBox = (el, dy) => {
      const cs = win.getComputedStyle(el), r = el.getBoundingClientRect();
      if (!r.width || !r.height) return;
      const y = r.top + dy, radius = parseFloat(cs.borderTopLeftRadius) || 0;
      const bg = color(cs.backgroundColor);
      if (bg) cur.ops.push(`${bg} rg ${rectPath(r.left, y, r.width, r.height, radius)} f`);
      const side = (s) => ({ w: cs[`border${s}Style`] === 'none' ? 0 : parseFloat(cs[`border${s}Width`]) || 0, c: color(cs[`border${s}Color`]) });
      const b = { t: side('Top'), r: side('Right'), b: side('Bottom'), l: side('Left') };
      const all = [b.t, b.r, b.b, b.l];
      if (b.t.w && b.t.c && all.every(s => s.w === b.t.w && s.c === b.t.c)) {
        const cell = cs.borderCollapse === 'collapse' && /^T[DH]$/.test(el.tagName);   // เส้นตารางร่วม: ลากที่กึ่งกลางขอบ
        const o = cell ? 0 : b.t.w / 2;
        cur.ops.push(`${b.t.c} RG ${f2(b.t.w * K)} w ${rectPath(r.left + o, y + o, r.width - o * 2, r.height - o * 2, radius)} S`);
      } else {
        const fill = (s, x, yy, w, h) => { if (s.w && s.c) cur.ops.push(`${s.c} rg ${rectPath(x, yy, w, h)} f`); };
        fill(b.t, r.left, y, r.width, b.t.w); fill(b.b, r.left, y + r.height - b.b.w, r.width, b.b.w);
        fill(b.l, r.left, y, b.l.w, r.height); fill(b.r, r.right - b.r.w, y, b.r.w, r.height);
      }
    };
    const drawTextNode = (node, dy) => {
      const cs = win.getComputedStyle(node.parentElement);
      const size = parseFloat(cs.fontSize), rgb = color(cs.color);
      if (!rgb) return;
      const font = parseInt(cs.fontWeight, 10) >= 600 ? fonts.F2 : fonts.F1;
      const range = doc.createRange();
      const lines = [];
      let line = null;
      for (let i = 0; i < node.length; i++) {
        const ch = node.data[i];
        range.setStart(node, i); range.setEnd(node, i + 1);
        const r = range.getClientRects()[0];
        if (ch === ' ') { if (line && r && r.width > 0 && Math.abs(r.top - line.top) < 2) line.text += ' '; continue; }
        if (r && (!line || Math.abs(r.top - line.top) >= 2)) { line = { top: r.top, x: r.left, text: '' }; lines.push(line); }
        if (line) line.text += ch;
      }
      const asc = Math.round(font.kit.ascent / font.kit.unitsPerEm * size);   // Chrome ปัด ascent เป็นจำนวนเต็ม px
      for (const l of lines) drawText(font, l.text.trimEnd(), size * K, rgb, `1 0 0 1 ${X(l.x)} ${Y(l.top + dy + asc)}`);
    };
    const draw = (node, dy) => {
      if (node.nodeType === 3) return drawTextNode(node, dy);
      if (node.nodeType !== 1) return;
      drawBox(node, dy);
      node.childNodes.forEach(c => draw(c, dy));
    };

    /* ── แบ่งหน้า ── */
    const atoms = [];
    for (const el of doc.body.children) {
      if (el.tagName !== 'TABLE') { atoms.push({ el, keep: /^H\d$/.test(el.tagName) ? 2 : 0 }); continue; }
      const head = el.tHead;
      if (head) atoms.push({ el: head, keep: 1 });
      for (const b of el.tBodies) for (const tr of b.rows) atoms.push({ el: tr, head });
    }
    for (const a of atoms) { const r = a.el.getBoundingClientRect(); a.top = r.top; a.bottom = r.bottom; }
    let start = 0;
    newPage();
    atoms.forEach((a, i) => {
      const last = atoms[Math.min(i + a.keep || i, atoms.length - 1)];
      if (i && last.bottom - start > contentH && a.top > start + 1) {
        newPage();
        start = a.top;
        if (a.head) { const h = a.head.getBoundingClientRect(); start -= h.height; draw(a.head, -h.top); }
      }
      draw(a.el, -start);
    });

    /* ── ลายน้ำ (ใต้เนื้อหา) และท้ายกระดาษทุกหน้า ── */
    pages.forEach((pg, i) => {
      const ops = pg.ops;
      pg.ops = []; cur = pg;
      if (watermark) {
        const size = 90, w = textWidth(fonts.F2, watermark, size), a = Math.PI / 6, cos = Math.cos(a), sin = Math.sin(a);
        const cx = PW / 2, cy = PH * 0.56, dx = -w / 2, dyy = -size * 0.3;
        drawText(fonts.F2, sanitize(watermark), size, color('rgba(122,30,46,.06)'),
          [cos, sin, -sin, cos, cx + dx * cos - dyy * sin, cy + dx * sin + dyy * cos].map(f2).join(' '));
      }
      pg.ops.push(...ops);
      const y = 22, gray = color('rgb(120,120,120)');
      const right = sanitize((footRight || '') + (pages.length > 1 ? ` · หน้า ${i + 1}/${pages.length}` : ''));
      pg.ops.push(`${color('rgb(225,225,225)')} RG 0.75 w ${f2(left * K)} ${y + 11} m ${f2(PW - left * K)} ${y + 11} l S`);
      drawText(fonts.F1, sanitize(footLeft || ''), 7.5, gray, `1 0 0 1 ${f2(left * K)} ${y}`);
      drawText(fonts.F1, right, 7.5, gray, `1 0 0 1 ${f2(PW - left * K - textWidth(fonts.F1, right, 7.5))} ${y}`);

      const page = pdf.addPage([PW, PH]);
      pg.used.forEach(t => page.node.setFontDictionary(PDFName.of(t), fonts[t].embed.ref));
      page.node.set(PDFName.of('Contents'), pdf.context.register(pdf.context.flateStream(pg.ops.join('\n'))));
    });
  } finally { frame.remove(); }

  pdf.catalog.set(PDFName.of('Lang'), PDFLib.PDFString.of('th-TH'));
  pdfaFinalize(pdf, PDFLib, { title, author: 'ระบบบริหารงานนิติการ สอศ.' });
  return pdf.save();
}

Object.assign(window, { pdfaPrepare, pdfaFinalize, pdfaFixSource, pdfaFromHtml });
