// One queue row: DOM + metadata extraction. No analysis logic here.
const TEXT_FIELDS = [
  ['title', '曲名'], ['genre', 'ジャンル'], ['dancer', '踊り手'],
];

function el(tag, attrs = {}, children = []) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'text') e.textContent = v;
    else e.setAttribute(k, v);
  }
  for (const c of children) e.append(c);
  return e;
}

function labeled(label, input) {
  return el('label', { class: 'field' }, [el('span', { text: label }), input]);
}

function select(field, options) {
  const s = el('select', { 'data-field': field });
  for (const [v, t] of options) s.append(el('option', { value: v, text: t }));
  return s;
}

/** @returns {{el: HTMLElement, getMeta(): object, getMusicFile(): File|null, setStatus(text, kind?): void, setProgress(stage, ratio): void, isChecked(): boolean, isSelected(): boolean, copyFrom(other): void, setValue(f,v): void, getValue(f): string}} */
export function createRow(file, index, onRemove) {
  const root = el('div', { class: 'batch-row', 'data-row': String(index) });
  const sel = el('input', { type: 'radio', name: 'batch-selected', 'data-field': 'select', title: '一括適用の元にする行' });
  const chk = el('input', { type: 'checkbox', 'data-field': 'check', title: '一括適用の対象' });
  const status = el('span', { class: 'status', 'data-role': 'status', text: '未処理' });
  const bar = el('progress', { max: '1', value: '0', 'data-role': 'bar' });
  const stage = el('span', { class: 'stage', 'data-role': 'stage' });
  const remove = el('button', { type: 'button', 'data-role': 'remove', text: '削除' });
  remove.addEventListener('click', () => onRemove(api));
  root.append(el('div', { class: 'row-head' }, [
    sel, chk, el('strong', { class: 'fname', text: file.name }), status, bar, stage, remove,
  ]));

  const fields = el('div', { class: 'row-fields' });
  for (const [f, label] of TEXT_FIELDS) {
    fields.append(labeled(label, el('input', { type: 'text', 'data-field': f })));
  }
  fields.append(labeled('自分/他人', select('self', [['self', '自分'], ['other', '他人']])));
  fields.append(labeled('テイク', el('input', { type: 'text', 'data-field': 'take' })));
  fields.append(labeled('出典', select('source', [['self', 'self'], ['web', 'web']])));
  fields.append(labeled('メモ', el('input', { type: 'text', 'data-field': 'notes' })));
  fields.append(labeled('音楽ファイル', el('input', { type: 'file', accept: 'audio/*,video/*', 'data-field': 'music' })));
  fields.append(labeled('ずれ補正(ms)', el('input', { type: 'number', value: '0', step: '1', 'data-field': 'audio_offset_ms' })));
  fields.append(labeled('1拍目(秒)', el('input', { type: 'number', step: 'any', placeholder: '自動', 'data-field': 'downbeat_time' })));
  root.append(fields);

  const q = (f) => root.querySelector(`[data-field="${f}"]`);
  const api = {
    el: root, file,
    getValue: (f) => q(f).value,
    setValue: (f, v) => { q(f).value = v; },
    getMusicFile: () => q('music').files[0] ?? null,
    getMeta() {
      const music = api.getMusicFile();
      const off = Number(q('audio_offset_ms').value);
      const db = q('downbeat_time').value.trim();
      return {
        title: q('title').value, genre: q('genre').value, dancer: q('dancer').value,
        self: q('self').value, take: q('take').value, source: q('source').value,
        notes: q('notes').value, music_file: music ? music.name : '',
        audio_offset_ms: Number.isFinite(off) ? off : 0,
        downbeat_time: db === '' || !Number.isFinite(Number(db)) ? null : Number(db),
      };
    },
    isChecked: () => chk.checked,
    isSelected: () => sel.checked,
    setStatus(text, kind = '') {
      status.textContent = text;
      root.dataset.state = kind;
    },
    setProgress(st, ratio) {
      bar.value = ratio;
      stage.textContent = `${st} ${Math.round(ratio * 100)}%`;
    },
    clearProgress() { bar.value = 0; stage.textContent = ''; },
  };
  return api;
}
