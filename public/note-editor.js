// 긴 메모 전용 편집기. 저장된 HTML을 읽지 않는다. 각 행의 runs는 [문자열, 서식 비트]다.
(function () {
  'use strict';

  const MAX_LEVEL = 6;
  const formats = { bold: 1, italic: 2, underline: 4, strike: 8 };
  const normalize = value => typeof value === 'string' ? value.replace(/\r\n?/g, '\n') : '';
  const raw = line => line.runs.map(run => run[0]).join('');
  // num이 있는 줄은 번호 목록이다. 값은 화면과 평문에 보이는 번호 그대로다.
  const prefix = line => !line.level || line.soft ? '' : '  '.repeat(line.level - 1) + (line.num ? line.num + '. ' : '- ');
  const NUMBER = /^((?:  ){0,5})([1-9]\d{0,2})\. /;
  const make = (level, soft, runs, num) => num && level && !soft ? { level, soft, runs, num } : { level, soft, runs };
  const plain = lines => lines.map(line => prefix(line) + raw(line)).join('\n');
  const point = (row, col) => ({ row, col });
  const caret = (row, col) => ({ anchor: point(row, col), focus: point(row, col) });
  const order = (a, b) => a.row - b.row || a.col - b.col;
  const collapsed = sel => !order(sel.anchor, sel.focus);
  const bounds = sel => order(sel.anchor, sel.focus) > 0 ? [sel.focus, sel.anchor] : [sel.anchor, sel.focus];
  const escape = str => str.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

  // 글 사이의 사진과 파일은 '[[사진: 이름]]' 한 줄이다. 크기를 바꾼 사진은 '[[사진: 이름|60%]]'로 글 너비에 대한 비율을 적는다. 평문이 원본이라 이 기능이 없는 옛 버전에서 고쳐도 남는다.
  const EMBED = /^\[\[(사진|파일): (.+?)(?:\|(\d{1,3})%)?\]\]$/;
  const PHOTO = /\.(png|jpe?g|gif|webp|bmp)$/i;
  const blank = () => ({ level: 0, soft: false, runs: [] });
  const embedOf = line => line && !line.level && !line.soft ? EMBED.exec(raw(line)) : null;
  const embedLine = (name, size) => ({ level: 0, soft: false, runs: [['[[' + (PHOTO.test(name) ? '사진' : '파일') + ': ' + name + (size ? '|' + size + '%' : '') + ']]', 0]] });
  const withTail = lines => embedOf(lines[lines.length - 1]) ? lines.concat(blank()) : lines; // 마지막이 사진이어도 이어 쓸 줄을 둔다
  const withoutEmbeds = text => normalize(text).split('\n').filter(row => !EMBED.test(row)).join('\n');
  const embedNames = text => normalize(text).split('\n').flatMap(row => EMBED.exec(row)?.[2] ?? []);

  function runsOf(...runs) {
    const out = [];
    for (const [text, mask] of runs) {
      if (!text) continue;
      const prev = out[out.length - 1];
      if (prev && prev[1] === mask) prev[0] += text;
      else out.push([text, mask]);
    }
    return out;
  }

  function slice(line, start, end = Infinity) {
    let pos = 0;
    const parts = [];
    for (const [text, mask] of line.runs) {
      const next = pos + text.length;
      if (next > start && pos < end) parts.push([text.slice(Math.max(0, start - pos), end - pos), mask]);
      pos = next;
    }
    return parts;
  }

  function fromText(text, mask = 0) {
    const marker = /^((?:  ){0,5})- /.exec(text) || NUMBER.exec(text);
    return make(marker ? marker[1].length / 2 + 1 : 0, false, runsOf([marker ? text.slice(marker[0].length) : text, mask]), Number(marker?.[2]));
  }

  // 번호는 서식 정보에도 글자로 저장한다. 번호 목록을 모르는 옛 버전에서 고쳐도 번호와 다른 서식이 남는다.
  function pack(lines) {
    let numbered = false;
    return lines.map(line => {
      if (!line.soft) numbered = !!line.num;
      if (!numbered) return line;
      return make(0, line.soft, line.soft ? line.runs : runsOf([prefix(line), line.runs[0]?.[1] || 0], ...line.runs));
    });
  }
  function unpack(rows) {
    let level = 0;
    return rows.map(row => {
      if (row.soft) return level ? { ...row, level } : row;
      const marker = !row.level && NUMBER.exec(raw(row));
      level = marker ? marker[1].length / 2 + 1 : 0;
      return marker ? make(level, false, runsOf(...slice(row, marker[0].length)), Number(marker[2])) : row;
    });
  }

  function valid(line, i, lines) {
    return line && Number.isInteger(line.level) && line.level >= 0 && line.level <= MAX_LEVEL &&
      typeof line.soft === 'boolean' && (!line.soft || (i > 0 && line.level === lines[i - 1].level)) &&
      Array.isArray(line.runs) && line.runs.every(run => Array.isArray(run) && run.length === 2 &&
        typeof run[0] === 'string' && !/[\r\n]/.test(run[0]) && Number.isInteger(run[1]) && run[1] >= 0 && run[1] <= 15);
  }

  function read(text, rich) {
    text = normalize(text);
    // 예전 앱에서 평문만 수정했거나 서식이 손상되었을 때는 평문이 우선이다.
    const rows = rich?.version === 1 && rich.lines;
    if (Array.isArray(rows) && rows.length && rows.every(valid) && plain(rows) === text) {
      return unpack(rows.map(({ level, soft, runs }) => ({ level, soft, runs: runsOf(...runs) })));
    }
    return text.split('\n').map(row => fromText(row));
  }

  function markup(line) {
    return line.runs.map(([text, mask]) => {
      let html = escape(text);
      if (mask & 1) html = '<b>' + html + '</b>';
      if (mask & 2) html = '<i>' + html + '</i>';
      if (mask & 4) html = '<u>' + html + '</u>';
      if (mask & 8) html = '<s>' + html + '</s>';
      return html;
    }).join('') || '<br>';
  }

  const icon = d => '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="' + d + '"/></svg>';
  const embedButton = (key, label, d) => '<button type="button" data-embed="' + key + '" aria-label="' + label + '" title="' + label + '" tabindex="-1">' + icon(d) + '</button>';

  // 화면에 보이는 이름은 data 속성으로만 넣는다. 줄의 textContent는 언제나 저장되는 평문과 같아야 한다.
  function renderEmbed([source, kind, name, size], files, editable) {
    const label = escape(name), src = escape(files.url(name)), photo = kind === '사진';
    return '<div class="note-line note-embed ' + (photo ? 'note-photo' : 'note-file') + '" data-level="0" data-name="' + label + '" data-src="' + src +
      '" contenteditable="false" role="group" aria-label="' + kind + ' ' + label + '"' + (photo && size ? ' style="width:' + Number(size) + '%"' : '') + '><span class="note-embed-src">' + escape(source) + '</span>' +
      (photo ? '<img src="' + src + '" alt="' + label + '" draggable="false">'
        : '<span class="note-chip" data-ext="' + escape(/\.([^.]{1,5})$/.exec(name)?.[1].toUpperCase() || '파일') + '" data-label="' + label + '"></span>') +
      '<span class="note-embed-tools">' + embedButton('open', photo ? '크게 보기' : '열기', 'M8 3H3v5M12 3h5v5M8 17H3v-5M12 17h5v-5') +
      (editable ? embedButton('remove', '글에서 빼기', 'M5 5l10 10M15 5 5 15') : '') + '</span>' +
      (editable && photo ? '<span class="note-embed-size" title="끌어서 크기 조절"></span>' : '') + '</div>';
  }

  function renderLine(line, files, editable) {
    const embed = files && embedOf(line);
    if (embed) return renderEmbed(embed, files, editable);
    return '<div class="note-line" data-level="' + line.level + '"' + (line.soft ? ' data-soft="1"' : '') + (line.num ? ' data-num="' + line.num + '"' : '') + '>' + markup(line) + '</div>';
  }

  function html(text, rich, files) {
    return read(text, rich).map(line => renderLine(line, files)).join('');
  }

  // 커서 자리에 사진과 파일을 끼운다. 문장 가운데면 앞뒤로 나눈다.
  function embed(lines, { row, col }, names) {
    const line = lines[row], before = slice(line, 0, col), after = slice(line, col), next = lines[row + 1];
    const rows = names.map(name => embedLine(name));
    if (before.length) rows.unshift({ ...line, runs: before });
    const position = caret(row + rows.length, 0);
    if (after.length) rows.push({ ...line, runs: after });
    else if (!next || embedOf(next)) rows.push(blank());
    const rest = lines.slice(row + 1);
    if (!after.length) for (let i = 0; rest[i]?.soft; i++) rest[i] = { ...rest[i], soft: false };
    return { lines: lines.slice(0, row).concat(rows, rest), sel: position };
  }

  // 화면을 떠난 뒤 올라온 파일은 글 끝에 붙인다.
  function append(text, rich, names) {
    const lines = read(text, rich), row = lines.length - 1;
    const next = embed(lines, point(row, raw(lines[row]).length), names).lines;
    return { text: plain(next), rich: { version: 1, lines: pack(next) } };
  }

  function maskAt(lines, sel) {
    const [a, b] = bounds(sel);
    if (collapsed(sel)) {
      const pos = Math.max(0, a.col - 1);
      return slice(lines[a.row], pos, pos + 1)[0]?.[1] || 0;
    }
    let mask = 15, found = false;
    for (let i = a.row; i <= b.row; i++) {
      for (const [, flags] of slice(lines[i], i === a.row ? a.col : 0, i === b.row ? b.col : Infinity)) {
        mask &= flags;
        found = true;
      }
    }
    return found ? mask : 0;
  }

  function format(lines, sel, bit) {
    const [a, b] = bounds(sel), remove = maskAt(lines, sel) & bit;
    const next = lines.slice();
    for (let i = a.row; i <= b.row; i++) {
      const line = lines[i], start = i === a.row ? a.col : 0, end = i === b.row ? b.col : Infinity;
      const middle = slice(line, start, end).map(([text, mask]) => [text, remove ? mask & ~bit : mask | bit]);
      next[i] = { ...line, runs: runsOf(...slice(line, 0, start), ...middle, ...slice(line, end)) };
    }
    return next;
  }

  function changeList(lines, sel, action) {
    const [a, b] = bounds(sel);
    let first = a.row, last = b.row - (b.row > a.row && b.col === 0 ? 1 : 0);
    while (first > 0 && lines[first].soft) first--;
    while (lines[last + 1]?.soft) last++;
    const numbered = action === 'number', toggle = numbered || action === 'list';
    const remove = toggle && lines.slice(first, last + 1).every(line => line.soft || embedOf(line) || (line.level && !!line.num === numbered));
    const next = lines.slice();
    for (let i = first; i <= last; i++) {
      if (embedOf(lines[i])) continue;
      const level = lines[i].level;
      const value = toggle ? (remove ? 0 : level || 1) : level + (action === 'in' ? 1 : -1);
      const to = Math.min(MAX_LEVEL, Math.max(0, value));
      const num = toggle ? numbered && i - first + 1 : lines[i].num && (to === level ? lines[i].num : 1);
      next[i] = make(to, lines[i].soft, lines[i].runs, num);
    }
    // 번호 하나를 목록에서 빼면 바로 다음 줄이 그 번호를 이어받는다.
    const after = next[last + 1];
    if (lines[first].num && !next[first].level && after?.num && after.level === lines[first].level) next[last + 1] = { ...after, num: lines[first].num };
    return next;
  }

  const itemNum = (lines, row) => {
    while (row > 0 && lines[row].soft) row--;
    return lines[row].num;
  };

  // 줄이 늘거나 줄거나 깊이가 바뀐 목록만 번호를 다시 매긴다. 글자만 고친 목록은 쓴 번호를 그대로 둔다.
  function renumber(previous, lines) {
    const same = (a, b) => a && b && a.level === b.level && a.soft === b.soft && a.num === b.num;
    let from = 0, tail = 0;
    while (same(previous[from], lines[from])) from++;
    if (from === lines.length && from === previous.length) return lines;
    while (lines.length - tail > from && previous.length - tail > from && same(previous[previous.length - 1 - tail], lines[lines.length - 1 - tail])) tail++;
    from = Math.min(from, lines.length - 1);
    let to = Math.max(from, lines.length - 1 - tail);
    if (lines[from].level) while (from > 0 && lines[from - 1].level) from--;
    if (lines[to].level) while (lines[to + 1]?.level) to++;
    const next = lines.slice(), counts = [];
    for (let i = from; i <= to; i++) {
      const { level, soft, num } = next[i];
      if (soft) continue;
      counts.length = level + 1;
      if (!level || !num) { counts[level] = 0; continue; }
      const value = counts[level] ? counts[level] + 1 : num;
      counts[level] = value;
      if (value !== num) next[i] = { ...next[i], num: value };
    }
    return next;
  }

  // 일반 입력·평문 붙여넣기·줄 나눔을 같은 방식으로 처리한다.
  // soft는 Shift+Enter로 같은 항목에 이어 쓴 줄이다.
  function replace(lines, sel, text, mask, mode = 'input') {
    const [a, b] = bounds(sel), left = lines[a.row], right = lines[b.row];
    const before = slice(left, 0, a.col), after = slice(right, b.col);
    const parts = normalize(text).split('\n'), num = itemNum(lines, a.row);
    const inserted = parts.map((part, i) => {
      if (mode === 'paste' && (i || !a.col)) {
        const parsed = fromText(part, mask);
        if (parsed.level) return parsed;
      }
      return make(left.level, i ? mode === 'soft' : left.soft, runsOf([part, mask]), num && num + i);
    });
    const first = inserted[0], last = inserted[inserted.length - 1];
    first.runs = runsOf(...before, ...first.runs);
    const position = caret(a.row + parts.length - 1, raw(last).length);
    last.runs = runsOf(...last.runs, ...after);
    const next = lines.slice(0, a.row).concat(inserted, lines.slice(b.row + 1));
    // 여러 행을 한꺼번에 교체했을 때 뒤에 남은 이어쓰기 줄의 깊이를 맞춘다.
    for (let i = position.focus.row + 1; next[i]?.soft; i++) next[i] = { ...next[i], level: last.level };
    return { lines: next, sel: position };
  }

  function enter(lines, sel, soft, mask) {
    const row = sel.focus.row, line = lines[row];
    if (!soft && collapsed(sel) && line.level && !line.soft && !line.runs.length && !lines[row + 1]?.soft) {
      return { lines: changeList(lines, sel, line.num ? 'number' : 'list'), sel };
    }
    return replace(lines, sel, '\n', mask, soft ? 'soft' : 'enter');
  }

  function marker(lines, sel) {
    const { row, col } = sel.focus, line = lines[row];
    if (line.level || !collapsed(sel)) return null;
    const found = /^((?:  ){0,5})(?:[-*•]|([1-9]\d{0,2})[.)])$/.exec(raw(line).slice(0, col));
    if (!found) return null;
    const next = lines.slice(), level = found[1].length / 2 + 1;
    next[row] = make(level, false, slice(line, col), Number(found[2]));
    for (let i = row + 1; next[i]?.soft; i++) next[i] = { ...next[i], level };
    return { lines: next, sel: caret(row, 0) };
  }

  // 치는 대로 바꾸는 기호. 먼저 맞는 것을 쓴다.
  const SIGNS = [['←>', '↔'], ['-->', '→'], ['->', '→'], ['<-', '←'], ['=>', '⇒'], ['>=', '≥'], ['<=', '≤'], ['!=', '≠'], ['+-', '±'], ['...', '…']];
  function autofix(lines, sel, mask) {
    const { row, col } = sel.focus, line = lines[row], before = raw(line).slice(0, col);
    const sign = SIGNS.find(([typed]) => before.endsWith(typed));
    if (sign) return replace(lines, { anchor: point(row, col - sign[0].length), focus: point(row, col) }, sign[1], mask);
    const bold = /\*\*(?![\s*])[^*]+(?<!\s)\*\*$/.exec(before);
    if (!bold) return null;
    const next = lines.slice();
    next[row] = { ...line, runs: runsOf(...slice(line, 0, bold.index), ...slice(line, bold.index + 2, col - 2).map(([text, flags]) => [text, flags | 1]), ...slice(line, col)) };
    return { lines: next, sel: caret(row, col - 4) };
  }

  const tools = [
    ['bold', '굵게', 'Ctrl+B', '<b>B</b>'],
    ['italic', '기울임', 'Ctrl+I', '<i>I</i>'],
    ['underline', '밑줄', 'Ctrl+U', '<u>U</u>'],
    ['strike', '취소선', 'Ctrl+Shift+X', '<s>S</s>'],
    ['list', '글머리 기호', 'Ctrl+Shift+8', 'M8 4h10M8 10h10M8 16h10M2 4h1M2 10h1M2 16h1'],
    ['number', '번호 목록', 'Ctrl+Shift+7', 'M8 4h10M8 10h10M8 16h10M2 3.2 3.4 2v5M1.8 13.4c.2-1.6 2.6-1.5 2.5.1 0 1-1.7 1.9-2.5 3.5h2.7'],
    ['out', '내어쓰기', 'Shift+Tab', 'M2 4h16M2 16h16M10 8h8M10 12h8M6 7l-3 3 3 3'],
    ['in', '들여쓰기', 'Tab', 'M2 4h16M2 16h16M10 8h8M10 12h8M3 7l3 3-3 3'],
  ];

  const fileTools = [
    ['photo', '사진', 'M3 4h14v12H3zM3 13l4-4 4 4 2-2 4 4M13 7.5h.01'],
    ['file', '파일', 'M15 9l-5.5 5.5a3 3 0 0 1-4.2-4.2L11 4.5a2 2 0 0 1 2.8 2.8L8.2 13a1 1 0 0 1-1.4-1.4L12 6.5'],
  ];

  function toolbar(files) {
    return (files ? fileTools.map(([key, label, d]) => '<button type="button" class="note-add" data-note-action="' + key + '" title="' + label + ' 넣기">' + icon(d) + label + '</button>').join('') +
      '<span class="note-divider" aria-hidden="true"></span>' : '') + tools.map(([key, label, shortcut, icon]) => {
      const title = label + (shortcut ? ' (' + shortcut + ')' : '');
      const content = formats[key] ? icon : '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="' + icon + '"/></svg>';
      return (key === 'list' ? '<span class="note-divider" aria-hidden="true"></span>' : '') +
        '<button type="button" data-note-action="' + key + '" aria-label="' + label + '" title="' + title + '">' + content + '</button>';
    }).join('');
  }

  function mount(host, { text = '', rich, label, placeholder = '', files, onChange } = {}) {
    const doc = host.ownerDocument;
    let lines = read(text, rich), saved = caret(0, 0), pending = null;
    if (files) lines = withTail(lines);
    let picked = null, touched = false, waiting = null, settle = false; // 고른 사진의 행, 커서를 둔 적이 있는지, 조합이 끝나면 넣을 파일
    const embedAt = row => files ? embedOf(lines[row]) : null;
    let composing = false, native = null, batch = null;
    const undo = [], redo = [];
    host.innerHTML = '<div class="note-editor"><div class="note-toolbar" role="toolbar" aria-label="메모 서식">' + toolbar(files) +
      '</div><div class="note-editor-body" contenteditable="true" role="textbox" aria-multiline="true"></div></div>';
    const body = host.querySelector('.note-editor-body'), bar = host.querySelector('.note-toolbar');
    const buttons = [...bar.querySelectorAll('button')];
    body.setAttribute('aria-label', label || placeholder || '메모');
    if (label) bar.setAttribute('aria-label', label + ' 서식');
    body.setAttribute('aria-placeholder', placeholder);
    body.dataset.placeholder = placeholder;
    // 같은 사진이면 줄에 적힌 크기만 맞춘다.
    function fit(node, line) {
      const size = embedOf(line)[3];
      node.firstChild.textContent = raw(line);
      node.style.width = size && node.classList.contains('note-photo') ? Number(size) + '%' : '';
      return node;
    }
    // 이미 불러온 사진은 다시 그리지 않고 옮겨 쓴다. 줄이 바뀔 때마다 깜빡이지 않게 한다.
    function paint() {
      const loaded = new Map([...body.querySelectorAll('.note-embed')].map(node => [node.dataset.name, node]));
      const box = doc.createElement('div');
      box.innerHTML = lines.map(line => renderLine(line, files, true)).join('');
      for (const node of box.querySelectorAll('.note-embed')) {
        const old = loaded.get(node.dataset.name), line = lines[Array.prototype.indexOf.call(box.childNodes, node)];
        if (old && old.className.includes('note-photo') === node.className.includes('note-photo')) { node.replaceWith(fit(old, line)); loaded.delete(node.dataset.name); }
      }
      body.replaceChildren(...box.childNodes);
    }
    paint();
    const getValue = () => ({ text: plain(lines), rich: { version: 1, lines: pack(lines) } });

    function location(node, offset) {
      if (node === body) {
        const row = Math.min(offset, lines.length - 1);
        return point(row, offset >= lines.length ? raw(lines[row]).length : 0);
      }
      let row = node;
      while (row && row.parentNode !== body) row = row.parentNode;
      if (!row) return null;
      const index = Array.prototype.indexOf.call(body.childNodes, row);
      if (!lines[index]) return null;
      const range = doc.createRange();
      range.selectNodeContents(row);
      range.setEnd(node, offset);
      return point(index, Math.min(raw(lines[index]).length, range.toString().length));
    }
    // 커서는 사진 안에 들어가지 않는다. 여러 줄을 고르면 사진은 통째로 고른다.
    function keepOffEmbeds(anchor, focus) {
      if (!files) return;
      if (!order(anchor, focus)) {
        if (!embedAt(focus.row) || !lines[focus.row + 1]) return;
        anchor.row = ++focus.row;
        anchor.col = focus.col = 0;
        return;
      }
      const [a, b] = bounds({ anchor, focus });
      if (embedAt(a.row)) a.col = 0;
      if (embedAt(b.row)) b.col = raw(lines[b.row]).length;
    }
    function selection() {
      const sel = doc.getSelection();
      if (!sel?.rangeCount || !body.contains(sel.anchorNode) || !body.contains(sel.focusNode)) return saved;
      const anchor = location(sel.anchorNode, sel.anchorOffset), focus = location(sel.focusNode, sel.focusOffset);
      if (anchor && focus) {
        touched = true;
        keepOffEmbeds(anchor, focus);
        if (!collapsed({ anchor, focus }) || order(focus, saved.focus)) pending = null;
        saved = { anchor, focus };
      }
      return saved;
    }
    function at({ row, col }) {
      if (embedAt(row)) return [body, col ? row + 1 : row];
      const line = body.children[row], walker = doc.createTreeWalker(line, 4);
      let node;
      while ((node = walker.nextNode())) {
        if (col <= node.length) return [node, col];
        col -= node.length;
      }
      return [line, 0];
    }
    function place(sel, reveal = false) {
      saved = sel;
      if (doc.activeElement !== body) body.focus({ preventScroll: true });
      const selection = doc.getSelection();
      selection.setBaseAndExtent(...at(sel.anchor), ...at(sel.focus));
      if (!reveal) return;
      const range = doc.createRange();
      range.setStart(...at(sel.focus));
      range.collapse(true);
      // 쓴 만큼 늘어나는 편집면은 스스로 스크롤하지 않는다. 바깥 칸을 굴려 커서를 따라간다.
      let view = body;
      if (doc.defaultView.getComputedStyle(body).overflowY === 'visible') {
        do view = view.parentElement;
        while (view && !(view.scrollHeight > view.clientHeight && /auto|scroll/.test(doc.defaultView.getComputedStyle(view).overflowY)));
        if (!view) return;
      }
      const box = view.getBoundingClientRect();
      let rect = range.getBoundingClientRect();
      if (!rect.height) rect = body.children[sel.focus.row].getBoundingClientRect();
      if (rect.bottom > box.bottom - 10) view.scrollTop += rect.bottom - box.bottom + 10;
      else if (rect.top < box.top + 10) view.scrollTop -= box.top + 10 - rect.top;
    }
    const activeMask = sel => pending ?? maskAt(lines, sel);
    function refresh() {
      for (const node of body.querySelectorAll('.is-picked')) node.classList.remove('is-picked');
      if (picked != null) body.children[picked]?.classList.add('is-picked');
      const sel = saved, mask = activeMask(sel), level = lines[sel.focus.row].level, num = !!itemNum(lines, sel.focus.row);
      body.classList.toggle('is-empty', lines.length === 1 && !level && !lines[0].runs.length);
      for (const button of buttons) {
        const key = button.dataset.noteAction;
        if (key === 'list') button.setAttribute('aria-pressed', String(!!level && !num));
        else if (key === 'number') button.setAttribute('aria-pressed', String(num));
        else if (formats[key]) button.setAttribute('aria-pressed', String(!!(mask & formats[key])));
      }
    }

    // 한 글자마다 편집면 전체를 교체하지 않는다. 한글 조합 중에는 DOM을 건드리지 않는다.
    function draw(previous, sel, mask, nativeEdit = false, reveal = true) {
      if (body.children.length !== lines.length || body.childNodes.length !== lines.length || (nativeEdit && previous.length !== lines.length)) {
        paint();
      } else {
        for (let i = 0; i < lines.length; i++) {
          if (previous[i] === lines[i] && !nativeEdit) continue;
          const node = body.children[i], line = lines[i];
          if (embedAt(i) && node.dataset.name === embedAt(i)[2]) { fit(node, line); continue; }
          if (embedAt(i) || node.className !== 'note-line' || node.dataset.level !== String(line.level) || node.hasAttribute('data-soft') !== line.soft ||
              (node.dataset.num || '') !== String(line.num || '')) {
            node.outerHTML = renderLine(line, files, true);
          } else if (previous[i] !== line && node.innerHTML !== markup(line)) node.innerHTML = markup(line);
        }
      }
      // 조합이 끝난 직후 브라우저가 이미 같은 위치에 있으면 커서를 다시 놓지 않는다.
      // 다음 한글 음절의 조합이 바로 시작될 수 있다.
      const existing = nativeEdit && doc.activeElement === body && selection();
      if (nativeEdit && doc.activeElement !== body) saved = sel;
      else if (!existing || order(existing.anchor, sel.anchor) || order(existing.focus, sel.focus)) place(sel, reveal);
      pending = mask;
      refresh();
      onChange?.(getValue());
    }

    function commit(change, before, kind, mask = null, nativeEdit = false) {
      native = null;
      picked = null;
      change = { ...change, lines: renumber(lines, files ? withTail(change.lines) : change.lines) };
      const now = Date.now();
      const grouped = (kind === 'type' || kind === 'erase') && batch?.kind === kind && now - batch.time < 900 &&
        collapsed(before) && !order(batch.end, before.focus);
      if (!grouped) {
        undo.push({ lines, sel: before, mask: pending });
        if (undo.length > 100) undo.shift();
      }
      redo.length = 0;
      batch = { kind, time: now, end: change.sel.focus };
      const previous = lines;
      lines = change.lines;
      draw(previous, change.sel, mask, nativeEdit, kind !== 'size');
    }
    function history(back) {
      const from = back ? undo : redo, to = back ? redo : undo;
      if (!from.length) return;
      native = null;
      picked = null;
      to.push({ lines, sel: selection(), mask: pending });
      const state = from.pop(), previous = lines;
      lines = state.lines;
      batch = null;
      draw(previous, state.sel, state.mask);
    }
    function action(key) {
      if (composing) return;
      if (key === 'photo' || key === 'file') return files.pick(key);
      const sel = selection(), mask = activeMask(sel);
      if (formats[key]) {
        if (collapsed(sel)) {
          place(sel);
          pending = mask ^ formats[key];
          batch = null;
          refresh();
        } else commit({ lines: format(lines, sel, formats[key]), sel }, sel, 'format');
      } else {
        const next = changeList(lines, sel, key);
        if (next.some((line, i) => line.level !== lines[i].level || line.num !== lines[i].num)) commit({ lines: next, sel }, sel, 'list', collapsed(sel) ? mask : null);
        else place(sel);
      }
    }
    function insert(text, mode = 'input') {
      const sel = selection(), mask = activeMask(sel);
      const list = mode === 'input' && text === ' ' && marker(lines, sel);
      if (list) commit(list, sel, 'list', mask);
      else {
        commit(replace(lines, sel, text, mask, mode), sel, mode === 'paste' ? 'paste' : 'type', mask);
        // 따로 기록해 되돌리기나 백스페이스 한 번으로 친 글자가 그대로 돌아온다.
        const fixed = mode === 'input' && text.length === 1 && autofix(lines, saved, mask);
        if (fixed) commit(fixed, saved, 'auto', mask);
      }
    }
    function newLine(soft) {
      const sel = selection(), mask = activeMask(sel);
      commit(enter(lines, sel, soft, mask), sel, 'enter', mask);
    }
    function pick(row) {
      place(caret(row + 1, 0));
      picked = row;
      refresh();
    }
    function removeEmbed(row) {
      const next = lines.slice(0, row).concat(lines.slice(row + 1));
      commit({ lines: next.length ? next : [blank()], sel: caret(Math.min(row, next.length - 1), 0) }, selection(), 'embed');
    }
    function insertFiles(names) {
      if (composing) { waiting = (waiting || []).concat(names); return; }
      const sel = touched ? selection() : caret(lines.length - 1, raw(lines[lines.length - 1]).length);
      settle = true;
      commit(embed(lines, bounds(sel)[1], names), sel, 'embed');
    }
    function erase(back) {
      const sel = selection(), pos = sel.focus, line = lines[pos.row];
      let range = sel;
      if (collapsed(sel)) {
        if (back && batch?.kind === 'auto' && !order(batch.end, pos)) return history(true);
        if (back && !pos.col && line.level && !line.soft) return action('out');
        // 사진 옆에서 지우면 먼저 고르고, 한 번 더 누르면 뺀다.
        if (back && !pos.col && embedAt(pos.row - 1)) return pick(pos.row - 1);
        const content = raw(line);
        if (!back && pos.col === content.length && embedAt(pos.row + 1)) return pick(pos.row + 1);
        let target;
        if (back && !pos.col) {
          if (!pos.row) return;
          target = point(pos.row - 1, raw(lines[pos.row - 1]).length);
        } else if (!back && pos.col === content.length) {
          if (!lines[pos.row + 1]) return;
          target = point(pos.row + 1, 0);
        } else {
          const grapheme = letters.segment(content).containing(back ? pos.col - 1 : pos.col);
          target = point(pos.row, back ? grapheme.index : grapheme.index + grapheme.segment.length);
        }
        range = { anchor: pos, focus: target };
      }
      commit(replace(lines, range, '', 0), sel, 'erase');
    }

    // 조합은 브라우저에 맡기고 끝난 뒤 최종 차이만 한 번에 기록한다.
    // OS 받아쓰기, 맞춤법 교정 등 일반 insertText 이외의 입력도 이 경로로 받는다.
    function beginNative() {
      if (!native) {
        const sel = selection();
        native = { sel, mask: activeMask(sel) };
      }
    }
    function takeNative() {
      const { sel, mask } = native || { sel: saved, mask: activeMask(saved) };
      native = null;
      const oldText = lines.map(raw).join('\n');
      const newText = normalize([...body.childNodes].map(node => node.textContent).join('\n'));
      if (oldText === newText) {
        if (body.children.length !== lines.length || !body.firstElementChild?.classList.contains('note-line')) {
          paint();
          if (doc.activeElement === body) place(sel);
        }
        refresh();
        return;
      }
      let start = 0, end = oldText.length, tail = newText.length;
      const [a] = bounds(sel);
      const limit = lines.slice(0, a.row).reduce((n, row) => n + raw(row).length + 1, a.col);
      while (start < limit && start < tail && oldText[start] === newText[start]) start++;
      while (end > start && tail > start && oldText[end - 1] === newText[tail - 1]) { end--; tail--; }
      while (start < end && start < tail && oldText[start] === newText[start]) start++;
      const locate = index => {
        const parts = oldText.slice(0, index).split('\n');
        return point(parts.length - 1, parts[parts.length - 1].length);
      };
      const edit = { anchor: locate(start), focus: locate(end) };
      commit(replace(lines, edit, newText.slice(start, tail), mask), sel, 'type', mask, true);
    }

    // 도구 모음은 탭 한 번으로 지나가고, 내부에서는 화살표로 이동한다.
    buttons.forEach((button, i) => { button.tabIndex = i ? -1 : 0; });
    bar.addEventListener('keydown', event => {
      const i = buttons.indexOf(event.target);
      if (i < 0 || !['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
      event.preventDefault();
      const next = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1
        : (i + (event.key === 'ArrowRight' ? 1 : -1) + buttons.length) % buttons.length;
      buttons[i].tabIndex = -1;
      buttons[next].tabIndex = 0;
      buttons[next].focus();
    });
    bar.addEventListener('mousedown', event => event.preventDefault());
    bar.addEventListener('click', event => {
      const button = event.target.closest('button[data-note-action]');
      if (button) action(button.dataset.noteAction);
    });
    body.addEventListener('compositionstart', () => {
      beginNative();
      composing = true;
      body.classList.remove('is-empty');
    });
    body.addEventListener('compositionend', () => {
      composing = false;
      takeNative();
      if (waiting) { const names = waiting; waiting = null; insertFiles(names); }
    });
    if (files) {
      body.addEventListener('mousedown', event => {
        const node = event.target.closest('.note-embed');
        if (!node) { picked = null; return refresh(); }
        event.preventDefault();
        if (!composing) pick(Array.prototype.indexOf.call(body.children, node));
      });
      body.addEventListener('pointerdown', event => {
        const grip = event.target.closest('.note-embed-size'), node = grip?.parentNode;
        if (!node || composing || event.button) return;
        const style = doc.defaultView.getComputedStyle(body), full = body.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
        const from = node.getBoundingClientRect().width, x = event.clientX;
        let size = 0;
        const move = e => {
          size = Math.min(100, Math.max(15, Math.round((from + e.clientX - x) / full * 100)));
          node.style.width = size + '%';
          grip.dataset.size = size + '%';
        };
        const done = e => {
          grip.removeEventListener('pointermove', move);
          for (const type of ['pointerup', 'pointercancel']) grip.removeEventListener(type, done);
          delete grip.dataset.size;
          const row = Array.prototype.indexOf.call(body.children, node), line = lines[row];
          if (!line || !embedAt(row)) return;
          if (!size || e.type === 'pointercancel') return fit(node, line);
          const next = lines.slice();
          next[row] = embedLine(node.dataset.name, size);
          commit({ lines: next, sel: caret(row + 1, 0) }, saved, 'size');
          picked = row;
          refresh();
        };
        grip.setPointerCapture(event.pointerId);
        grip.addEventListener('pointermove', move);
        for (const type of ['pointerup', 'pointercancel']) grip.addEventListener(type, done);
      });
      body.addEventListener('click', event => {
        const node = event.target.closest('[data-embed="remove"]')?.closest('.note-embed');
        if (node) removeEmbed(Array.prototype.indexOf.call(body.children, node));
      });
      // 방금 넣은 사진이 뜨면서 커서를 화면 밖으로 밀어내지 않게 한다.
      body.addEventListener('load', () => {
        if (settle && !composing && doc.activeElement === body) place(saved, true);
        settle = false;
      }, true);
    }
    body.addEventListener('input', event => {
      if (!composing && !event.isComposing) takeNative();
    });
    body.addEventListener('beforeinput', event => {
      if (composing || event.isComposing || !event.cancelable) return beginNative();
      const type = event.inputType;
      const commands = { formatBold: 'bold', formatItalic: 'italic', formatUnderline: 'underline', formatStrikeThrough: 'strike', insertUnorderedList: 'list', insertOrderedList: 'number' };
      if (commands[type]) action(commands[type]);
      else if (type === 'insertText' && event.data != null) insert(event.data);
      else if (type === 'insertParagraph' || type === 'insertLineBreak') newLine(type === 'insertLineBreak');
      else if (type === 'deleteContentBackward' || type === 'deleteContentForward') erase(type === 'deleteContentBackward');
      else if (type === 'historyUndo' || type === 'historyRedo') history(type === 'historyUndo');
      else if (type === 'insertFromPaste' || type === 'insertFromDrop') {
        const text = event.dataTransfer?.getData('text/plain') || event.data;
        if (text) insert(text, 'paste');
      } else if (!type.startsWith('format')) return beginNative();
      event.preventDefault();
    });
    body.addEventListener('keydown', event => {
      if (composing || event.isComposing || event.keyCode === 229 || event.altKey) return;
      const ctrl = event.ctrlKey || event.metaKey, key = event.code || event.key;
      if (picked != null && !['Control', 'Shift', 'Meta'].includes(event.key)) {
        const row = picked;
        picked = null;
        refresh();
        if (event.key === 'Backspace' || event.key === 'Delete') {
          event.preventDefault();
          event.stopPropagation();
          return removeEmbed(row);
        }
      }
      // 브라우저의 전체 선택은 맨 앞에 놓인 사진을 빼놓는다.
      if (files && ctrl && !event.shiftKey && key === 'KeyA') {
        place({ anchor: point(0, 0), focus: point(lines.length - 1, raw(lines.at(-1)).length) });
        refresh();
      }
      else if (ctrl && key === 'KeyZ') history(!event.shiftKey);
      else if (ctrl && event.shiftKey && (key === 'Digit7' || key === 'Digit8')) action(key === 'Digit7' ? 'number' : 'list');
      else if (ctrl && key === 'KeyY') history(false);
      else if (ctrl && event.shiftKey && key === 'KeyX') action('strike');
      else if (ctrl && !event.shiftKey && ['KeyB', 'KeyI', 'KeyU'].includes(key)) action({ KeyB: 'bold', KeyI: 'italic', KeyU: 'underline' }[key]);
      else if (!ctrl && event.key === 'Tab' && lines[selection().focus.row].level) action(event.shiftKey ? 'out' : 'in');
      else if (!ctrl && event.key === 'Enter') newLine(event.shiftKey);
      else if (!ctrl && (event.key === 'Backspace' || event.key === 'Delete')) erase(event.key === 'Backspace');
      else return;
      event.preventDefault();
      event.stopPropagation();
    });
    for (const type of ['paste', 'drop']) body.addEventListener(type, event => {
      event.preventDefault();
      const attached = files && (event.clipboardData || event.dataTransfer)?.files;
      if (attached?.length && !composing && !(event.clipboardData || event.dataTransfer).getData('text/plain')) {
        if (type === 'paste') return files.add(attached);
        const range = doc.caretRangeFromPoint?.(event.clientX, event.clientY);
        if (range && body.contains(range.startContainer)) doc.getSelection().collapse(range.startContainer, range.startOffset);
        selection();
        return; // 놓은 파일은 화면 전체의 끌어다 놓기가 받아 이 자리에 넣는다 (project-files.js)
      }
      const text = (event.clipboardData || event.dataTransfer)?.getData('text/plain');
      if (text && !composing) insert(text, 'paste');
    });
    for (const type of ['copy', 'cut']) body.addEventListener(type, event => {
      if (composing || !event.clipboardData) return;
      const sel = selection();
      if (collapsed(sel)) return;
      const [a, b] = bounds(sel);
      const text = lines.slice(a.row, b.row + 1).map((line, i) => {
        const from = i ? 0 : a.col, to = a.row + i === b.row ? b.col : undefined;
        return (!from && to !== 0 ? prefix(line) : '') + raw(line).slice(from, to);
      }).join('\n');
      event.clipboardData.setData('text/plain', text);
      event.preventDefault();
      if (type === 'cut') erase(false);
    });
    function syncSelection() {
      if (!body.isConnected) return doc.removeEventListener('selectionchange', syncSelection);
      if (composing || native) return;
      selection();
      refresh();
    }
    body.addEventListener('focus', () => doc.addEventListener('selectionchange', syncSelection));
    body.addEventListener('blur', () => doc.removeEventListener('selectionchange', syncSelection));
    refresh();
    return { focus: () => { touched = true; place(saved); }, getValue, insertFiles, host };
  }

  const letters = new Intl.Segmenter('ko', { granularity: 'grapheme' });
  if (typeof module === 'object' && module.exports) {
    module.exports = { mount, html, append, withoutEmbeds, embedNames, model: { pack, renumber, autofix, embed, embedLine, read, plain, format, changeList, replace, enter, marker, caret, maskAt } };
  } else globalThis.NoteEditor = { mount, html, append, withoutEmbeds, embedNames };
})();
