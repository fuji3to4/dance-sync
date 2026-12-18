// CSV helpers (pure, browser-safe). Output has a UTF-8 BOM so Excel reads Japanese text.
const BOM = '\uFEFF';
const NUM_RE = /^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/;

function cell(v) {
  if (v === null || v === undefined) return '';
  if (typeof v === 'number') return Number.isNaN(v) ? '' : String(v);
  const s = String(v);
  return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}

export function toCSV(rows, columns) {
  const cols = columns ?? (rows.length ? Object.keys(rows[0]) : []);
  const lines = [cols.map(cell).join(',')];
  for (const r of rows) {
    const line = cols.map((c) => cell(r[c])).join(',');
    // A lone empty field would serialise to a blank line, which readers skip.
    lines.push(cols.length === 1 && line === '' ? '""' : line);
  }
  return BOM + lines.join('\r\n') + '\r\n';
}

function parseRecords(text) {
  const records = [];
  let rec = [];
  let field = '';
  let inQuotes = false;
  let any = false; // current record has content
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') { field += '"'; i++; } else inQuotes = false;
      } else field += ch;
    } else if (ch === '"') {
      inQuotes = true; any = true;
    } else if (ch === ',') {
      rec.push(field); field = ''; any = true;
    } else if (ch === '\r' || ch === '\n') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      if (any || field !== '') { rec.push(field); records.push(rec); }
      rec = []; field = ''; any = false;
    } else { field += ch; any = true; }
  }
  if (any || field !== '') { rec.push(field); records.push(rec); }
  return records;
}

export function parseCSV(text) {
  if (text.charCodeAt(0) === 0xFEFF) text = text.slice(1);
  const records = parseRecords(text);
  if (!records.length) return [];
  const header = records[0];
  const body = records.slice(1);
  const numericCol = header.map((_, j) => {
    let seen = false;
    for (const r of body) {
      const v = r[j] ?? '';
      if (v === '') continue;
      if (!NUM_RE.test(v.trim())) return false;
      seen = true;
    }
    return seen;
  });
  return body.map((r) => {
    const o = {};
    header.forEach((h, j) => {
      const v = r[j] ?? '';
      if (v === '') o[h] = numericCol[j] ? NaN : '';
      else o[h] = NUM_RE.test(v.trim()) ? Number(v) : v;
    });
    return o;
  });
}

export function tableToRows(table, columns) {
  const cols = columns ?? Object.keys(table);
  const n = cols.length ? table[cols[0]].length : 0;
  const rows = [];
  for (let i = 0; i < n; i++) {
    const r = {};
    for (const c of cols) r[c] = table[c][i];
    rows.push(r);
  }
  return rows;
}
