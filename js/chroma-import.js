(function () {
  'use strict';

  const DIFF_KEYS = {
    easy: 'easy', normal: 'normal', hard: 'hard', expert: 'expert',
    master: 'master', insane: 'insane', another: 'another'
  };
  const DIFF_APPROACH = {
    easy: 2.4, normal: 2.2, hard: 2.05, expert: 1.85,
    master: 1.7, insane: 1.55, another: 1.5
  };
  const DB_NAME = 'chroma-pulse-imports-v1';
  const DB_STORE = 'songs';
  let importDbPromise = null;

  /* ============================================================
     基础工具
     ============================================================ */
  function basename(name) {
    return String(name || '').split(/[\\/]/).pop();
  }

  function extOf(name) {
    const base = basename(name).toLowerCase();
    const i = base.lastIndexOf('.');
    return i >= 0 ? base.slice(i + 1) : '';
  }

  function stemOf(name) {
    const base = basename(name);
    const i = base.lastIndexOf('.');
    return i >= 0 ? base.slice(0, i) : base;
  }

  function slug(value) {
    return String(value || '').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
  }

  function hashString(value) {
    let h = 2166136261;
    const s = String(value || '');
    for (let i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return (h >>> 0).toString(16).padStart(8, '0');
  }

  function beatValue(beat) {
    if (Array.isArray(beat)) {
      const a = Number(beat[0]) || 0;
      const b = Number(beat[1]) || 0;
      const c = Number(beat[2]) || 1;
      return a + b / c;
    }
    return Number(beat) || 0;
  }

  function isAudioExt(ext) {
    return ['mp3', 'ogg', 'wav', 'flac', 'm4a', 'aac', 'opus', 'webm'].includes(ext);
  }

  function isImageExt(ext) {
    return ['jpg', 'jpeg', 'png', 'webp', 'gif', 'bmp'].includes(ext);
  }

  function isAudioFile(file) {
    return isAudioExt(extOf(file.name)) || (file.type && file.type.indexOf('audio/') === 0);
  }

  function isImageFile(file) {
    return isImageExt(extOf(file.name)) || (file.type && file.type.indexOf('image/') === 0);
  }

  async function sniffAudioType(blob, name) {
    let head = new Uint8Array(0);
    try { head = new Uint8Array(await blob.slice(0, 16).arrayBuffer()); } catch (err) { /* ignore */ }
    let ext = extOf(name);
    let type = blob.type || '';
    if (head.length >= 3 && head[0] === 0x49 && head[1] === 0x44 && head[2] === 0x33) {
      type = 'audio/mpeg'; ext = 'mp3';
    } else if (head.length >= 2 && head[0] === 0xFF && (head[1] & 0xE0) === 0xE0) {
      type = 'audio/mpeg'; ext = 'mp3';
    } else if (head.length >= 4 && head[0] === 0x4F && head[1] === 0x67 && head[2] === 0x67 && head[3] === 0x53) {
      type = 'audio/ogg'; ext = 'ogg';
    } else if (head.length >= 4 && head[0] === 0x52 && head[1] === 0x49 && head[2] === 0x46 && head[3] === 0x46) {
      type = 'audio/wav'; ext = 'wav';
    } else if (head.length >= 4 && head[0] === 0x66 && head[1] === 0x4C && head[2] === 0x61 && head[3] === 0x43) {
      type = 'audio/flac'; ext = 'flac';
    } else if (type.indexOf('audio/') !== 0) {
      type = ext === 'ogg' ? 'audio/ogg' : (ext === 'wav' ? 'audio/wav' : 'audio/mpeg');
    }
    if (!ext) ext = type.indexOf('mpeg') >= 0 ? 'mp3' : (type.indexOf('ogg') >= 0 ? 'ogg' : 'mp3');
    return { blob: new Blob([blob], { type }), ext, type };
  }

  async function sniffImageType(blob, name) {
    let head = new Uint8Array(0);
    try { head = new Uint8Array(await blob.slice(0, 16).arrayBuffer()); } catch (err) { /* ignore */ }
    let ext = extOf(name);
    let type = blob.type || '';
    if (head.length >= 3 && head[0] === 0xFF && head[1] === 0xD8 && head[2] === 0xFF) {
      type = 'image/jpeg'; ext = 'jpg';
    } else if (head.length >= 8 && head[0] === 0x89 && head[1] === 0x50 && head[2] === 0x4E && head[3] === 0x47) {
      type = 'image/png'; ext = 'png';
    } else if (head.length >= 4 && head[0] === 0x47 && head[1] === 0x49 && head[2] === 0x46) {
      type = 'image/gif'; ext = 'gif';
    } else if (head.length >= 12 && head[0] === 0x52 && head[1] === 0x49 && head[2] === 0x46 && head[3] === 0x46 &&
      head[8] === 0x57 && head[9] === 0x45 && head[10] === 0x42 && head[11] === 0x50) {
      type = 'image/webp'; ext = 'webp';
    } else if (type.indexOf('image/') !== 0) {
      type = 'image/jpeg'; ext = 'jpg';
    }
    if (!ext) ext = type.indexOf('png') >= 0 ? 'png' : (type.indexOf('webp') >= 0 ? 'webp' : 'jpg');
    return { blob: new Blob([blob], { type }), ext, type };
  }

  function durationOfUrl(url) {
    return new Promise((resolve, reject) => {
      const audio = new Audio();
      let settled = false;
      const timer = window.setTimeout(() => finish(false), 20000);
      function finish(ok, value) {
        if (settled) return;
        settled = true;
        window.clearTimeout(timer);
        audio.removeEventListener('loadedmetadata', onMeta);
        audio.removeEventListener('error', onError);
        try { audio.src = ''; } catch (err) { /* ignore */ }
        if (ok) resolve(value); else reject(new Error('无法读取音频时长'));
      }
      const onMeta = () => {
        if (Number.isFinite(audio.duration) && audio.duration > 0) finish(true, audio.duration);
        else finish(false);
      };
      const onError = () => finish(false);
      audio.preload = 'metadata';
      audio.addEventListener('loadedmetadata', onMeta);
      audio.addEventListener('error', onError);
      audio.src = url;
      try { audio.load(); } catch (err) { finish(false); }
    });
  }

  /* ============================================================
     ZIP 读取（.mcz / .mc_）
     ============================================================ */
  async function inflateRaw(bytes) {
    if (typeof DecompressionStream !== 'function') {
      throw new Error('当前浏览器不支持 ZIP 解压，请先解压 .mcz 后选择文件夹/.mc 文件');
    }
    const ds = new DecompressionStream('deflate-raw');
    const stream = new Blob([bytes]).stream().pipeThrough(ds);
    return new Uint8Array(await new Response(stream).arrayBuffer());
  }

  async function unzip(arrayBuffer) {
    const bytes = new Uint8Array(arrayBuffer);
    const view = new DataView(arrayBuffer);
    let eocd = -1;
    const min = Math.max(0, bytes.length - 65557);
    for (let i = bytes.length - 22; i >= min; i--) {
      if (view.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
    }
    if (eocd < 0) throw new Error('不是有效的 ZIP 文件');
    const count = view.getUint16(eocd + 10, true);
    const cdOffset = view.getUint32(eocd + 16, true);
    const entries = [];
    let pos = cdOffset;
    for (let i = 0; i < count; i++) {
      if (pos + 46 > bytes.length || view.getUint32(pos, true) !== 0x02014b50) break;
      const flags = view.getUint16(pos + 8, true);
      const method = view.getUint16(pos + 10, true);
      const compSize = view.getUint32(pos + 20, true);
      const fnLen = view.getUint16(pos + 28, true);
      const exLen = view.getUint16(pos + 30, true);
      const cmLen = view.getUint16(pos + 32, true);
      const localOffset = view.getUint32(pos + 42, true);
      const name = new TextDecoder(flags & 0x800 ? 'utf-8' : 'utf-8').decode(bytes.slice(pos + 46, pos + 46 + fnLen));
      pos += 46 + fnLen + exLen + cmLen;
      if (!name || name.endsWith('/')) continue;
      if (localOffset + 30 > bytes.length || view.getUint32(localOffset, true) !== 0x04034b50) continue;
      const lfn = view.getUint16(localOffset + 26, true);
      const lex = view.getUint16(localOffset + 28, true);
      const dataStart = localOffset + 30 + lfn + lex;
      const comp = bytes.slice(dataStart, dataStart + compSize);
      let data;
      if (method === 0) data = comp;
      else if (method === 8) data = await inflateRaw(comp);
      else continue;
      entries.push({ name: basename(name), path: name, data });
    }
    return entries;
  }

  /* ============================================================
     Malody .mc 解析
     ============================================================ */
  function parseVersion(version, modeExt) {
    const raw = String(version || '').trim();
    let lanes = Number(modeExt && modeExt.column) || 0;
    let label = raw;
    let level = 1;
    const m = /^(\d+)\s*K\s*(.+?)(?:\s+Lv\.?\s*([\d.]+))?\s*$/i.exec(raw);
    if (m) {
      if (!lanes) lanes = Number(m[1]);
      label = m[2].trim();
      if (m[3]) level = Number(m[3]) || 1;
    } else {
      const m2 = /\bLv\.?\s*([\d.]+)/i.exec(raw);
      if (m2) level = Number(m2[1]) || 1;
      if (!label) label = raw;
    }
    if (!lanes) lanes = 4;
    return { label: label || raw || 'CUSTOM', level, lanes };
  }

  function buildBpmTimeline(timeArray) {
    const list = [];
    (Array.isArray(timeArray) ? timeArray : []).forEach((t) => {
      const beat = beatValue(t && t.beat);
      const bpm = Number(t && t.bpm);
      if (Number.isFinite(beat) && Number.isFinite(bpm) && bpm > 0) list.push({ beat, bpm });
    });
    if (!list.length) list.push({ beat: 0, bpm: 120 });
    list.sort((a, b) => a.beat - b.beat);
    if (list[0].beat > 1e-6) list.unshift({ beat: 0, bpm: list[0].bpm });
    const segments = [];
    for (const t of list) {
      if (segments.length && Math.abs(segments[segments.length - 1].beat - t.beat) < 1e-6) {
        segments[segments.length - 1].bpm = t.bpm;
      } else {
        segments.push({ beat: t.beat, bpm: t.bpm, startSec: 0 });
      }
    }
    let acc = 0;
    for (let i = 0; i < segments.length; i++) {
      if (i === 0) acc = 0;
      else acc += (segments[i].beat - segments[i - 1].beat) * 60 / segments[i - 1].bpm;
      segments[i].startSec = acc;
    }
    function beatToSeconds(beat) {
      let seg = segments[0];
      for (let i = segments.length - 1; i >= 0; i--) {
        if (beat >= segments[i].beat - 1e-9) { seg = segments[i]; break; }
      }
      return seg.startSec + (beat - seg.beat) * 60 / seg.bpm;
    }
    return { segments, beatToSeconds, firstBpm: segments[0].bpm, changed: segments.length > 1 };
  }

  function parseMalodyText(text, fileName) {
    let data;
    try {
      data = JSON.parse(String(text || '').replace(/^\uFEFF/, ''));
    } catch (err) {
      throw new Error('JSON 解析失败：' + fileName);
    }
    if (!data || typeof data !== 'object') throw new Error('谱面内容为空：' + fileName);
    const meta = data.meta || {};
    const song = meta.song || {};
    const mode = Number(meta.mode);
    if (Number.isFinite(mode) && mode !== 0) {
      throw new Error('仅支持 Malody Key 模式（mode=0）：' + fileName);
    }
    const versionInfo = parseVersion(meta.version, meta.mode_ext);
    const lanes = Number(meta.mode_ext && meta.mode_ext.column) || versionInfo.lanes || 4;
    if (lanes < 2 || lanes > 8) {
      throw new Error('仅支持 2–8 轨 Malody 谱面，当前为 ' + lanes + ' 轨：' + fileName);
    }
    const timeline = buildBpmTimeline(data.time);
    const notesRaw = Array.isArray(data.note) ? data.note : [];
    let offsetMs = 0;
    let sound = '';
    for (const n of notesRaw) {
      if (Number(n && n.type) === 1) {
        offsetMs = Number(n.offset) || 0;
        sound = String(n.sound || '');
        break;
      }
    }
    const offsetSec = offsetMs / 1000;
    const notes = [];
    const warnings = [];
    for (const n of notesRaw) {
      if (!n || typeof n !== 'object') continue;
      if (Number(n.type) === 1) continue;
      if (n.column === undefined || n.column === null) continue;
      const lane = Number(n.column);
      if (!Number.isFinite(lane) || lane < 0 || lane >= lanes) continue;
      const beat = beatValue(n.beat);
      const hasEnd = n.endbeat !== undefined && n.endbeat !== null;
      const endBeat = hasEnd ? beatValue(n.endbeat) : beat;
      let startSec = timeline.beatToSeconds(beat) - offsetSec;
      let endSec = timeline.beatToSeconds(endBeat) - offsetSec;
      if (endSec < startSec) { const tmp = startSec; startSec = endSec; endSec = tmp; }
      if (startSec < 0) { startSec = 0; warnings.push('存在拍点早于音频起点的音符，已裁到 0 秒'); }
      if (endSec < startSec) endSec = startSec;
      const type = hasEnd && endSec > startSec + 0.001 ? 'hold' : 'tap';
      notes.push({
        beat, endBeat: hasEnd ? endBeat : null, lane,
        startSec, endSec, type
      });
    }
    notes.sort((a, b) => a.startSec - b.startSec || a.lane - b.lane || a.type.localeCompare(b.type));
    if (!notes.length) throw new Error('谱面中没有可用的音符：' + fileName);
    const title = String(song.title || song.title_original || stemOf(fileName) || 'IMPORTED');
    const artist = String(song.artist || song.artist_original || meta.artist || '-');
    const songId = Number(song.id) || 0;
    return {
      fileName: basename(fileName),
      title, artist, songId,
      creator: String(meta.creator || '-'),
      version: String(meta.version || versionInfo.label),
      label: versionInfo.label,
      level: versionInfo.level,
      lanes,
      mode: Number.isFinite(mode) ? mode : 0,
      bpm: timeline.firstBpm,
      bpmChanged: timeline.changed,
      bpmSegments: timeline.segments,
      offsetMs,
      sound,
      background: String(meta.background || ''),
      preview: Number(meta.preview) || 0,
      notes,
      warnings,
      sourceText: text
    };
  }

  /* ============================================================
     ZIP / 文件夹 -> 谱面文本 + 媒体
     ============================================================ */
  async function assetFromFile(file, kind) {
    if (kind === 'audio') {
      const info = await sniffAudioType(file, file.name);
      return { name: basename(file.name), kind, blob: info.blob, ext: info.ext, type: info.type, origin: 'file' };
    }
    const info = await sniffImageType(file, file.name);
    return { name: basename(file.name), kind, blob: info.blob, ext: info.ext, type: info.type, origin: 'file' };
  }

  async function assetFromZipEntry(entry, kind) {
    const bytes = entry.data;
    if (kind === 'audio') {
      const info = await sniffAudioType(new Blob([bytes]), entry.name);
      return { name: entry.name, kind, blob: info.blob, ext: info.ext, type: info.type, origin: 'zip' };
    }
    const info = await sniffImageType(new Blob([bytes]), entry.name);
    return { name: entry.name, kind, blob: info.blob, ext: info.ext, type: info.type, origin: 'zip' };
  }

  async function gatherSources(files, options) {
    const list = Array.from(files || []);
    const chartTexts = [];
    const assets = [];
    const names = new Set(list.map((f) => f.name.toLowerCase()));
    for (const file of list) {
      const ext = extOf(file.name);
      if (ext === 'mc') {
        chartTexts.push({ name: basename(file.name), text: await file.text() });
      } else if (ext === 'mcz' || ext === 'mc_' || ext === 'zip') {
        if (ext === 'mc_' && names.has(stemOf(file.name).toLowerCase() + '.mc')) continue;
        let entries;
        try {
          entries = await unzip(await file.arrayBuffer());
        } catch (err) {
          assets.push({ error: '无法解压 ' + file.name + '：' + err.message });
          continue;
        }
        for (const entry of entries) {
          const eext = extOf(entry.name);
          if (eext === 'mc') {
            chartTexts.push({ name: entry.name, text: new TextDecoder('utf-8').decode(entry.data) });
          } else if (isAudioExt(eext)) {
            assets.push(await assetFromZipEntry(entry, 'audio'));
          } else if (isImageExt(eext)) {
            assets.push(await assetFromZipEntry(entry, 'image'));
          }
        }
      } else if (ext === 'js') {
        // 游戏曲目包（后续由编辑器导出）；当前先保留为未知文件
        assets.push({ error: '游戏曲目包 .js 请使用导入器中的“游戏曲目包”入口：' + file.name });
      } else if (isAudioFile(file)) {
        assets.push(await assetFromFile(file, 'audio'));
      } else if (isImageFile(file)) {
        assets.push(await assetFromFile(file, 'image'));
      }
    }
    if (options && options.audioFile) assets.push(await assetFromFile(options.audioFile, 'audio'));
    if (options && options.coverFile) assets.push(await assetFromFile(options.coverFile, 'image'));
    const realAssets = assets.filter((a) => a && !a.error);
    const errors = assets.filter((a) => a && a.error).map((a) => a.error);
    return { chartTexts, assets: realAssets, errors };
  }

  /* ============================================================
     谱面分组 / 资源匹配 / 生成游戏谱面
     ============================================================ */
  function pickAsset(assets, kind, candidates, allowSingleFallback) {
    const pool = assets.filter((a) => a.kind === kind);
    const lowerCandidates = candidates.filter(Boolean).map((x) => basename(String(x)).toLowerCase());
    for (const name of lowerCandidates) {
      const found = pool.find((a) => a.name.toLowerCase() === name);
      if (found) return found;
    }
    if (pool.length === 1 && allowSingleFallback) return pool[0];
    // 标题/作者匹配（对乱码文件名尤其有用）
    const stems = candidates.filter(Boolean).map((x) => slug(stemOf(String(x)))).filter((x) => x.length >= 3);
    for (const s of stems) {
      const found = pool.find((a) => slug(stemOf(a.name)).indexOf(s) >= 0);
      if (found) return found;
    }
    return null;
  }

  function makeDifficultyKey(label, used) {
    const lower = String(label || '').trim().toLowerCase();
    const base = DIFF_KEYS[lower] || ('m_' + (slug(label) || 'custom'));
    let key = base;
    let n = 2;
    while (used.has(key)) key = base + '_' + (n++);
    used.add(key);
    return key;
  }

  function buildSongAndCharts(charts, audioAsset, coverAsset, duration, existingSong) {
    const first = charts[0];
    const id = first.songId > 0 ? 'malody_' + first.songId : 'malody_' + hashString(first.title + '|' + first.artist);
    const audioInfo = { ext: audioAsset.ext };
    const coverInfo = { ext: coverAsset ? coverAsset.ext : 'jpg' };
    const audioUrl = URL.createObjectURL(audioAsset.blob);
    const coverUrl = coverAsset ? URL.createObjectURL(coverAsset.blob) : '';
    const audioName = id + '.' + audioInfo.ext;
    const coverName = coverAsset ? id + '.' + coverInfo.ext : '';
    const usedKeys = new Set();
    const sorted = charts.slice().sort((a, b) => a.level - b.level || a.label.localeCompare(b.label));
    const rawCharts = [];
    const levels = {};
    const diffInfo = {};
    const difficulties = [];
    for (const chart of sorted) {
      const key = makeDifficultyKey(chart.label, usedKeys);
      const beat = 60 / chart.bpm;
      let lastEnd = 0;
      const rows = [];
      for (const n of chart.notes) {
        const start = Math.max(0, n.startSec);
        const end = Math.max(start, n.endSec);
        if (end > lastEnd) lastEnd = end;
        rows.push([Math.round(start * 10000) / 10000, n.lane, n.type, Math.round(end * 10000) / 10000]);
      }
      rows.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
      const endTime = Math.min(duration, Math.max(lastEnd + 2.2, 0));
      rawCharts.push({
        songId: id,
        difficulty: key,
        difficultyLabel: chart.label,
        level: chart.level,
        charter: chart.creator,
        lanes: chart.lanes,
        colors: ['blue'],
        bpm: chart.bpm,
        beatOffset: Math.round((-chart.offsetMs / 1000) * 10000) / 10000,
        bars: Math.max(1, Math.round(duration / (4 * (60 / chart.bpm)))),
        duration: Math.round(duration * 10000) / 10000,
        endTime: Math.round(endTime * 10000) / 10000,
        blocks: [[0, Math.round(duration * 10000) / 10000, 'blue']],
        notes: rows,
        desc: chart.version
      });
      levels[key] = chart.level;
      diffInfo[key] = {
        label: chart.label,
        desc: chart.version,
        approach: DIFF_APPROACH[DIFF_KEYS[chart.label.toLowerCase()]] || 1.8
      };
      difficulties.push(key);
    }
    if (!rawCharts.length) return null;
    let defaultDiff = difficulties[0];
    let bestLevel = -Infinity;
    for (const key of difficulties) {
      const lv = Number(levels[key]) || 0;
      if (lv >= bestLevel) { bestLevel = lv; defaultDiff = key; }
    }
    const song = {
      id,
      index: existingSong ? existingSong.index : undefined,
      title: first.title,
      en: first.artist,
      lyricist: '-',
      composer: first.artist,
      singer: '-',
      charter: first.creator,
      bpm: first.bpm,
      beatOffset: Math.round((-first.offsetMs / 1000) * 10000) / 10000,
      duration: Math.round(duration * 10000) / 10000,
      audio: audioUrl,
      cover: coverUrl,
      audioName,
      coverName,
      boss: false,
      another: false,
      imported: true,
      source: 'malody',
      defaultDiff,
      difficulties,
      levels,
      diffInfo
    };
    return {
      song,
      charts: rawCharts,
      audioBlob: audioAsset.blob,
      coverBlob: coverAsset ? coverAsset.blob : null,
      audioType: audioAsset.type,
      coverType: coverAsset ? coverAsset.type : '',
      duration,
      chartsCount: rawCharts.length
    };
  }

  async function buildImportedSongs(parsedCharts, assets, options) {
    const grouped = new Map();
    for (const chart of parsedCharts) {
      const groupKey = chart.songId > 0 ? 'id:' + chart.songId : 'meta:' + chart.title + '|' + chart.artist;
      if (!grouped.has(groupKey)) {
        grouped.set(groupKey, {
          songKey: groupKey,
          charts: [],
          versions: new Set()
        });
      }
      const group = grouped.get(groupKey);
      if (group.versions.has(chart.version)) continue;
      group.versions.add(chart.version);
      group.charts.push(chart);
    }
    const groups = Array.from(grouped.values());
    const errors = [];
    const results = [];
    for (const group of groups) {
      const first = group.charts[0];
      const soundCandidates = group.charts.map((c) => c.sound).concat([first.title, first.artist]);
      const bgCandidates = group.charts.map((c) => c.background).concat([first.title]);
      const audioAsset = pickAsset(assets, 'audio', soundCandidates, groups.length === 1);
      const coverAsset = pickAsset(assets, 'image', bgCandidates, groups.length === 1);
      if (!audioAsset) {
        errors.push(first.title + '：找不到音频文件，请把音频一起选中或使用文件夹导入');
        continue;
      }
      let duration;
      let audioUrl = '';
      try {
        audioUrl = URL.createObjectURL(audioAsset.blob);
        duration = await durationOfUrl(audioUrl);
      } catch (err) {
        errors.push(first.title + '：' + err.message);
        if (audioUrl) URL.revokeObjectURL(audioUrl);
        continue;
      } finally {
        if (audioUrl) URL.revokeObjectURL(audioUrl);
      }
      const existingSong = (window.__chroma && window.__chroma.songs || []).find((s) => s.imported && s.title === first.title && s.composer === first.artist) || null;
      const built = buildSongAndCharts(group.charts, audioAsset, coverAsset, duration, existingSong);
      if (!built) {
        errors.push(first.title + '：没有生成可用谱面');
        continue;
      }
      // 如果新生成的歌曲 ID 与已有曲目一致，沿用已有 index
      if (window.__chroma) {
        const existing = window.__chroma.songs.find((s) => s.id === built.song.id);
        if (existing) built.song.index = existing.index;
      }
      results.push(built);
    }
    return { results, errors };
  }

  /* ============================================================
     IndexedDB 持久化
     ============================================================ */
  function openImportDB() {
    if (!('indexedDB' in window)) return Promise.reject(new Error('浏览器不支持 IndexedDB'));
    if (importDbPromise) return importDbPromise;
    importDbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(DB_STORE)) db.createObjectStore(DB_STORE, { keyPath: 'id' });
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error || new Error('IndexedDB 打开失败'));
    });
    return importDbPromise;
  }

  async function idbPut(record) {
    const db = await openImportDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(DB_STORE, 'readwrite');
      tx.objectStore(DB_STORE).put(record);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error || new Error('保存失败'));
    });
  }

  async function idbGetAll() {
    const db = await openImportDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(DB_STORE, 'readonly');
      const req = tx.objectStore(DB_STORE).getAll();
      req.onsuccess = () => resolve(req.result || []);
      req.onerror = () => reject(req.error || new Error('读取失败'));
    });
  }

  async function idbDelete(id) {
    const db = await openImportDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(DB_STORE, 'readwrite');
      tx.objectStore(DB_STORE).delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error || new Error('删除失败'));
    });
  }

  function persistRecord(record) {
    try {
      return idbPut(record).catch(() => {});
    } catch (err) {
      return Promise.resolve();
    }
  }

  function dataUrlToBlob(dataUrl) {
    return fetch(dataUrl).then((r) => r.blob());
  }

  let lastPackPromise = null;

  async function importGamePack(pack) {
    if (!pack || !pack.song || !Array.isArray(pack.charts) || !pack.charts.length) {
      throw new Error('游戏曲目包格式无效');
    }
    const song = JSON.parse(JSON.stringify(pack.song));
    let audioBlob = null;
    let coverBlob = null;
    if (typeof song.audio === 'string' && song.audio.indexOf('data:') === 0) {
      audioBlob = await dataUrlToBlob(song.audio);
    } else if (typeof song.audio === 'string' && song.audio) {
      try {
        const r = await fetch(song.audio);
        if (r.ok) audioBlob = await r.blob();
      } catch (err) { /* ignore */ }
    }
    if (typeof song.cover === 'string' && song.cover.indexOf('data:') === 0) {
      coverBlob = await dataUrlToBlob(song.cover);
    } else if (typeof song.cover === 'string' && song.cover) {
      try {
        const r = await fetch(song.cover);
        if (r.ok) coverBlob = await r.blob();
      } catch (err) { /* ignore */ }
    }
    if (audioBlob) song.audio = URL.createObjectURL(audioBlob);
    if (coverBlob) song.cover = URL.createObjectURL(coverBlob);
    song.imported = true;
    if (!song.source) song.source = 'editor';
    const built = window.__chroma && window.__chroma.addSongPackage
      ? window.__chroma.addSongPackage(song, pack.charts)
      : null;
    if (built && audioBlob) {
      const record = {
        id: song.id,
        song: Object.assign({}, song, { audio: '', cover: '' }),
        charts: pack.charts,
        audioBlob,
        coverBlob,
        audioType: audioBlob.type,
        coverType: coverBlob ? coverBlob.type : '',
        createdAt: Date.now(),
        source: song.source || 'editor'
      };
      await persistRecord(record);
    }
    return built;
  }

  async function restoreImports() {
    let records = [];
    try {
      records = await idbGetAll();
    } catch (err) {
      return 0;
    }
    let count = 0;
    for (const record of records) {
      if (!record || !record.song || !Array.isArray(record.charts)) continue;
      const audioUrl = record.audioBlob ? URL.createObjectURL(record.audioBlob) : (record.song.audio || '');
      const coverUrl = record.coverBlob ? URL.createObjectURL(record.coverBlob) : (record.song.cover || '');
      const song = Object.assign({}, record.song, { audio: audioUrl, cover: coverUrl });
      if (window.__chroma && window.__chroma.addSongPackage) {
        window.__chroma.addSongPackage(song, record.charts);
        count++;
      }
    }
    return count;
  }

  /* ============================================================
     导入入口
     ============================================================ */
  async function importFiles(files, options) {
    const gathered = await gatherSources(files, options || {});
    const warnings = gathered.errors.slice();
    const parsed = [];
    for (const item of gathered.chartTexts) {
      try {
        parsed.push(parseMalodyText(item.text, item.name));
      } catch (err) {
        warnings.push(err.message);
      }
    }
    if (!parsed.length) {
      return { songs: [], charts: 0, errors: warnings.length ? warnings : ['没有找到可导入的 .mc 谱面'] };
    }
    const built = await buildImportedSongs(parsed, gathered.assets, options || {});
    const finalErrors = warnings.concat(built.errors);
    const results = built.results;
    for (const item of results) {
      const song = item.song;
      const record = {
        id: song.id,
        song: Object.assign({}, song, { audio: '', cover: '' }),
        charts: item.charts,
        audioBlob: item.audioBlob,
        coverBlob: item.coverBlob,
        audioType: item.audioType,
        coverType: item.coverType,
        createdAt: Date.now(),
        source: 'malody'
      };
      await persistRecord(record);
      if (window.__chroma && window.__chroma.addSongPackage) window.__chroma.addSongPackage(song, item.charts);
    }
    return {
      songs: results.map((r) => ({ id: r.song.id, title: r.song.title, charts: r.chartsCount })),
      charts: results.reduce((a, r) => a + r.chartsCount, 0),
      errors: finalErrors
    };
  }

  /* ============================================================
     导入 UI
     ============================================================ */
  function $(sel, root) { return (root || document).querySelector(sel); }
  function $$(sel, root) { return Array.from((root || document).querySelectorAll(sel)); }

  function setImportStatus(text) {
    const el = $('#import-status');
    if (el) el.textContent = text;
  }

  function bindImportDialog() {
    const dialog = $('#import-dialog');
    if (!dialog) return;
    const openers = $$('[data-open-import]');
    const closeBtns = $$('[data-close-import]', dialog);
    const startBtn = $('#import-start', dialog);
    const folderInput = $('#import-folder', dialog);
    const filesInput = $('#import-files', dialog);
    const audioInput = $('#import-audio', dialog);
    const coverInput = $('#import-cover', dialog);
    function open() {
      if (typeof dialog.showModal === 'function') {
        if (!dialog.open) dialog.showModal();
      } else {
        dialog.setAttribute('open', '');
      }
      setImportStatus('选择 Malody 歌曲文件夹，或选择 .mc / .mcz 文件；只有谱面时请同时补选音频。');
    }
    function close() {
      if (typeof dialog.close === 'function') {
        if (dialog.open) dialog.close();
      } else {
        dialog.removeAttribute('open');
      }
    }
    openers.forEach((b) => b.addEventListener('click', open));
    closeBtns.forEach((b) => b.addEventListener('click', close));
    dialog.addEventListener('click', (e) => { if (e.target === dialog) close(); });
    [folderInput, filesInput, audioInput, coverInput].forEach((input) => {
      if (!input) return;
      input.addEventListener('change', () => {
        const counts = [folderInput, filesInput, audioInput, coverInput]
          .map((el) => el && el.files ? el.files.length : 0);
        const total = counts.reduce((a, b) => a + b, 0);
        if (total) setImportStatus('已选择 ' + total + ' 个文件，点击“开始导入”。');
      });
    });
    if (startBtn) {
      startBtn.addEventListener('click', async () => {
        const files = [];
        [folderInput, filesInput].forEach((el) => {
          if (el && el.files) Array.from(el.files).forEach((f) => files.push(f));
        });
        const options = {
          audioFile: audioInput && audioInput.files && audioInput.files[0] ? audioInput.files[0] : null,
          coverFile: coverInput && coverInput.files && coverInput.files[0] ? coverInput.files[0] : null
        };
        if (!files.length) {
          setImportStatus('请先选择 Malody 文件夹或 .mc / .mcz 文件。');
          return;
        }
        startBtn.disabled = true;
        setImportStatus('正在解析谱面与读取音频……');
        try {
          const result = await importFiles(files, options);
          if (result.charts > 0) {
            setImportStatus('已导入 ' + result.songs.length + ' 首曲目 / ' + result.charts + ' 张谱面' +
              (result.errors.length ? '；' + result.errors.length + ' 条提示。' : '。'));
            if (window.__chroma && window.__chroma.toast) {
              window.__chroma.toast('已导入 ' + result.songs.map((s) => s.title).join('、'));
            }
            window.setTimeout(close, 650);
          } else {
            setImportStatus('导入失败：' + (result.errors[0] || '没有可用谱面'));
          }
        } catch (err) {
          setImportStatus('导入失败：' + (err && err.message ? err.message : '未知错误'));
        } finally {
          startBtn.disabled = false;
        }
      });
    }
  }

  /* ============================================================
     对外接口
     ============================================================ */
  window.ChromaImport = {
    parseMalodyText,
    parseMalodyFile: async function (file) {
      return parseMalodyText(await file.text(), file.name);
    },
    normalizeAudioFile: async function (file) {
      return sniffAudioType(file, file.name);
    },
    normalizeImageFile: async function (file) {
      return sniffImageType(file, file.name);
    },
    durationOfUrl,
    unzip,
    importFiles,
    importGamePack,
    restoreImports,
    saveRecord: persistRecord,
    getAllRecords: idbGetAll,
    deleteRecord: idbDelete
  };

  function init() {
    bindImportDialog();
    try { restoreImports(); } catch (err) { /* ignore */ }
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
