// 긴 메모 전용 편집기. 저장된 HTML을 읽지 않는다. 각 행의 runs는 [문자열, 서식 비트]다.
(function () {
  'use strict';

  const MAX_LEVEL = 6;
  const formats = { bold: 1, italic: 2, underline: 4, strike: 8 };
  const normalize = value => typeof value === 'string' ? value.replace(/\r\n?/g, '\n') : '';
  const raw = line => line.runs.map(run => run[0]).join('');
  const prefix = line => !line.level || line.soft ? '' : '  '.repeat(line.level - 1) + '- ';
  const plain = lines => lines.map(line => prefix(line) + raw(line)).join('\n');
  const point = (row, col) => ({ row, col });
  const caret = (row, col) => ({ anchor: point(row, col), focus: point(row, col) });
  const order = (a, b) => a.row - b.row || a.col - b.col;
  const collapsed = sel => !order(sel.anchor, sel.focus);
  const bounds = sel => order(sel.anchor, sel.focus) > 0 ? [sel.focus, sel.anchor] : [sel.anchor, sel.focus];
  const escape = str => str.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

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
    const marker = /^((?:  ){0,5})- /.exec(text);
    return {
      level: marker ? marker[1].length / 2 + 1 : 0, soft: false,
      runs: runsOf([marker ? text.slice(marker[0].length) : text, mask]),
    };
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
      return rows.map(({ level, soft, runs }) => ({ level, soft, runs: runsOf(...runs) }));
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

  function renderLine(line) {
    return '<div class="note-line" data-level="' + line.level + '"' + (line.soft ? ' data-soft="1"' : '') + '>' + markup(line) + '</div>';
  }

  function html(text, rich) {
    return read(text, rich).map(renderLine).join('');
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
    const remove = action === 'list' && lines.slice(first, last + 1).every(line => line.level);
    const next = lines.slice();
    for (let i = first; i <= last; i++) {
      const level = lines[i].level;
      const value = action === 'list' ? (remove ? 0 : level || 1) : level + (action === 'in' ? 1 : -1);
      next[i] = { ...lines[i], level: Math.min(MAX_LEVEL, Math.max(0, value)) };
    }
    return next;
  }

  // 일반 입력·평문 붙여넣기·줄 나눔을 같은 방식으로 처리한다.
  // soft는 Shift+Enter로 같은 항목에 이어 쓴 줄이다.
  function replace(lines, sel, text, mask, mode = 'input') {
    const [a, b] = bounds(sel), left = lines[a.row], right = lines[b.row];
    const before = slice(left, 0, a.col), after = slice(right, b.col);
    const parts = normalize(text).split('\n');
    const inserted = parts.map((part, i) => {
      if (mode === 'paste' && (i || !a.col)) {
        const parsed = fromText(part, mask);
        if (parsed.level) return parsed;
      }
      return { level: left.level, soft: i ? mode === 'soft' : left.soft, runs: runsOf([part, mask]) };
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
      return { lines: changeList(lines, sel, 'list'), sel };
    }
    return replace(lines, sel, '\n', mask, soft ? 'soft' : 'enter');
  }

  function marker(lines, sel) {
    const { row, col } = sel.focus, line = lines[row];
    if (line.level || !collapsed(sel) || !/^(?:  ){0,5}-$/.test(raw(line).slice(0, col))) return null;
    const next = lines.slice(), level = (col + 1) / 2;
    next[row] = { level, soft: false, runs: slice(line, col) };
    for (let i = row + 1; next[i]?.soft; i++) next[i] = { ...next[i], level };
    return { lines: next, sel: caret(row, 0) };
  }

  const tools = [
    ['bold', '굵게', 'Ctrl+B', '<b>B</b>'],
    ['italic', '기울임', 'Ctrl+I', '<i>I</i>'],
    ['underline', '밑줄', 'Ctrl+U', '<u>U</u>'],
    ['strike', '취소선', 'Ctrl+Shift+X', '<s>S</s>'],
    ['list', '글머리 기호', '', 'M8 4h10M8 10h10M8 16h10M2 4h1M2 10h1M2 16h1'],
    ['out', '내어쓰기', 'Shift+Tab', 'M2 4h16M2 16h16M10 8h8M10 12h8M6 7l-3 3 3 3'],
    ['in', '들여쓰기', 'Tab', 'M2 4h16M2 16h16M10 8h8M10 12h8M3 7l3 3-3 3'],
  ];

  function toolbar() {
    return tools.map(([key, label, shortcut, icon]) => {
      const title = label + (shortcut ? ' (' + shortcut + ')' : '');
      const content = formats[key] ? icon : '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="' + icon + '"/></svg>';
      return (key === 'list' ? '<span class="note-divider" aria-hidden="true"></span>' : '') +
        '<button type="button" data-note-action="' + key + '" aria-label="' + label + '" title="' + title + '">' + content + '</button>';
    }).join('');
  }

  function mount(host, { text = '', rich, label, placeholder = '', onChange } = {}) {
    const doc = host.ownerDocument;
    let lines = read(text, rich), saved = caret(0, 0), pending = null;
    let composing = false, native = null, batch = null;
    const undo = [], redo = [];
    host.innerHTML = '<div class="note-editor"><div class="note-toolbar" role="toolbar" aria-label="메모 서식">' + toolbar() +
      '</div><div class="note-editor-body" contenteditable="true" role="textbox" aria-multiline="true"></div></div>';
    const body = host.querySelector('.note-editor-body'), bar = host.querySelector('.note-toolbar');
    const buttons = [...bar.querySelectorAll('button')];
    body.setAttribute('aria-label', label || placeholder || '메모');
    if (label) bar.setAttribute('aria-label', label + ' 서식');
    body.setAttribute('aria-placeholder', placeholder);
    body.dataset.placeholder = placeholder;
    body.innerHTML = lines.map(renderLine).join('');
    const getValue = () => ({ text: plain(lines), rich: { version: 1, lines } });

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
    function selection() {
      const sel = doc.getSelection();
      if (!sel?.rangeCount || !body.contains(sel.anchorNode) || !body.contains(sel.focusNode)) return saved;
      const anchor = location(sel.anchorNode, sel.anchorOffset), focus = location(sel.focusNode, sel.focusOffset);
      if (anchor && focus) {
        if (!collapsed({ anchor, focus }) || order(focus, saved.focus)) pending = null;
        saved = { anchor, focus };
      }
      return saved;
    }
    function at({ row, col }) {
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
      const sel = saved, mask = activeMask(sel), level = lines[sel.focus.row].level;
      body.classList.toggle('is-empty', lines.length === 1 && !level && !lines[0].runs.length);
      for (const button of buttons) {
        const key = button.dataset.noteAction;
        if (key === 'list' || formats[key]) button.setAttribute('aria-pressed', String(key === 'list' ? !!level : !!(mask & formats[key])));
      }
    }

    // 한 글자마다 편집면 전체를 교체하지 않는다. 한글 조합 중에는 DOM을 건드리지 않는다.
    function draw(previous, sel, mask, nativeEdit = false) {
      if (body.children.length !== lines.length || body.childNodes.length !== lines.length || (nativeEdit && previous.length !== lines.length)) {
        body.innerHTML = lines.map(renderLine).join('');
      } else {
        for (let i = 0; i < lines.length; i++) {
          if (previous[i] === lines[i] && !nativeEdit) continue;
          const node = body.children[i], line = lines[i];
          if (node.className !== 'note-line' || node.dataset.level !== String(line.level) || node.hasAttribute('data-soft') !== line.soft) {
            node.outerHTML = renderLine(line);
          } else if (previous[i] !== line && node.innerHTML !== markup(line)) node.innerHTML = markup(line);
        }
      }
      // 조합이 끝난 직후 브라우저가 이미 같은 위치에 있으면 커서를 다시 놓지 않는다.
      // 다음 한글 음절의 조합이 바로 시작될 수 있다.
      const existing = nativeEdit && doc.activeElement === body && selection();
      if (nativeEdit && doc.activeElement !== body) saved = sel;
      else if (!existing || order(existing.anchor, sel.anchor) || order(existing.focus, sel.focus)) place(sel, true);
      pending = mask;
      refresh();
      onChange?.(getValue());
    }

    function commit(change, before, kind, mask = null, nativeEdit = false) {
      native = null;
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
      draw(previous, change.sel, mask, nativeEdit);
    }
    function history(back) {
      const from = back ? undo : redo, to = back ? redo : undo;
      if (!from.length) return;
      native = null;
      to.push({ lines, sel: selection(), mask: pending });
      const state = from.pop(), previous = lines;
      lines = state.lines;
      batch = null;
      draw(previous, state.sel, state.mask);
    }
    function action(key) {
      if (composing) return;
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
        if (next.some((line, i) => line.level !== lines[i].level)) commit({ lines: next, sel }, sel, 'list', collapsed(sel) ? mask : null);
        else place(sel);
      }
    }
    function insert(text, mode = 'input') {
      const sel = selection(), mask = activeMask(sel);
      const list = mode === 'input' && text === ' ' && marker(lines, sel);
      if (list) commit(list, sel, 'list', mask);
      else commit(replace(lines, sel, text, mask, mode), sel, mode === 'paste' ? 'paste' : 'type', mask);
    }
    function newLine(soft) {
      const sel = selection(), mask = activeMask(sel);
      commit(enter(lines, sel, soft, mask), sel, 'enter', mask);
    }
    function erase(back) {
      const sel = selection(), pos = sel.focus, line = lines[pos.row];
      let range = sel;
      if (collapsed(sel)) {
        if (back && !pos.col && line.level && !line.soft) return action('out');
        const content = raw(line);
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
          body.innerHTML = lines.map(renderLine).join('');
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
    body.addEventListener('compositionend', () => { composing = false; takeNative(); });
    body.addEventListener('input', event => {
      if (!composing && !event.isComposing) takeNative();
    });
    body.addEventListener('beforeinput', event => {
      if (composing || event.isComposing || !event.cancelable) return beginNative();
      const type = event.inputType;
      const commands = { formatBold: 'bold', formatItalic: 'italic', formatUnderline: 'underline', formatStrikeThrough: 'strike', insertUnorderedList: 'list' };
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
      if (ctrl && key === 'KeyZ') history(!event.shiftKey);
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
    return { focus: () => place(saved), getValue };
  }

  const letters = new Intl.Segmenter('ko', { granularity: 'grapheme' });
  if (typeof module === 'object' && module.exports) {
    module.exports = { mount, html, model: { read, plain, format, changeList, replace, enter, marker, caret, maskAt } };
  } else globalThis.NoteEditor = { mount, html };
})();
