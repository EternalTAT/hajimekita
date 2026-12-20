# Malody `.mc` 格式与 CHROMA PULSE 导入/导出规则

本文按 `0/` 文件夹里的真实 Malody 曲包整理，并说明 CHROMA PULSE 目前如何解析、如何映射、以及制谱器导出的格式。

## 1. `0/` 文件夹里到底是什么

| 文件 | 实际内容 |
| --- | --- |
| `1755850625.mc` | 4K EXPERT Lv.24 谱面，`meta.song.id = 35347` |
| `1756546582.mc` | 4K HARD Lv.17 谱面 |
| `1756551939.mc` | 4K EASY Lv.8 谱面 |
| `*.mc_` | ZIP 压缩包，里面就是同名 `.mc`；不是另一种谱面 |
| `*.ogg` | **实际是 MP3**（带 ID3/APIC 头，128.6 秒），只是扩展名写成了 `.ogg` |
| `-525366288_edit_92129210349482.jpg` | 谱面背景图，也是曲目卡封面 |
| `.mcz` | Malody 曲包 ZIP：多个 `.mc` + 音频 + 背景图 |

`0/` 三张谱面都是 **4K / 150 BPM / BGM offset 193 ms**，没有变速，也没有 `effect` 滚动事件。

CHROMA PULSE 已把这 3 张谱面静态导入为曲目 `malody_35347`：

- `chart/easy/malody_35347.js`
- `chart/hard/malody_35347.js`
- `chart/expert/malody_35347.js`
- `music/malody_35347.mp3`（由实际是 MP3 的 `.ogg` 复制并改正扩展名）
- `cover/malody_35347.jpg`
- `id/malody_35347.txt` 与 `id/songs.js` 中的曲目条目

运行时再选择 `0/` 导入时，分组会得到相同的 `malody_35347`，因此是替换而不是新增重复曲目。

## 2. `.mc` 顶层结构

```json
{
  "meta": {},
  "time": [],
  "effect": [],
  "note": [],
  "extra": {}
}
```

### 2.1 `meta`

| 字段 | 含义 |
| --- | --- |
| `$ver` | 谱面文件版本号，样例为 `0` |
| `creator` | 谱师 |
| `background` | 背景/封面文件名 |
| `version` | 难度显示名，例如 `4K EXPERT Lv.24` |
| `preview` | 试听开始位置（毫秒） |
| `id` | 谱面 ID |
| `mode` | 游戏模式；`0` 是 Key 模式 |
| `time` | 谱面创建/修改时间（Unix 秒） |
| `song.title` | 曲名 |
| `song.artist` | 曲师 |
| `song.id` | 曲目 ID，同一首歌的不同难度通常相同 |
| `mode_ext.column` | 键位/轨道数，例如 4 |
| `mode_ext.bar_begin` | 起始小节偏移；当前导入器不使用 |

### 2.2 `time`（BPM/变速）

```json
[
  { "beat": [0, 0, 1], "bpm": 150.0 }
]
```

- 每一项表示从某个拍点开始，BPM 变为 `bpm`。
- 正数 BPM 是速度；`bpm <= 0` 在 Malody 里通常表示滚动速度（SV）事件，本导入器会忽略。
- 样例只有一条 `150 BPM` 的常量速度。

### 2.3 `note`（音符与 BGM 事件）

- 普通点按：

```json
{ "beat": [3, 1, 4], "column": 0 }
```

- 长条：

```json
{ "beat": [3, 0, 4], "endbeat": [5, 0, 4], "column": 2 }
```

- BGM/音频事件：

```json
{
  "beat": [0, 0, 1],
  "sound": "音频文件名.ogg",
  "vol": 100,
  "offset": 193,
  "type": 1
}
```

| 字段 | 含义 |
| --- | --- |
| `beat` | `[a, b, c]`，位置 = `a + b / c`，单位是**拍** |
| `column` | 轨道列，0 是最左列 |
| `endbeat` | 长条结束拍；没有该字段就是点按 |
| `type` | `1` 表示 BGM/音频事件；其它/缺省表示普通音符 |
| `sound` | BGM 事件引用的音频文件名 |
| `vol` | BGM 音量，0–100 |
| `offset` | 音频偏移（毫秒），见下面的“音频对齐” |

**关键：`beat` 的第一位不是“4 拍小节号”，而是拍数。**

样例 Expert 最大拍点为 `312.75`。若按拍数计算：

```
312.75 × 60 / 150 = 125.10 秒
```

与音频 128.6 秒吻合；若把第一位当小节再乘 4，会得到约 500 秒，明显错误。因此解析公式就是：

```
beatPosition = a + b / c
```

### 2.4 `effect`（滚动速度/SV）

```json
{ "beat": [8, 0, 4], "scroll": 1.5 }
```

样例为空。当前 CHROMA PULSE 导入器**不读取/不模拟** SV，导入后以普通匀速下落显示。

### 2.5 `extra`

编辑器界面状态（例如 `divide`、`speed`、`save`、`lock`、`edit_mode`），不参与实际游玩，本导入器忽略。

## 3. 解析规则（CHROMA PULSE 实现）

### 3.1 拍点 → 秒

给定 BPM 时间线，从 `time` 第一段开始累加：

```
某段开始秒 = 上一段开始秒 + (本段beat - 上一段beat) × 60 / 上一段bpm
某拍秒数   = 本段开始秒 + (beat - 本段beat) × 60 / 本段bpm
```

样例只有 150 BPM 一段：`秒 = beat × 0.4`。

### 3.2 音频对齐

Malody 的 BGM 事件 `offset` 表示“音频需要等待多久再开始”。换算到音频位置：

```
音频位置 = 谱面拍点时间 - offset / 1000
```

样例 `offset = 193`，第一拍 `beat = 1`：

```
1 × 0.4 - 0.193 = 0.207 秒
```

CHROMA PULSE 的谱面数据会用 `beatOffset = -offset / 1000` 记录这个关系；所以样例在游戏内是 `beatOffset = -0.193`。

### 3.3 轨道与难度

- `mode` 必须为 `0`（Key 模式）。
- 轨道数取 `meta.mode_ext.column`；样例是 4。当前支持 **2–8 轨**。
- `meta.version` 支持 `"4K EXPERT Lv.24"` 形式。解析结果：
  - `lanes = 4`
  - `label = EXPERT`
  - `level = 24`
- 标准难度名 `EASY / NORMAL / HARD / EXPERT / MASTER / INSANE / ANOTHER` 会映射到内部键 `easy / normal / hard / expert / master / insane / another`。
- 非标准难度名会生成 `m_<slug>` 自定义键，并保留其原难度名和定数。
- 导入曲目会标记 `imported: true`，并保留自己的轨道数；不套用内置曲目的固定轨数规则，也不参与 MASTER/INSANE 解锁。

### 3.4 音符类型

- `type == 1`：BGM 事件，跳过，不当作音符。
- 带 `column` 且有 `endbeat`：生成长条（`hold`）。
- 其它带 `column` 的条目：生成点按（`tap`）。
- Malody 没有 CHROMA PULSE 的“轻键”，CHROMA PULSE 的轻键导出到 Malody 时也只写成普通点按。
- 样例统计（不含 BGM 事件）：
  - Easy：492 个音符，其中 99 个长条
  - Hard：875 个音符，其中 131 个长条
  - Expert：1141 个音符，其中 289 个长条

### 3.5 隐藏/备注

- `effect`（SV）不导入。
- `mode_ext.bar_begin` 不导入。
- `preview` 不导入。
- `extra` 不导入。
- 自定义 hitsound（普通音符上的 `sound`/`vol`）目前不导入；谱面内只保留 BGM 事件的声音。
- 含变速的谱面：**音符时间会按分段 BPM 正确换算**，但当前视觉节拍网格只显示第一段 BPM。
- 导入时默认使用**单色（蓝）**，因为 Malody 本身没有颜色信息。要让它参与 CHROMA PULSE 的换色机制，可在制谱器里载入该 Malody 谱面，把“配色”改成双色/三色后保存。

### 3.6 曲目分组、ID 与媒体

- 同一首曲目的多个 `.mc` 会按 `meta.song.id` 分组；没有 `song.id` 时按 `title + artist` 分组。
- 曲目 ID 是 `malody_<song.id>`；没有 `song.id` 时使用 `malody_<title|artist 的哈希>`。
- 按 BGM 的 `sound`/`meta.background` 文件名匹配音频和封面；匹配不到时：
  - 如果整个导入里只有 1 个音频/图片，则用它；
  - 也可以在选择 `.mc` 时手动补选音频/封面。
- 音频文件会检查文件头：
  - `ID3` 或 MPEG 帧头 → 当作 `audio/mpeg`
  - `OggS` → `audio/ogg`
  - `RIFF` → `audio/wav`
  - 因此 `0/` 里实际是 MP3 的 `.ogg` 也能正确播放。
- 同一个曲目 ID 再次导入会替换已有曲目，但谱面 ID 不变，已有最佳成绩会保留。
- 导入曲目会保存到浏览器 IndexedDB（`chroma-pulse-imports-v1`），重新打开页面后自动恢复；音频/封面也一起保存。

## 4. CHROMA PULSE 的谱面文件格式

### 4.1 谱面文件

内置谱面放在：

```
chart/<难度>/<歌曲ID>.js
```

文件内容是：

```js
(window.CHROMA_CHARTS = window.CHROMA_CHARTS || {})["歌曲ID:难度"] = {
  songId, difficulty, difficultyLabel, level, charter,
  lanes, colors,
  bpm, beatOffset, bars, duration, endTime,
  blocks: [[start秒, end秒, "blue"|"red"|"gold"], ...],
  notes: [[time秒, lane, "tap"|"hold"|"light", end秒], ...],
  desc
};
```

| 字段 | 说明 |
| --- | --- |
| `lanes` | 轨道数（本游戏不使用 Malody 的 `mode_ext`） |
| `bpm` | 该谱面的 BPM |
| `beatOffset` | 拍点 0 在音频中的秒数；可以为负 |
| `duration` | 音频时长 |
| `endTime` | 演奏结束时间 |
| `blocks` | 颜色切换时间块 |
| `notes` | 音符数组；`end` 对点按等于 `time` |
| `desc` | 难度说明 |

### 4.2 曲目资料

`id/songs.js` 里的 `window.CHROMA_SONGS` 数组包含内置曲目和静态导入曲目：

```js
{
  id, index, title, en, lyricist, composer, singer, charter,
  bpm, beatOffset, duration,
  audio, cover, audioName, coverName,
  boss, another,
  imported, source,
  defaultDiff, difficulties, levels,
  diffInfo
}
```

导入/自制曲目的 `diffInfo` 形如：

```js
{
  custom: {
    label: "TEST",
    desc: "4K TEST Lv.9.5",
    approach: 1.8
  }
}
```

`imported: true` 的曲目不参与 MASTER / INSANE 解锁，所有难度直接可玩。

### 4.3 曲目包 `.js`

制谱器“导出游戏谱面 .js”会生成一个自包含脚本：

- 内置 `song`（音频/封面是 base64 data URL）
- `charts` 数组
- 运行时优先调用 `ChromaImport.importGamePack`，否则调用 `__chroma.addSongPackage`，再否则在页面主脚本加载前 push 到 `CHROMA_SONGS` / `CHROMA_CHARTS`

用法：

1. 放到 `chroma-pulse.html` 同目录，在主内联 `<script>` 之前加：
   ```html
   <script src="你的曲目包.js"></script>
   ```
2. 或在已经打开的游戏里用脚本方式引入，也会自动加入当前游戏。

因为音频/封面内嵌在 base64 中，这个 JS 会明显大于普通谱面文件。

## 5. 制谱器使用

入口：首页/选关页的“制谱器”。

1. 导入音频、封面。
2. 填写标题、作者、作词、作曲、演唱、谱师。
3. 设置难度名、定数、轨道数（2–8）、配色（单/双/三色）、换色小节数、BPM、拍点 0 音频位置（毫秒）。
4. 点击“用当前播放位置设为 0 拍”可以校准拍点。
5. 画布：
   - 点击放点按/轻键；
   - 拖动放长条；
   - “擦除”工具点击音符删除；
   - 滚轮滚动时间轴，放大/缩小改变可见拍数；
   - 右侧/底部有播放、跟随、定位当前、撤销、清空。
6. “保存到游戏”会立即加入曲目列表并存入浏览器 IndexedDB；“保存并试玩”会直接开始。
7. “导出 Malody .mc”生成 `.mc`；请把音频和封面与它放在一起。
8. “导出游戏谱面 .js”生成内嵌音频/封面的曲目包。

当前制谱器是**恒定 BPM**、不处理 SV、不处理 Malody 的自定义 hitsound。Malody 变速谱面可以载入编辑，但编辑时按第一段 BPM 显示网格。

## 6. 参考

- [Malody_osu_con format specification](https://raw.githubusercontent.com/ScarletSnow123/Malody_osu_con/main/docs/format-spec.md)
- [Quaver MalodyFile.cs](https://raw.githubusercontent.com/Quaver/Quaver.API/master/Quaver.API/Maps/Parsers/Malody/MalodyFile.cs)
- `0/` 文件夹中的三张 `.mc`、`.mc_`、MP3/ID3 音频与背景图
