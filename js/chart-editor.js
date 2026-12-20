(function () {
  'use strict';

  const COLOR_HEX = { blue: '#42D9FF', red: '#FF5C7A', gold: '#FFD166' };
  const COLOR_RGB = { blue: '66,217,255', red: '255,92,122', gold: '255,209,102' };
  const APPROACH = { easy: 2.4, normal: 2.2, hard: 2.05, expert: 1.85, master: 1.7, insane: 1.55, another: 1.5 };
  const DIFF_KEYS = { easy: 'easy', normal: 'normal', hard: 'hard', expert: 'expert', master: 'master', insane: 'insane', another: 'another' };

  function $(sel, root) { return (root || document).querySelector(sel); }
  function $$(sel, root) { return Array.from((root || document).querySelectorAll(sel)); }
  function clamp(n, min, max) { return Math.max(min, Math.min(max, n)); }
  function fmtTime(sec) {
    const s = Math.max(0, Number(sec) || 0);
    const m = Math.floor(s / 60);
    const r = s - m * 60;
    return m + ':' + r.toFixed(1).padStart(4, '0');
  }
  function stemOf(name) {
    const base = String(name || '').split(/[\\/]/).pop();
    const i = base.lastIndexOf('.');
    return i >= 0 ? base.slice(0, i) : base;
  }
  function extOf(name) {
    const base = String(name || '').split(/[\\/]/).pop().toLowerCase();
    const i = base.lastIndexOf('.');
    return i >= 0 ? base.slice(i + 1) : '';
  }
  function slug(value) {
    return String(value || '').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
  }
  function copyNotes(notes) {
    return notes.map((n) => ({ beat: n.beat, endBeat: n.endBeat === undefined ? null : n.endBeat, lane: n.lane, type: n.type }));
  }
  function blobToDataURL(blob) {
    return new Promise((resolve, reject) => {
      const r = new FileReader();
      r.onload = () => resolve(String(r.result || ''));
      r.onerror = () => reject(r.error || new Error('文件读取失败'));
      r.readAsDataURL(blob);
    });
  }

  function createState() {
    return {
      audioBlob: null, audioType: '', audioUrl: '', audioName: '',
      coverBlob: null, coverType: '', coverUrl: '', coverName: '',
      duration: 0,
      title: '', artist: '', lyricist: '-', composer: '', singer: '-', charter: 'CHROMA PULSE',
      diffLabel: 'CUSTOM', level: 10, lanes: 4, colorMode: 'single', blockBars: 4,
      bpm: 120, offsetMs: 0, snap: 4,
      notes: [],
      tool: 'tap',
      viewBeat: 0, viewBeats: 16,
      follow: true,
      playing: false,
      savedSongId: '', savedChartId: '',
      blocks: [], palette: ['blue']
    };
  }

  let state = createState();
  let audio = null;
  let drag = null;
  let undoStack = [];
  let rafId = 0;
  let initialized = false;
  let els = {};
  let resizeObserver = null;

  /* ============================================================
     输入 / 状态同步
     ============================================================ */
  function numberInput(el, fallback, min, max) {
    if (!el || el.value.trim() === '') return fallback;
    const v = Number(el.value);
    if (!Number.isFinite(v)) return fallback;
    return clamp(v, min, max);
  }

  function getPalette() {
    if (state.colorMode === 'dual') return ['blue', 'red'];
    if (state.colorMode === 'triple') return ['blue', 'red', 'gold'];
    return ['blue'];
  }

  function syncFromFields() {
    state.title = els.title ? els.title.value.trim() : '';
    state.artist = els.artist ? els.artist.value.trim() : '';
    state.lyricist = els.lyricist ? els.lyricist.value.trim() : '-';
    state.composer = els.composer ? els.composer.value.trim() : '';
    state.singer = els.singer ? els.singer.value.trim() : '-';
    state.charter = els.charter ? els.charter.value.trim() : 'CHROMA PULSE';
    state.diffLabel = els.diffLabel ? (els.diffLabel.value.trim() || 'CUSTOM') : 'CUSTOM';
    state.level = numberInput(els.level, state.level, 1, 30);
    state.colorMode = els.colors ? els.colors.value : 'single';
    state.blockBars = numberInput(els.blockBars, state.blockBars, 1, 32);
    state.bpm = numberInput(els.bpm, state.bpm, 20, 400);
    state.offsetMs = numberInput(els.offset, state.offsetMs, -600000, 600000);
    state.snap = numberInput(els.snap, state.snap, 1, 16);
    if (state.lanes !== (els.lanes ? clamp(Number(els.lanes.value) || 4, 2, 8) : state.lanes)) {
      state.lanes = els.lanes ? clamp(Number(els.lanes.value) || 4, 2, 8) : state.lanes;
    }
    state.palette = getPalette();
    rebuildBlocks();
    if (els.blockBars) els.blockBars.disabled = state.colorMode === 'single';
  }

  function syncToFields() {
    if (!els.dialog) return;
    if (els.title) els.title.value = state.title;
    if (els.artist) els.artist.value = state.artist;
    if (els.lyricist) els.lyricist.value = state.lyricist;
    if (els.composer) els.composer.value = state.composer;
    if (els.singer) els.singer.value = state.singer;
    if (els.charter) els.charter.value = state.charter;
    if (els.diffLabel) els.diffLabel.value = state.diffLabel;
    if (els.level) els.level.value = String(state.level);
    if (els.lanes) els.lanes.value = String(state.lanes);
    if (els.colors) els.colors.value = state.colorMode;
    if (els.blockBars) { els.blockBars.value = String(state.blockBars); els.blockBars.disabled = state.colorMode === 'single'; }
    if (els.bpm) els.bpm.value = String(state.bpm);
    if (els.offset) els.offset.value = String(Math.round(state.offsetMs));
    if (els.snap) els.snap.value = String(state.snap);
    if (els.follow) els.follow.checked = !!state.follow;
    $$('.editor-tool', els.dialog).forEach((b) => {
      b.classList.toggle('is-active', b.dataset.editorTool === state.tool);
    });
    updateFileNames();
    updateNoteCount();
    updatePlayButton();
    updateTime();
  }

  function updateFileNames() {
    if (els.audioName) {
      els.audioName.textContent = state.audioBlob ? (state.audioName || '音频已载入') :
        (state.audioName ? '待导入：' + state.audioName : '未选择音频');
    }
    if (els.coverName) {
      els.coverName.textContent = state.coverBlob ? (state.coverName || '封面已载入') :
        (state.coverName ? '待导入：' + state.coverName : '未选择封面');
    }
  }

  function setStatus(text) {
    if (els.status) els.status.textContent = text;
  }

  function updateNoteCount() {
    if (els.noteCount) els.noteCount.textContent = state.notes.length + ' 个音符';
  }

  function updateTime() {
    if (!els.time) return;
    const cur = audio ? audio.currentTime : 0;
    els.time.textContent = fmtTime(cur) + ' / ' + fmtTime(state.duration);
  }

  function updatePlayButton() {
    if (els.play) els.play.textContent = state.playing ? '暂停' : '播放';
  }

  /* ============================================================
     时间 / 颜色块
     ============================================================ */
  function beatDur() { return 60 / (state.bpm || 120); }
  function beatToSec(beat) { return state.offsetMs / 1000 + beat * beatDur(); }
  function secToBeat(sec) { return (sec - state.offsetMs / 1000) / beatDur(); }
  function snapBeat(beat) { return Math.round(beat * state.snap) / state.snap; }

  function maxNoteTime() {
    let max = 0;
    for (const n of state.notes) {
      const t = beatToSec(n.endBeat != null ? n.endBeat : n.beat);
      if (t > max) max = t;
    }
    return max;
  }

  function effectiveDuration() {
    return Math.max(state.duration || 0, maxNoteTime() + 4, 8);
  }

  function blockLength() {
    return Math.max(1, state.blockBars) * 4 * beatDur();
  }

  function buildBlocks(duration, offsetSec) {
    const palette = getPalette();
    if (palette.length <= 1) return [[0, Math.max(0, duration), palette[0]]];
    const len = blockLength();
    const blocks = [];
    let firstEnd = offsetSec + len;
    if (firstEnd <= 0.5) firstEnd = len;
    firstEnd = Math.min(duration, firstEnd);
    blocks.push([0, Math.max(0, firstEnd), palette[0]]);
    let pos = firstEnd;
    let k = 1;
    while (pos < duration - 1e-6) {
      const end = Math.min(duration, pos + len);
      blocks.push([pos, end, palette[k % palette.length]]);
      pos = end;
      k++;
    }
    return blocks;
  }

  function rebuildBlocks() {
    state.palette = getPalette();
    state.blocks = buildBlocks(effectiveDuration(), state.offsetMs / 1000);
  }

  function blockAtTime(time) {
    if (!state.blocks.length) return 'blue';
    let color = state.blocks[0][2];
    for (const b of state.blocks) {
      if (time >= b[0] - 1e-6) color = b[2];
      else break;
    }
    return color;
  }

  function noteColor(n) {
    return blockAtTime(beatToSec(n.beat));
  }

  function isValidBeat(beat) {
    if (!(state.duration > 0)) return true;
    const t = beatToSec(beat);
    return t >= -0.0001 && t <= state.duration + 0.0001;
  }

  /* ============================================================
     音符操作
     ============================================================ */
  function pushUndo() {
    undoStack.push(JSON.stringify(copyNotes(state.notes)));
    if (undoStack.length > 60) undoStack.shift();
  }

  function undo() {
    if (!undoStack.length) {
      setStatus('没有可以撤销的操作。');
      return;
    }
    const prior = undoStack.pop();
    try { state.notes = JSON.parse(prior); } catch (err) { state.notes = []; }
    updateNoteCount();
    setStatus('已撤销。');
    render();
  }

  function noteAtTap(lane, beat) {
    return state.notes.find((n) => n.lane === lane && n.type !== 'hold' && Math.abs(n.beat - beat) < 1e-6);
  }

  function holdCovering(lane, beat) {
    return state.notes.find((n) => n.lane === lane && n.type === 'hold' && beat >= n.beat - 1e-6 && beat <= n.endBeat + 1e-6);
  }

  function overlaps(lane, start, end) {
    return state.notes.some((n) => {
      if (n.lane !== lane) return false;
      const nEnd = n.type === 'hold' ? n.endBeat : n.beat;
      return start < nEnd - 1e-6 && end > n.beat + 1e-6;
    });
  }

  function toggleTap(lane, beat) {
    if (!isValidBeat(beat)) {
      setStatus('这个位置超出了音频范围。');
      return;
    }
    const existing = noteAtTap(lane, beat);
    if (existing) {
      pushUndo();
      state.notes = state.notes.filter((n) => n !== existing);
    } else if (holdCovering(lane, beat)) {
      setStatus('同一轨道已有长条覆盖这里。');
      return;
    } else {
      pushUndo();
      state.notes.push({ beat, endBeat: null, lane, type: state.tool === 'light' ? 'light' : 'tap' });
    }
    updateNoteCount();
    render();
  }

  function addHold(lane, startBeat, endBeat) {
    let a = startBeat;
    let b = endBeat;
    if (b < a) { const t = a; a = b; b = t; }
    const minLen = 0.25;
    if (b - a < minLen) {
      setStatus('长条至少需要拖动 1/4 拍。');
      return;
    }
    if (!isValidBeat(a) || !isValidBeat(b)) {
      setStatus('长条超出了音频范围。');
      return;
    }
    if (overlaps(lane, a, b)) {
      setStatus('这条轨道在这个范围内已有音符。');
      return;
    }
    pushUndo();
    state.notes.push({ beat: a, endBeat: b, lane, type: 'hold' });
    updateNoteCount();
    render();
  }

  function eraseAt(lane, beat) {
    let best = -1;
    let bestDist = Infinity;
    for (let i = 0; i < state.notes.length; i++) {
      const n = state.notes[i];
      if (n.lane !== lane) continue;
      const nEnd = n.type === 'hold' ? n.endBeat : n.beat;
      const dist = beat < n.beat ? n.beat - beat : (beat > nEnd ? beat - nEnd : 0);
      if (dist < bestDist) { bestDist = dist; best = i; }
    }
    const tolerance = 0.5 / state.snap;
    if (best >= 0 && bestDist <= tolerance) {
      state.notes.splice(best, 1);
      updateNoteCount();
      render();
      return true;
    }
    return false;
  }

  /* ============================================================
     音频 / 封面 / Malody
     ============================================================ */
  async function waitAudioMeta(el) {
    return new Promise((resolve, reject) => {
      let done = false;
      const timer = window.setTimeout(() => finish(new Error('音频元数据读取超时')), 20000);
      function finish(err) {
        if (done) return;
        done = true;
        window.clearTimeout(timer);
        el.removeEventListener('loadedmetadata', onMeta);
        el.removeEventListener('error', onError);
        if (err) reject(err); else resolve(el.duration);
      }
      const onMeta = () => finish(null);
      const onError = () => finish(new Error('音频无法解码'));
      el.addEventListener('loadedmetadata', onMeta);
      el.addEventListener('error', onError);
      try { el.load(); } catch (err) { finish(err); }
    });
  }

  async function loadAudioFile(file) {
    if (!file) return;
    try {
      const info = await window.ChromaImport.normalizeAudioFile(file);
      if (audio) audio.pause();
      state.playing = false;
      state.audioBlob = info.blob;
      state.audioType = info.type;
      state.audioName = file.name;
      state.audioUrl = URL.createObjectURL(info.blob);
      const next = new Audio();
      next.preload = 'auto';
      next.src = state.audioUrl;
      const save = window.__chroma && window.__chroma.getSave ? window.__chroma.getSave() : null;
      next.volume = save && save.settings ? Number(save.settings.volume) : 0.8;
      audio = next;
      const duration = await waitAudioMeta(audio);
      state.duration = Number.isFinite(duration) ? duration : 0;
      audio.addEventListener('ended', () => {
        state.playing = false;
        updatePlayButton();
        setStatus('播放结束。');
      });
      if (!state.title) state.title = stemOf(file.name);
      rebuildBlocks();
      syncToFields();
      setStatus('音频已载入：' + file.name + '（' + fmtTime(state.duration) + '）。设置 BPM 和拍点 0 后即可开始编辑。');
      render();
    } catch (err) {
      setStatus('音频载入失败：' + (err && err.message ? err.message : '未知错误'));
    }
  }

  async function loadCoverFile(file) {
    if (!file) return;
    try {
      const info = await window.ChromaImport.normalizeImageFile(file);
      state.coverBlob = info.blob;
      state.coverType = info.type;
      state.coverName = file.name;
      state.coverUrl = URL.createObjectURL(info.blob);
      updateFileNames();
      setStatus('封面已载入：' + file.name);
    } catch (err) {
      setStatus('封面载入失败：' + (err && err.message ? err.message : '未知错误'));
    }
  }

  async function loadMalodyFile(file) {
    if (!file) return;
    try {
      let text = '';
      let name = file.name;
      const ext = extOf(file.name);
      if (ext === 'mc') {
        text = await file.text();
      } else {
        const entries = await window.ChromaImport.unzip(await file.arrayBuffer());
        const mc = entries.find((e) => /\.mc$/i.test(e.name));
        if (!mc) throw new Error('压缩包里没有 .mc 文件');
        name = mc.name;
        text = new TextDecoder('utf-8').decode(mc.data);
      }
      const parsed = window.ChromaImport.parseMalodyText(text, name);
      const previousAudioName = state.audioBlob ? state.audioName : '';
      const previousCoverName = state.coverBlob ? state.coverName : '';
      if (audio) audio.pause();
      state.playing = false;
      state.title = parsed.title;
      state.artist = parsed.artist;
      state.lyricist = '-';
      state.composer = parsed.artist;
      state.singer = '-';
      state.charter = parsed.creator;
      state.diffLabel = parsed.label;
      state.level = parsed.level;
      state.lanes = parsed.lanes;
      state.colorMode = 'single';
      state.blockBars = 4;
      state.bpm = parsed.bpm;
      state.offsetMs = -parsed.offsetMs;
      state.snap = 4;
      state.notes = parsed.notes.map((n) => ({
        beat: n.beat,
        endBeat: n.type === 'hold' ? n.endBeat : null,
        lane: n.lane,
        type: n.type === 'hold' ? 'hold' : 'tap'
      }));
      state.audioName = previousAudioName || parsed.sound || '';
      state.coverName = previousCoverName || parsed.background || '';
      state.savedSongId = '';
      state.savedChartId = '';
      state.tool = 'tap';
      state.viewBeat = Math.min(0, ...state.notes.map((n) => n.beat).concat([0])) - 1;
      state.viewBeats = 16;
      undoStack = [];
      rebuildBlocks();
      syncToFields();
      updateNoteCount();
      setStatus('已载入 Malody 谱面：' + parsed.version + '，' + parsed.notes.length + ' 个音符' +
        (parsed.bpmChanged ? '；变速谱面在制谱器中只使用第一段 BPM。' : '') +
        '。请选择音频/封面后保存或导出。');
      render();
    } catch (err) {
      setStatus('Malody 谱面载入失败：' + (err && err.message ? err.message : '未知错误'));
    }
  }

  function newProject(confirm) {
    if (confirm && (state.notes.length || state.audioBlob) && !window.confirm('新建会清空当前制谱器里的音频、封面、信息和音符，确定吗？')) return;
    if (audio) audio.pause();
    state = createState();
    audio = null;
    drag = null;
    undoStack = [];
    if (els.audioFile) els.audioFile.value = '';
    if (els.coverFile) els.coverFile.value = '';
    if (els.loadMalody) els.loadMalody.value = '';
    syncToFields();
    rebuildBlocks();
    updateNoteCount();
    updateTime();
    updatePlayButton();
    setStatus('导入音频后点击画布放置音符，拖动可画长条。');
    render();
  }

  /* ============================================================
     播放
     ============================================================ */
  function togglePlay() {
    if (!audio) {
      setStatus('请先导入音频。');
      return;
    }
    if (state.playing) {
      audio.pause();
      state.playing = false;
      updatePlayButton();
      return;
    }
    if (state.duration > 0 && audio.currentTime >= state.duration - 0.05) audio.currentTime = 0;
    const p = audio.play();
    if (p && typeof p.then === 'function') {
      p.then(() => { state.playing = true; updatePlayButton(); }).catch(() => {
        state.playing = false;
        updatePlayButton();
        setStatus('浏览器阻止了音频播放，请再点一次播放。');
      });
    } else {
      state.playing = true;
      updatePlayButton();
    }
  }

  function setFollowFromView() {
    if (els.follow) els.follow.checked = false;
    state.follow = false;
  }

  function keepFollow() {
    if (!state.playing || !audio || !state.follow) return;
    const beat = secToBeat(audio.currentTime);
    const rel = (beat - state.viewBeat) / state.viewBeats;
    if (rel > 0.86 || rel < 0.08) {
      state.viewBeat = beat - state.viewBeats * 0.25;
    }
  }

  /* ============================================================
     画布几何 / 尺寸
     ============================================================ */
  function canvasRect() {
    const c = els.canvas;
    const wrap = els.canvasWrap;
    if (!c || !wrap) return null;
    const W = Math.max(1, wrap.clientWidth);
    const H = Math.max(1, wrap.clientHeight);
    return { W, H };
  }

  function layout() {
    const r = canvasRect();
    if (!r) return null;
    const left = 48;
    const right = 12;
    const top = 28;
    const bottom = 12;
    const plotW = Math.max(10, r.W - left - right);
    const plotH = Math.max(10, r.H - top - bottom);
    const laneW = plotW / state.lanes;
    return { W: r.W, H: r.H, left, right, top, bottom, plotW, plotH, laneW };
  }

  function resizeCanvas() {
    if (!els.canvas) return;
    const r = canvasRect();
    if (!r) return;
    const dpr = window.devicePixelRatio || 1;
    const w = Math.max(1, Math.round(r.W * dpr));
    const h = Math.max(1, Math.round(r.H * dpr));
    if (els.canvas.width !== w || els.canvas.height !== h) {
      els.canvas.width = w;
      els.canvas.height = h;
    }
  }

  function beatToY(beat, L) { return L.top + ((beat - state.viewBeat) / state.viewBeats) * L.plotH; }
  function yToBeat(y, L) { return state.viewBeat + ((y - L.top) / L.plotH) * state.viewBeats; }
  function laneAtX(x, L) { return Math.floor((x - L.left) / L.laneW); }

  /* ============================================================
     绘制
     ============================================================ */
  function drawNote(ctx, n, L) {
    const y = beatToY(n.beat, L);
    const color = noteColor(n);
    const cx = L.left + (n.lane + 0.5) * L.laneW;
    const w = Math.max(12, L.laneW * 0.62);
    const h = Math.min(18, Math.max(10, L.plotH / state.viewBeats * 0.42));
    if (n.type === 'hold') {
      const ye = beatToY(n.endBeat != null ? n.endBeat : n.beat, L);
      const top = Math.min(y, ye);
      const bottom = Math.max(y, ye);
      ctx.fillStyle = 'rgba(' + (COLOR_RGB[color] || COLOR_RGB.blue) + ',.22)';
      ctx.fillRect(cx - w * 0.24, top, w * 0.48, Math.max(4, bottom - top));
      ctx.strokeStyle = 'rgba(' + (COLOR_RGB[color] || COLOR_RGB.blue) + ',.7)';
      ctx.lineWidth = 1;
      ctx.strokeRect(cx - w * 0.24 + 0.5, top + 0.5, w * 0.48 - 1, Math.max(3, bottom - top - 1));
      ctx.fillStyle = COLOR_HEX[color] || COLOR_HEX.blue;
      roundRect(ctx, cx - w / 2, y - h / 2, w, h, Math.min(w, h) / 2);
      ctx.fill();
      ctx.fillStyle = 'rgba(255,255,255,.25)';
      ctx.fillRect(cx - w * 0.22, y - h * 0.12, w * 0.44, 1);
      return;
    }
    if (n.type === 'light') {
      const s = Math.max(12, Math.min(w, 20));
      ctx.fillStyle = 'rgba(' + (COLOR_RGB[color] || COLOR_RGB.blue) + ',.25)';
      ctx.beginPath();
      ctx.moveTo(cx, y - s * 0.62);
      ctx.lineTo(cx + s * 0.62, y);
      ctx.lineTo(cx, y + s * 0.62);
      ctx.lineTo(cx - s * 0.62, y);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = COLOR_HEX[color] || COLOR_HEX.blue;
      ctx.lineWidth = 2;
      ctx.stroke();
      return;
    }
    ctx.fillStyle = COLOR_HEX[color] || COLOR_HEX.blue;
    roundRect(ctx, cx - w / 2, y - h / 2, w, h, Math.min(w, h) / 2);
    ctx.fill();
    ctx.fillStyle = 'rgba(0,0,0,.18)';
    roundRect(ctx, cx - w / 2, y - h / 2, w, h * 0.42, Math.min(w, h) / 2);
    ctx.fill();
  }

  function roundRect(ctx, x, y, w, h, r) {
    const rr = Math.min(r, Math.abs(w) / 2, Math.abs(h) / 2);
    ctx.beginPath();
    ctx.moveTo(x + rr, y);
    ctx.arcTo(x + w, y, x + w, y + h, rr);
    ctx.arcTo(x + w, y + h, x, y + h, rr);
    ctx.arcTo(x, y + h, x, y, rr);
    ctx.arcTo(x, y, x + w, y, rr);
    ctx.closePath();
  }

  function render() {
    if (!els.canvas) return;
    const L = layout();
    if (!L) return;
    resizeCanvas();
    const c = els.canvas;
    const ctx = c.getContext('2d');
    const dpr = window.devicePixelRatio || 1;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const W = L.W;
    const H = L.H;
    const plotX = L.left;
    const plotW = L.plotW;
    const plotTop = L.top;
    const plotH = L.plotH;
    const bottom = L.H - L.bottom;

    ctx.clearRect(0, 0, W, H);
    ctx.fillStyle = '#070B15';
    ctx.fillRect(0, 0, W, H);

    // 颜色块底色
    if (state.blocks.length) {
      for (const block of state.blocks) {
        const b0 = secToBeat(block[0]);
        const b1 = secToBeat(block[1]);
        const y0 = beatToY(b0, L);
        const y1 = beatToY(b1, L);
        if (y1 < plotTop - 2 || y0 > bottom + 2) continue;
        ctx.fillStyle = 'rgba(' + (COLOR_RGB[block[2]] || COLOR_RGB.blue) + ',.075)';
        ctx.fillRect(plotX, Math.max(plotTop, y0), plotW, Math.max(2, Math.min(bottom, y1) - Math.max(plotTop, y0)));
      }
    }

    // 轨道列
    for (let lane = 0; lane < state.lanes; lane++) {
      if (lane % 2 === 1) {
        ctx.fillStyle = 'rgba(255,255,255,.018)';
        ctx.fillRect(plotX + lane * L.laneW, plotTop, L.laneW, plotH);
      }
    }

    // 超出音频有效区的位置
    if (state.duration > 0) {
      const minB = secToBeat(0);
      const maxB = secToBeat(state.duration);
      const yMin = beatToY(minB, L);
      const yMax = beatToY(maxB, L);
      if (yMin > plotTop) {
        ctx.fillStyle = 'rgba(255,92,122,.08)';
        ctx.fillRect(plotX, plotTop, plotW, Math.min(plotH, yMin - plotTop));
      }
      if (yMax < bottom) {
        ctx.fillStyle = 'rgba(255,92,122,.08)';
        ctx.fillRect(plotX, Math.max(plotTop, yMax), plotW, Math.min(plotH, bottom - Math.max(plotTop, yMax)));
      }
      if (yMax >= plotTop && yMax <= bottom) {
        ctx.strokeStyle = 'rgba(255,92,122,.55)';
        ctx.setLineDash([4, 4]);
        ctx.beginPath();
        ctx.moveTo(plotX, yMax + 0.5);
        ctx.lineTo(plotX + plotW, yMax + 0.5);
        ctx.stroke();
        ctx.setLineDash([]);
      }
    }

    // 拍线网格
    const snap = Math.max(1, state.snap);
    const first = Math.floor((state.viewBeat - 1 / snap) * snap) / snap;
    const last = state.viewBeat + state.viewBeats + 1 / snap;
    for (let i = Math.round(first * snap); i <= Math.round(last * snap); i++) {
      const beat = i / snap;
      const y = beatToY(beat, L);
      if (y < plotTop - 2 || y > bottom + 2) continue;
      const isBeat = Math.abs(beat - Math.round(beat)) < 1e-6;
      const isBar = Math.abs((beat / 4) - Math.round(beat / 4)) < 1e-6;
      if (isBar) {
        ctx.strokeStyle = 'rgba(255,255,255,.17)';
        ctx.lineWidth = 1.4;
      } else if (isBeat) {
        ctx.strokeStyle = 'rgba(255,255,255,.085)';
        ctx.lineWidth = 1;
      } else {
        ctx.strokeStyle = 'rgba(255,255,255,.035)';
        ctx.lineWidth = 1;
      }
      ctx.beginPath();
      ctx.moveTo(plotX, y + 0.5);
      ctx.lineTo(plotX + plotW, y + 0.5);
      ctx.stroke();
      if (isBeat) {
        ctx.fillStyle = 'rgba(255,255,255,.36)';
        ctx.font = '10px system-ui, sans-serif';
        ctx.textAlign = 'right';
        ctx.textBaseline = 'middle';
        ctx.fillText(String(Math.round(beat)), plotX - 7, y);
      }
    }

    // 轨道分隔线
    ctx.strokeStyle = 'rgba(255,255,255,.09)';
    ctx.lineWidth = 1;
    for (let lane = 0; lane <= state.lanes; lane++) {
      const x = plotX + lane * L.laneW;
      ctx.beginPath();
      ctx.moveTo(x + 0.5, plotTop);
      ctx.lineTo(x + 0.5, bottom);
      ctx.stroke();
    }

    // 轨道标题
    ctx.fillStyle = 'rgba(255,255,255,.55)';
    ctx.font = '10px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (let lane = 0; lane < state.lanes; lane++) {
      ctx.fillText(String(lane + 1), plotX + (lane + 0.5) * L.laneW, 14);
    }
    ctx.fillStyle = 'rgba(255,255,255,.3)';
    ctx.textAlign = 'left';
    ctx.fillText('拍', 10, 14);

    // 音符（裁剪到绘图区）
    ctx.save();
    ctx.beginPath();
    ctx.rect(plotX, plotTop, plotW, plotH);
    ctx.clip();
    for (const n of state.notes) {
      const y = beatToY(n.beat, L);
      const yEnd = n.type === 'hold' ? beatToY(n.endBeat != null ? n.endBeat : n.beat, L) : y;
      if (Math.min(y, yEnd) > bottom + 20 || Math.max(y, yEnd) < plotTop - 20) continue;
      drawNote(ctx, n, L);
    }
    if (drag && drag.type === 'hold') {
      const a = beatToY(Math.min(drag.startBeat, drag.endBeat), L);
      const b = beatToY(Math.max(drag.startBeat, drag.endBeat), L);
      const cx = plotX + (drag.lane + 0.5) * L.laneW;
      ctx.fillStyle = 'rgba(66,217,255,.18)';
      ctx.fillRect(cx - 4, a, 8, Math.max(2, b - a));
      ctx.strokeStyle = 'rgba(66,217,255,.8)';
      ctx.strokeRect(cx - 4 + 0.5, a + 0.5, 7, Math.max(1, b - a - 1));
    }
    ctx.restore();

    // 播放头
    const playBeat = secToBeat(audio ? audio.currentTime : 0);
    const py = beatToY(playBeat, L);
    if (py >= plotTop && py <= bottom) {
      ctx.strokeStyle = 'rgba(255,255,255,.85)';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(plotX, py + 0.5);
      ctx.lineTo(plotX + plotW, py + 0.5);
      ctx.stroke();
      ctx.fillStyle = '#fff';
      ctx.beginPath();
      ctx.moveTo(plotX - 6, py);
      ctx.lineTo(plotX, py - 4);
      ctx.lineTo(plotX, py + 4);
      ctx.closePath();
      ctx.fill();
    }

    // 边框
    ctx.strokeStyle = 'rgba(255,255,255,.12)';
    ctx.lineWidth = 1;
    ctx.strokeRect(L.left + 0.5, L.top + 0.5, plotW - 1, plotH - 1);

    if (!audio) {
      ctx.fillStyle = 'rgba(255,255,255,.7)';
      ctx.font = '700 15px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('先导入音频', plotX + plotW / 2, plotTop + plotH / 2);
    }
  }

  /* ============================================================
     画布交互
     ============================================================ */
  function point(e) {
    const c = els.canvas;
    const rect = c.getBoundingClientRect();
    const x = (e.clientX - rect.left) * (c.clientWidth / Math.max(1, rect.width));
    const y = (e.clientY - rect.top) * (c.clientHeight / Math.max(1, rect.height));
    return { x, y };
  }

  function pointerPosition(e) {
    const L = layout();
    if (!L) return null;
    const p = point(e);
    if (p.x < L.left || p.x > L.left + L.plotW || p.y < L.top || p.y > L.top + L.plotH) return null;
    const lane = clamp(laneAtX(p.x, L), 0, state.lanes - 1);
    const beat = snapBeat(yToBeat(p.y, L));
    return { lane, beat, L };
  }

  function onPointerDown(e) {
    if (e.button !== undefined && e.button !== 0) return;
    const pos = pointerPosition(e);
    if (!pos) return;
    e.preventDefault();
    els.canvas.setPointerCapture && els.canvas.setPointerCapture(e.pointerId);
    if (state.tool === 'erase') {
      pushUndo();
      drag = { type: 'erase', lane: pos.lane, startBeat: pos.beat, pointerId: e.pointerId };
      eraseAt(pos.lane, pos.beat);
      return;
    }
    if (state.tool === 'hold') {
      drag = { type: 'hold', lane: pos.lane, startBeat: pos.beat, endBeat: pos.beat, pointerId: e.pointerId };
      render();
      return;
    }
    toggleTap(pos.lane, pos.beat);
  }

  function onPointerMove(e) {
    if (!drag || drag.pointerId !== e.pointerId) return;
    const L = layout();
    if (!L) return;
    const p = point(e);
    const lane = clamp(laneAtX(p.x, L), 0, state.lanes - 1);
    const beat = snapBeat(yToBeat(p.y, L));
    if (drag.type === 'hold') {
      drag.endBeat = beat;
      render();
    } else if (drag.type === 'erase') {
      drag.lane = lane;
      eraseAt(lane, beat);
    }
  }

  function onPointerUp(e) {
    if (!drag || drag.pointerId !== e.pointerId) return;
    const L = layout();
    if (L) {
      const p = point(e);
      const beat = snapBeat(yToBeat(p.y, L));
      if (drag.type === 'hold') {
        drag.endBeat = beat;
        addHold(drag.lane, drag.startBeat, drag.endBeat);
      }
    }
    drag = null;
    if (els.canvas && els.canvas.releasePointerCapture) {
      try { els.canvas.releasePointerCapture(e.pointerId); } catch (err) { /* ignore */ }
    }
    render();
  }

  function onWheel(e) {
    if (!els.canvas || !els.dialog.open) return;
    const L = layout();
    if (!L) return;
    e.preventDefault();
    const delta = e.deltaY || e.deltaX || 0;
    state.viewBeat += (delta / L.plotH) * state.viewBeats * 0.5;
    setFollowFromView();
    render();
  }

  /* ============================================================
     工程构建 / 导出
     ============================================================ */
  function buildProject() {
    syncFromFields();
    if (!state.audioBlob) return { error: '请先导入音频文件。' };
    if (!state.title) return { error: '请填写曲目标题。' };
    if (!state.notes.length) return { error: '至少放置一个音符。' };
    if (!(state.bpm > 0)) return { error: 'BPM 必须大于 0。' };
    const duration = state.duration;
    if (!(duration > 0)) return { error: '音频时长无效。' };
    const offsetSec = state.offsetMs / 1000;
    const beat = 60 / state.bpm;
    const rows = [];
    let skipped = 0;
    for (const n of state.notes) {
      let start = offsetSec + n.beat * beat;
      let end = n.endBeat != null ? offsetSec + n.endBeat * beat : start;
      if (end < start) { const t = start; start = end; end = t; }
      if (start < -0.0001 || start > duration + 0.01) { skipped++; continue; }
      start = Math.max(0, start);
      end = Math.min(duration, Math.max(start, end));
      let type = 'tap';
      if (n.type === 'hold' && end > start + 0.001) type = 'hold';
      else if (n.type === 'light') type = 'light';
      rows.push([Math.round(start * 10000) / 10000, n.lane, type, Math.round((type === 'hold' ? end : start) * 10000) / 10000]);
    }
    if (!rows.length) return { error: '所有音符都位于音频范围之外，请调整拍点或音符位置。' };
    rows.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    const lastEnd = rows.reduce((m, r) => Math.max(m, r[3]), 0);
    const endTime = Math.min(duration, lastEnd + 2.2);
    const id = state.savedSongId || ('custom_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 6));
    state.savedSongId = id;
    state.savedChartId = id + '-custom-normal';
    const label = state.diffLabel || 'CUSTOM';
    const level = state.level;
    const chartDesc = state.lanes + 'K ' + label + ' Lv.' + level;
    const colors = getPalette();
    const blocks = buildBlocks(duration, offsetSec);
    const approach = APPROACH[DIFF_KEYS[String(label).toLowerCase()]] || 1.8;
    const chart = {
      songId: id,
      difficulty: 'custom',
      difficultyLabel: label,
      level,
      charter: state.charter || 'CHROMA PULSE',
      lanes: state.lanes,
      colors,
      bpm: state.bpm,
      beatOffset: Math.round(offsetSec * 10000) / 10000,
      bars: Math.max(1, Math.round(duration / (4 * beat))),
      duration: Math.round(duration * 10000) / 10000,
      endTime: Math.round(endTime * 10000) / 10000,
      blocks,
      notes: rows,
      desc: chartDesc
    };
    const song = {
      id,
      title: state.title,
      en: state.artist || '',
      lyricist: state.lyricist || '-',
      composer: state.composer || state.artist || '-',
      singer: state.singer || '-',
      charter: state.charter || 'CHROMA PULSE',
      bpm: state.bpm,
      beatOffset: Math.round(offsetSec * 10000) / 10000,
      duration: Math.round(duration * 10000) / 10000,
      audio: state.audioUrl,
      cover: state.coverUrl || '',
      audioName: state.audioName || '',
      coverName: state.coverName || '',
      boss: false,
      another: false,
      imported: true,
      source: 'editor',
      defaultDiff: 'custom',
      difficulties: ['custom'],
      levels: { custom: level },
      diffInfo: {
        custom: {
          label,
          desc: chartDesc,
          approach
        }
      }
    };
    const record = {
      id,
      song: Object.assign({}, song, { audio: '', cover: '' }),
      charts: [chart],
      audioBlob: state.audioBlob,
      coverBlob: state.coverBlob,
      audioType: state.audioType,
      coverType: state.coverType,
      createdAt: Date.now(),
      source: 'editor'
    };
    return { song, chart, record, chartId: state.savedChartId, skipped, rows: rows.length, colors, blocks };
  }

  async function saveProject() {
    syncFromFields();
    const project = buildProject();
    if (project.error) {
      setStatus('保存失败：' + project.error);
      return null;
    }
    try {
      await window.ChromaImport.saveRecord(project.record);
      window.__chroma.addSongPackage(project.song, [project.chart]);
      setStatus('已保存到游戏：' + project.song.title + ' / ' + state.lanes + 'K ' + state.diffLabel + ' Lv.' + state.level +
        '（' + project.rows + ' 个音符' + (project.skipped ? '，跳过 ' + project.skipped + ' 个范围外音符' : '') + '）。');
      return project;
    } catch (err) {
      setStatus('保存失败：' + (err && err.message ? err.message : '未知错误'));
      return null;
    }
  }

  function beatArray(beat) {
    const den = 288;
    let n = Math.round(beat * den);
    let whole = Math.floor(n / den);
    let rem = n - whole * den;
    if (rem < 0) { rem += den; whole -= 1; }
    if (rem === 0) return [whole, 0, 1];
    const gcd = (a, b) => { while (b) { const t = a % b; a = b; b = t; } return a; };
    const g = gcd(rem, den);
    return [whole, rem / g, den / g];
  }

  function malodyData() {
    syncFromFields();
    if (!state.title) return { error: '请填写曲目标题。' };
    if (!(state.bpm > 0)) return { error: 'BPM 必须大于 0。' };
    if (!state.notes.length) return { error: '至少放置一个音符。' };
    const notes = state.notes.slice().sort((a, b) => a.beat - b.beat || a.lane - b.lane);
    const malodyNotes = [];
    let lightCount = 0;
    malodyNotes.push({
      beat: [0, 0, 1],
      sound: state.audioName || (state.title + '.mp3'),
      vol: 100,
      offset: Math.round(-state.offsetMs),
      type: 1
    });
    for (const n of notes) {
      const base = { beat: beatArray(n.beat), column: n.lane };
      if (n.type === 'hold') base.endbeat = beatArray(n.endBeat != null ? n.endBeat : n.beat);
      if (n.type === 'light') lightCount++;
      malodyNotes.push(base);
    }
    const data = {
      meta: {
        $ver: 0,
        creator: state.charter || 'CHROMA PULSE',
        background: state.coverName || '',
        version: state.lanes + 'K ' + (state.diffLabel || 'CUSTOM') + ' Lv.' + state.level,
        preview: 0,
        id: 0,
        mode: 0,
        time: Math.floor(Date.now() / 1000),
        song: { title: state.title, artist: state.artist || '', id: 0 },
        mode_ext: { column: state.lanes, bar_begin: 0 }
      },
      time: [{ beat: [0, 0, 1], bpm: state.bpm }],
      effect: [],
      note: malodyNotes,
      extra: { test: { divide: 4, speed: 100, save: 0, lock: 0, edit_mode: 0 } }
    };
    return {
      data,
      json: JSON.stringify(data, null, 2),
      lightCount,
      filename: (slug(state.title) || 'chart') + '_' + (slug(state.diffLabel) || 'custom') + '_' + state.lanes + 'K.mc'
    };
  }

  async function gamePackData() {
    syncFromFields();
    const project = buildProject();
    if (project.error) return { error: project.error };
    const audioDataUrl = await blobToDataURL(state.audioBlob);
    const coverDataUrl = state.coverBlob ? await blobToDataURL(state.coverBlob) : '';
    const song = Object.assign({}, project.song, { audio: audioDataUrl, cover: coverDataUrl });
    const pack = { song, charts: [project.chart] };
    const js = '/* Chroma Pulse 曲目包：' + String(song.title).replace(/\*\//g, '') + ' */\n' +
      '/* 用法一：把本文件放在 chroma-pulse.html 同目录，在主内联 <script> 之前加入 <script src="文件名.js"></script> */\n' +
      '/* 用法二：如果渲染后主脚本已加载，直接以脚本方式引入也会自动加入游戏。 */\n' +
      '(function(){\n' +
      '  var pack = ' + JSON.stringify(pack) + ';\n' +
      '  if (window.ChromaImport && window.ChromaImport.importGamePack) {\n' +
      '    window.ChromaImport.importGamePack(pack);\n' +
      '  } else if (window.__chroma && window.__chroma.addSongPackage) {\n' +
      '    window.__chroma.addSongPackage(pack.song, pack.charts);\n' +
      '  } else {\n' +
      '    (window.CHROMA_SONGS = window.CHROMA_SONGS || []).push(pack.song);\n' +
      '    window.CHROMA_CHARTS = window.CHROMA_CHARTS || {};\n' +
      '    pack.charts.forEach(function(chart){ window.CHROMA_CHARTS[pack.song.id + ":" + chart.difficulty] = chart; });\n' +
      '  }\n' +
      '})();\n';
    return {
      js,
      song,
      chart: project.chart,
      filename: (slug(song.title) || 'chart') + '_' + (slug(state.diffLabel) || 'custom') + '_' + state.lanes + 'K.js'
    };
  }

  function download(filename, content, type) {
    const blob = content instanceof Blob ? content : new Blob([content], { type: type || 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1500);
  }

  function exportMalody() {
    const result = malodyData();
    if (result.error) {
      setStatus('导出失败：' + result.error);
      return;
    }
    download(result.filename, result.json, 'application/json;charset=utf-8');
    setStatus('已导出 ' + result.filename + '。请把音频和封面与 .mc 放在一起；' +
      (result.lightCount ? '轻键在 Malody 中会当作普通点按。' : 'Malody 不记录颜色/换色信息。'));
  }

  async function exportGame() {
    setStatus('正在生成游戏曲目包（内嵌音频/封面，文件可能较大）……');
    try {
      const result = await gamePackData();
      if (result.error) {
        setStatus('导出失败：' + result.error);
        return;
      }
      download(result.filename, result.js, 'application/javascript;charset=utf-8');
      setStatus('已导出 ' + result.filename + '。把文件放在游戏目录，并在主内联脚本之前加入对应的 <script src="..."></script>；音频和封面已内嵌。');
    } catch (err) {
      setStatus('导出失败：' + (err && err.message ? err.message : '未知错误'));
    }
  }

  /* ============================================================
     对话框 / 初始化
     ============================================================ */
  function startLoop() {
    if (rafId) return;
    function tick() {
      if (!els.dialog || !els.dialog.open) { rafId = 0; return; }
      if (audio && state.playing && audio.ended) {
        state.playing = false;
        updatePlayButton();
      }
      keepFollow();
      updateTime();
      render();
      rafId = requestAnimationFrame(tick);
    }
    rafId = requestAnimationFrame(tick);
  }

  function stopLoop() {
    if (rafId) cancelAnimationFrame(rafId);
    rafId = 0;
  }

  function openEditor() {
    if (!els.dialog) return;
    if (typeof els.dialog.showModal === 'function') {
      if (!els.dialog.open) els.dialog.showModal();
    } else {
      els.dialog.setAttribute('open', '');
    }
    resizeCanvas();
    syncToFields();
    render();
    startLoop();
    setStatus(state.audioBlob ? '拖动/点击画布编辑音符；滚轮滚动时间轴。' : '先导入音频和封面，再填写信息、放置音符。');
  }

  function closeEditor() {
    if (audio) audio.pause();
    state.playing = false;
    updatePlayButton();
    stopLoop();
    if (els.dialog) {
      if (typeof els.dialog.close === 'function') {
        if (els.dialog.open) els.dialog.close();
      } else {
        els.dialog.removeAttribute('open');
      }
    }
  }

  function onDialogClose() {
    if (audio) audio.pause();
    state.playing = false;
    updatePlayButton();
    stopLoop();
  }

  function bind() {
    els = {
      dialog: $('#editor-dialog'),
      canvas: $('#editor-canvas'),
      canvasWrap: $('#editor-canvas-wrap'),
      status: $('#editor-status'),
      time: $('#editor-time'),
      play: $('#editor-play'),
      noteCount: $('#editor-note-count'),
      follow: $('#editor-follow'),
      title: $('#editor-title-input'),
      artist: $('#editor-artist'),
      lyricist: $('#editor-lyricist'),
      composer: $('#editor-composer'),
      singer: $('#editor-singer'),
      charter: $('#editor-charter'),
      diffLabel: $('#editor-diff-label'),
      level: $('#editor-level'),
      lanes: $('#editor-lanes'),
      colors: $('#editor-colors'),
      blockBars: $('#editor-block-bars'),
      bpm: $('#editor-bpm'),
      offset: $('#editor-offset'),
      snap: $('#editor-snap'),
      audioFile: $('#editor-audio-file'),
      coverFile: $('#editor-cover-file'),
      loadMalody: $('#editor-load-malody'),
      audioName: $('#editor-audio-name'),
      coverName: $('#editor-cover-name'),
      newBtn: $('#editor-new'),
      clear: $('#editor-clear'),
      undo: $('#editor-undo'),
      center: $('#editor-center'),
      zoomIn: $('#editor-zoom-in'),
      zoomOut: $('#editor-zoom-out'),
      calibrate: $('#editor-calibrate'),
      save: $('#editor-save'),
      savePlay: $('#editor-save-play'),
      exportMc: $('#editor-export-mc'),
      exportGame: $('#editor-export-game')
    };
    if (!els.dialog) return;
    $$('[data-open-editor]').forEach((b) => b.addEventListener('click', openEditor));
    $$('[data-close-editor]', els.dialog).forEach((b) => b.addEventListener('click', closeEditor));
    els.dialog.addEventListener('click', (e) => { if (e.target === els.dialog) closeEditor(); });
    els.dialog.addEventListener('close', onDialogClose);
    $$('.editor-tool', els.dialog).forEach((b) => {
      b.addEventListener('click', () => {
        state.tool = b.dataset.editorTool || 'tap';
        $$('.editor-tool', els.dialog).forEach((x) => x.classList.toggle('is-active', x === b));
        setStatus('当前工具：' + b.textContent.trim());
      });
    });
    const inputs = [els.title, els.artist, els.lyricist, els.composer, els.singer, els.charter, els.diffLabel, els.level, els.colors, els.blockBars, els.bpm, els.offset, els.snap];
    inputs.forEach((input) => {
      if (!input) return;
      input.addEventListener('input', () => {
        syncFromFields();
        render();
      });
      input.addEventListener('change', () => {
        syncFromFields();
        render();
      });
    });
    if (els.lanes) {
      els.lanes.addEventListener('change', () => {
        const next = clamp(Number(els.lanes.value) || 4, 2, 8);
        if (next < state.lanes) {
          const extra = state.notes.filter((n) => n.lane >= next).length;
          if (extra && !window.confirm('减少轨道会删除超出范围的 ' + extra + ' 个音符，确定吗？')) {
            els.lanes.value = String(state.lanes);
            return;
          }
          if (extra) {
            pushUndo();
            state.notes = state.notes.filter((n) => n.lane < next);
            updateNoteCount();
          }
        }
        state.lanes = next;
        syncFromFields();
        render();
      });
    }
    if (els.follow) {
      els.follow.addEventListener('change', () => {
        state.follow = !!els.follow.checked;
      });
    }
    if (els.audioFile) {
      els.audioFile.addEventListener('change', () => {
        const file = els.audioFile.files && els.audioFile.files[0];
        if (file) loadAudioFile(file);
        els.audioFile.value = '';
      });
    }
    if (els.coverFile) {
      els.coverFile.addEventListener('change', () => {
        const file = els.coverFile.files && els.coverFile.files[0];
        if (file) loadCoverFile(file);
        els.coverFile.value = '';
      });
    }
    if (els.loadMalody) {
      els.loadMalody.addEventListener('change', () => {
        const file = els.loadMalody.files && els.loadMalody.files[0];
        if (file) loadMalodyFile(file);
        els.loadMalody.value = '';
      });
    }
    if (els.play) els.play.addEventListener('click', togglePlay);
    if (els.newBtn) els.newBtn.addEventListener('click', () => newProject(true));
    if (els.clear) {
      els.clear.addEventListener('click', () => {
        if (!state.notes.length) return;
        if (!window.confirm('清空当前谱面的所有音符？')) return;
        pushUndo();
        state.notes = [];
        updateNoteCount();
        setStatus('已清空音符。');
        render();
      });
    }
    if (els.undo) els.undo.addEventListener('click', undo);
    if (els.center) {
      els.center.addEventListener('click', () => {
        state.viewBeat = secToBeat(audio ? audio.currentTime : 0) - state.viewBeats / 2;
        render();
      });
    }
    if (els.zoomIn) {
      els.zoomIn.addEventListener('click', () => {
        state.viewBeats = clamp(state.viewBeats * 0.75, 4, 64);
        render();
      });
    }
    if (els.zoomOut) {
      els.zoomOut.addEventListener('click', () => {
        state.viewBeats = clamp(state.viewBeats * 1.33, 4, 64);
        render();
      });
    }
    if (els.calibrate) {
      els.calibrate.addEventListener('click', () => {
        if (!audio) { setStatus('请先导入音频。'); return; }
        state.offsetMs = Math.round(audio.currentTime * 1000);
        if (els.offset) els.offset.value = String(state.offsetMs);
        rebuildBlocks();
        setStatus('已将当前播放位置设为拍点 0（' + state.offsetMs + ' ms）。');
        render();
      });
    }
    if (els.save) els.save.addEventListener('click', async () => { await saveProject(); });
    if (els.savePlay) {
      els.savePlay.addEventListener('click', async () => {
        const project = await saveProject();
        if (!project) return;
        closeEditor();
        if (window.__chroma && window.__chroma.startChart) window.__chroma.startChart(project.chartId);
      });
    }
    if (els.exportMc) els.exportMc.addEventListener('click', exportMalody);
    if (els.exportGame) els.exportGame.addEventListener('click', exportGame);
    if (els.canvas) {
      els.canvas.addEventListener('pointerdown', onPointerDown);
      els.canvas.addEventListener('pointermove', onPointerMove);
      els.canvas.addEventListener('pointerup', onPointerUp);
      els.canvas.addEventListener('pointercancel', onPointerUp);
      els.canvas.addEventListener('wheel', onWheel, { passive: false });
    }
    if ('ResizeObserver' in window && els.canvasWrap) {
      resizeObserver = new ResizeObserver(() => {
        if (els.dialog && els.dialog.open) {
          resizeCanvas();
          render();
        }
      });
      resizeObserver.observe(els.canvasWrap);
    }
    syncToFields();
    rebuildBlocks();
    render();
  }

  function init() {
    if (initialized) return;
    initialized = true;
    bind();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();

  window.ChromaEditor = {
    open: openEditor,
    close: closeEditor,
    getState() {
      return JSON.parse(JSON.stringify({
        title: state.title, artist: state.artist, lyricist: state.lyricist, composer: state.composer,
        singer: state.singer, charter: state.charter, diffLabel: state.diffLabel, level: state.level,
        lanes: state.lanes, colorMode: state.colorMode, blockBars: state.blockBars, bpm: state.bpm,
        offsetMs: state.offsetMs, snap: state.snap, duration: state.duration, audioName: state.audioName,
        coverName: state.coverName, hasAudio: !!state.audioBlob, hasCover: !!state.coverBlob,
        notes: state.notes, viewBeat: state.viewBeat, viewBeats: state.viewBeats,
        savedSongId: state.savedSongId, savedChartId: state.savedChartId, tool: state.tool,
        playing: state.playing, audioCurrentTime: audio ? audio.currentTime : 0
      }));
    },
    loadAudioFile,
    loadCoverFile,
    loadMalodyFile,
    addTestNote(lane, beat, type, endBeat) {
      state.notes.push({ lane: Number(lane), beat: Number(beat), type: type || 'tap', endBeat: endBeat === undefined ? null : Number(endBeat) });
      syncFromFields();
      updateNoteCount();
      render();
    },
    setFields(fields) {
      Object.keys(fields || {}).forEach((key) => {
        if (els[key] && els[key].value !== undefined) els[key].value = fields[key];
      });
      syncFromFields();
      syncToFields();
      render();
    },
    setStatus,
    buildProject,
    saveProject,
    malodyData,
    gamePackData,
    exportMalody,
    exportGame,
    resize: () => { resizeCanvas(); render(); }
  };
})();
