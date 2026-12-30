# Guess · 语境记单词

一个「看句意、填单词」的英语词汇网页应用：读英文例句和中文翻译，把空格里的单词拼出来；每个词按记忆曲线安排下一次复习，并用 1–5 星展示熟练度。

- **GitHub 仓库**：<https://github.com/MasterSumCloud/LearnVist>（公开）
- **形态**：纯静态站点（HTML + CSS + 原生 JS），零依赖、零构建，上传 5 个文件即可运行
- **词库规模**：内置 6093 词（9 个分组），另支持每个账号上传自定义词库
- **数据存储**：进度全部保存在浏览器 `localStorage`，无服务端数据库
- **Android 应用**：`android/` 原生 WebView 离线壳，`./android/build-apk.sh` 一键打包 APK（见 [第 10 节](#10-打包-android-apk)）

> 如果你是自动化代理（AI）：网页部署只读 [第 9 节「自动部署」](#9-自动部署ai-可执行)（先读 9.1 的 JSON 规格，再按 9.3 的步骤执行）；打包 APK 读 [第 10 节](#10-打包-android-apk)。

## 界面预览

| 首页 | 答题 |
| --- | --- |
| ![首页：今日进度、词库切换与熟练度入口](docs/screenshots/home.png) | ![答题：读例句与中文翻译，填出空格里的单词](docs/screenshots/study.png) |
| **一次写对**：展示词条详情与星级，朗读整句后自动进入下一词 | **看答案 / 拼错**：进入照抄阶段，拼对后才能继续 |
| ![一次写对：填对的答案变绿，展示词义、1 星熟练度与下次复习时间](docs/screenshots/correct.png) | ![看答案后照抄：显示完整例句、答案与词条详情](docs/screenshots/reveal.png) |

---

## 目录

1. [功能一览](#1-功能一览)
2. [本地运行](#2-本地运行)
3. [项目结构](#3-项目结构)
4. [学习机制](#4-学习机制)
5. [词库体系](#5-词库体系)
6. [账号与本地存储](#6-账号与本地存储)
7. [自定义词库 CSV 格式](#7-自定义词库-csv-格式)
8. [二次开发指南](#8-二次开发指南)
9. [自动部署（AI 可执行）](#9-自动部署ai-可执行)
10. [打包 Android APK](#10-打包-android-apk)
11. [已知限制](#11-已知限制)

---

## 1. 功能一览

| 模块 | 说明 |
| --- | --- |
| 语境填空 | 显示英文例句（空格为 `___`）、整句中文翻译、词性、字母格；输入答案后校验 |
| 答错/看答案 | 立即显示答案并降档，进入「照抄拼写」模式：必须把单词正确拼一遍才能继续 |
| 答对 | 展示详情（音标、词义、下次复习时间、星级），朗读完整例句，读完后自动进入下一词（Enter 可跳过朗读） |
| 提示 | 每张卡最多 2 次：第 1 次给首字母；第 2 次普通词库给词义，零基础词库给尾字母。用过提示不升档 |
| 记忆曲线 | 8 个记忆盒（0–7），复习间隔 0/1/3/7/14/30/60/120 天；答对升一盒、答错降一盒 |
| 五档星级 | 1★=1/3 天，2★=7/14 天，3★=30 天，4★=60 天，5★=120 天；首页面板按五档汇总，词汇本按熟练度从高到低列出当前词库已学单词 |
| 多词库 | 分级（全部/A2/B1/B2/C1）、专项（零基础/日常物品/四级/六级/生活口语）、自定义词库；每库独立新词额度与未完成分组 |
| 多账号 | 本机注册/登录/切换账号，进度按账号隔离；多标签页可同时使用不同账号 |
| 自定义词库 | 上传固定格式 CSV，生成账号私有词库（最多 20 个/账号，每个最多 2000 词） |
| 语音 | 浏览器 `speechSynthesis` 朗读单词和例句，带超时兜底，不会卡住流程 |
| 每日目标 | 每日 20 张卡片（首页圆环），连续达标天数显示在顶栏 |

---

## 2. 本地运行

不需要安装依赖或构建，直接用任意静态服务器打开根目录即可：

```bash
cd <项目根目录>
python3 -m http.server 8766 --bind 127.0.0.1
# 浏览器访问 http://127.0.0.1:8766/
```

> 不要用 `file://` 直接双击 `index.html`：部分浏览器的 `localStorage` / `speechSynthesis` / 剪贴板行为会受限。

运行依赖：现代浏览器（Chrome / Edge / Safari / Firefox）。开发与校验需要 `node`、`ssh`、`rsync`、`curl`。

---

## 3. 项目结构

```
.
├── index.html          # 单页结构：首页 / 学习页 / 完成页 + 账号、词汇本、上传词库弹窗
├── styles.css          # 全部样式（含桌面与 ≤600px 移动端响应式）
├── data.js             # 内置词库：window.GUESS_WORDS = [ ... ]（约 1.8 MB）
├── auth.js             # 本机多账号：GuessAuth（账号表、密码哈希、数据 key 隔离）
├── app.js              # 全部业务逻辑：组卷、作答、SRS、朗读、词库目录、自定义词库
├── deploy.sh           # 自动部署脚本：部署 / --check / --rollback / --help
├── deploy/
│   └── guess.conf      # 线上 nginx 站点配置（同步到 /etc/nginx/conf.d/guess.conf）
├── android/            # Android 离线壳（原生 WebView + 系统 TTS，无 Gradle 依赖）
│   ├── AndroidManifest.xml
│   ├── src/…/MainActivity.java   # 资源拦截、返回键、文件选择、TTS 桥
│   ├── res/            # 图标、主题、字符串
│   ├── tools/make-icons.py       # 重新生成启动图标（可选）
│   └── build-apk.sh    # 一键构建、签名、校验 APK
├── docs/screenshots/   # README 界面截图（home / study / correct / reveal.png）与 app-icon.png
├── README.md           # 本文档
├── dist/               # APK 等构建产物（.gitignore，不提交；通过 Releases 分发）
└── .workbuddy/memory/  # 项目开发日志（不部署）
```

页面脚本加载顺序固定：`data.js` → `auth.js` → `app.js`（均放在 `</body>` 前）。

---

## 4. 学习机制

### 4.1 一张卡片的流程

1. **出题**：显示例句（空格替换为字母格）、中文翻译、词性；零基础词库还会在卡片上方直接显示中文意思。
2. **输入**（`typing`）：
   - 输对了且未用提示 → 结果 `good`（升一档）；
   - 用过提示后答对 → 结果 `hard`（不升不降）；
   - 输错、或点「显示答案」/空输入回车 → 结果 `again`（降一档），立即进入 `copy` 阶段并显示答案。
3. **照抄**（`copy`）：答案会显示出来，必须把单词正确拼一遍；拼对才进入下一步，拼错只提示。
4. **答对/照抄成功**（`correct`）：展示单词详情，朗读填入答案后的完整例句，读完约 0.42 秒后自动进入下一词。
   - `Enter` / 「跳过朗读」立即进入下一词；
   - 朗读失败、无语音包、引擎不回调时会由超时兜底自动继续（1.8 秒未开口 / 估算时长上限）。

答案比较规则：忽略大小写、空格、撇号、连字符，只比较字母（`norm()`）；例如 `what's up` 输入 `whats up` 也算对。输入框 `maxLength` 等于答案字母数。

### 4.2 记忆盒与熟练度

| 记忆盒 `box` | 复习间隔 | 星级 | 含义 |
| --- | --- | --- | --- |
| 0 | 忘记后约 10 分钟 | ☆☆☆☆☆ 待巩固 | 刚答错 / 看答案 |
| 1 | 1 天 | ★☆☆☆☆ | 刚记住 |
| 2 | 3 天 | ★☆☆☆☆ | 刚记住 |
| 3 | 7 天 | ★★☆☆☆ | 开始稳定 |
| 4 | 14 天 | ★★☆☆☆ | 开始稳定 |
| 5 | 30 天 | ★★★☆☆ | 比较牢固 |
| 6 | 60 天 | ★★★★☆ | 长期记忆 |
| 7 | 120 天 | ★★★★★ | 完全掌握（`MASTER_BOX`） |

结果对记忆盒的影响（`applyResult()`）：

- `good`（一次写对、没用提示）：`box = min(7, box + 1)`；
- `hard`（用过提示后写对）：`box = max(1, box)`，**不升不降**；
- `again`（拼错 / 看答案）：`box = max(0, box - 1)`；`box` 为 0 时 10 分钟后到期，否则按新盒间隔到期；
- 自由复习（`free`）模式下答对只保证 `box ≥ 1`，不会额外升级。

同一组内答错（`again`）的词会在约 5 张之后重新插入队列，同一个词一组内最多追加 2 次，避免死循环。

### 4.3 组卷与额度

- 每组最多 **20 张**（`SESSION_MAX`）。
- 每日目标 **20 张**（`DAILY_GOAL`），首页圆环显示 `今日卡片数 / 20`。
- 每日新词上限 **10 个 / 词库**（`DAILY_NEW`），按词库独立计数（`daily[date].newByBank[bank]`）。
- 组卷顺序：到期复习词与新词交替洗牌；「全部」词库的新词按 A2 → B1 → B2 → C1 由易到难。
- 每个词库未学完的那一组单独保存在 `store.sessions[bank]`，切换词库再切回来可以继续；首页「开始学习」优先续上未完成的分组。
- 当没有到期复习、也没有新词额度，但该词库已有学过的词时，自动进入 **自由复习**：从已学词中随机抽最多 20 个，不改新词计数、答对不额外升级。
- 完成页展示本组统计、每个词的结果与星级；若还有可学内容按钮为「再来一组」，否则为「自由复习一组」。

### 4.4 快捷键与交互

- `Enter`：提交答案 / 校验照抄 / 跳过朗读进入下一词 / 完成页开始下一组；
- 输入框为空时按 `Enter` 等于「显示答案」；
- 中文输入法选词时的 `Enter` 不会误提交（判断 `isComposing`）；
- `Esc`：关闭账号、词汇本、上传词库弹窗；
- 提示按钮 2 次用完后禁用；朗读按钮随时可手动点（答对后的朗读阶段再点会重听并继续自动跳转）。

---

## 5. 词库体系

### 5.1 内置词库（共 6093 词）

| `bank id` | 名称 | 数量 | 词条特征 | 说明 |
| --- | --- | --- | --- | --- |
| `all` | 全部 | 450 | 仅 `level`，无 `theme` | 四档分级词的合集，新词按 A2→B1→B2→C1 出题 |
| `A2` / `B1` / `B2` / `C1` | 分级 | 110 / 120 / 120 / 100 | 同上 | 与「全部」共享进度 |
| `starter` | 零基础 | 100 | `theme:"starter"`, `level:"A1"` | 极短例句（≤6 词），开局直接标中文，提示为首字母→尾字母 |
| `daily` | 日常物品 | 214 | `theme:"daily"` | 家电、家具、厨房餐具、卫浴清洁、蔬果、食物饮品、衣物配饰、文具、工具杂物 |
| `cet4` | 四级 | 3472 | `theme:"cet4"`, `level:"CET4"` | 大学英语四级词汇 |
| `cet6` | 六级 | 1206 | `theme:"cet6"`, `level:"CET6"` | 大学英语六级词汇（与四级及他库去重后的新增词） |
| `life` | 生活口语 | 651 | `theme:"life"`, `level:"LIFE"` | 10 组：寒暄闲聊 73、超市购物 60、餐厅点单 60、外卖快递 55、公共交通 60、问路出行 55、结账支付 55、生活服务 64、美剧高频口语 109、状态与评价 60 |
| `custom:<id>` | 自定义 | ≤2000 / 库 | `theme:"custom:<id>"`, `level:"CUSTOM"` | 账号上传生成，最多 20 个 / 账号 |

补充说明：

- 专项词库允许与其它词库重复收录（例如 `life` 里有 `milk`，`daily` 里也有），但**各库进度互相独立**。
- 分级四库（`all/A2/B1/B2/C1`）视为同一个「分级」进度桶，共享进度。
- `life` 中部分短语没有音标（详情页隐藏音标行）；42 个句首空格的答案首字母大写（如 `Hello`），输入不区分大小写。
- 部分词条带 `alts`（其他可接受拼写，如 `gram`/`kilogram`、`color`/`colour`、`grey`/`gray`、`torch`/`flashlight`）。

### 5.2 词条字段

```js
{
  word: "fridge",            // 原形/词条名（词库内唯一）
  phonetic: "/frɪdʒ/",       // 音标，短语可为空字符串
  pos: "n.",                 // 词性
  zh: "冰箱",                // 中文词义（提示与详情用）
  level: "A2",               // 分级：A2/B1/B2/C1；专项：A1/CET4/CET6/LIFE；自定义：CUSTOM
  theme: "daily",            // 可选；专项词库为 starter/daily/cet4/cet6/life，自定义为 custom:<id>
  group: "家电",             // 可选；分组名（自定义词库默认为词库名）
  sentence: "Put the milk in the ___ so it stays fresh.",  // 恰好一个 ___
  answer: "fridge",          // 空格处应填的确切形式
  sentenceZh: "把牛奶放进冰箱，这样能保持新鲜。",
  alts: ["fridge2"]          // 可选；其他可接受拼写
}
```

> 例句里 `sentence` 必须恰好包含一个 `___`，且 `answer` 不能已经出现在其它位置；`answer` 可以是变形（如 `skills`）。

### 5.3 进度键 `progKey(bank, word)`

`store.progress` 以进度键索引，规则在 `app.js` 的 `progKey()`：

1. **分级组**（`all/A2/B1/B2/C1`）统一归到 `graded` 桶；专项词库归到自己的 `bank` 桶；自定义词库归到 `custom:<id>` 桶。
2. 内置词：取该词在 `data.js` 中**首次出现**的桶作为 `owner`。
   - 如果查询的桶等于 `owner` → 键为 `word`（纯单词，兼容最早版本数据）；
   - 否则 → 键为 `<bank>::<word>`（例如 `life::milk`）。
3. 自定义词库：始终为 `custom:<id>::<word>`，与任何内置词库互不影响。

含义：同一个内置单词在不同专项词库里各有独立记忆盒；分级四库之间共享；同词在 `life`（或其它专项库）与它的归属库里互不干扰。

### 5.4 运行时词库目录

`app.js` 启动时把 `BASE_WORDS`（`data.js` 快照）与当前账号的 `customBanks` 合并成运行时 `WORDS`，并用 `getBankCatalog()` 缓存 `{ bank: { list: [...], map: {word: entry} } }`。新增/删除自定义词库、切换账号后调用 `rebuildRuntime()` 重建目录。

---

## 6. 账号与本地存储

> 账号是**本机、浏览器本地**的多账号，用于在一台设备上隔离不同人的学习进度；密码只在本地做哈希校验，不是服务端鉴权，也没有跨设备同步。

### 6.1 存储键

| 存储位置 | key | 内容 |
| --- | --- | --- |
| `localStorage` | `guess-auth-v1` | `{ version:1, accounts:[{ id, name, salt, hash, createdAt, lastLoginAt }], lastId }` |
| `localStorage` | `guess-vocab-v1` | 游客的学习数据（store，见 6.2） |
| `localStorage` | `guess-vocab-v1@u:<id>` | 某个账号的学习数据 |
| `localStorage` | `guess-custom-v1` | 游客的自定义词库 `{ banks:[...] }` |
| `localStorage` | `guess-custom-v1@u:<id>` | 某个账号的自定义词库 |
| `sessionStorage` | `guess-active-account` | 当前标签页使用的账号 id；`guest` 表示游客；新标签页无值时沿用 `auth.lastId` |

### 6.2 学习数据 store 结构

```json
{
  "progress": {
    "fridge": { "box": 2, "due": 1790000000000, "seen": 2, "good": 1, "hard": 0, "again": 1, "first": 1789900000000, "last": 1789950000000 },
    "life::milk": { "box": 1, "due": 1789990000000, "seen": 1, "good": 1, "hard": 0, "again": 0, "first": 1789950000000, "last": 1789950000000 }
  },
  "daily": {
    "2026-12-29": { "cards": 22, "good": 16, "newWords": 10, "newByBank": { "cet4": 10 } }
  },
  "settings": { "level": "all" },
  "sessions": {
    "cet4": {
      "bank": "cet4",
      "queue": [{ "id": "abandon", "isNew": true }],
      "idx": 3,
      "results": [{ "id": "abandon", "isNew": true, "free": false, "result": "good", "hint": false, "attempts": 0 }],
      "startedAt": 1790000000000,
      "free": false
    }
  },
  "session": null
}
```

- `settings.level`：当前词库 id（`all/A2/B1/B2/C1/starter/daily/cet4/cet6/life/custom:<id>`）。
- `session`：当前词库分组在 `sessions[level]` 的镜像，仅为兼容旧读取方式；每个词库各自的未完成分组看 `sessions[bank]`。
- `progress[k].due` 为到期时间戳（毫秒）；`first`/`last` 为首次/最近作答时间。
- `daily[YYYY-MM-DD]` 的日期取浏览器本地日期；`newByBank` 记录当天各词库已用新词数。
- `auth.js` 的 `normalizeStore()` 会自动把旧版单 `session` 迁移到 `sessions[bank]`、为旧 `daily` 补 `newByBank`。

### 6.3 账号规则

- 用户名：`^[\w\u4e00-\u9fa5]{2,20}$`（中文、字母、数字、下划线，2–20 位），不区分大小写唯一；密码 6–64 位。
- 密码哈希：`sha256(salt + ":" + password)` 后再迭代 1000 轮 `sha256(h + ":" + salt)`，`salt` 为 16 字节随机十六进制；结果存 `hash`，不存明文。
- 注册时可勾选「把本机游客进度转入新账号」（有游客进度时默认勾选）：会转移 `progress/daily/settings` 与游客自定义词库，并清空游客区；未勾选则留在游客区。
- 登录：校验密码后切换到该账号；切换已有账号：需要输入目标账号密码。
- 退出登录：回到游客模式（不删除账号及其进度）。
- 多标签页：
  - 每个标签页用 `sessionStorage` 记住自己的账号，所以两个标签页可同时登录不同账号，互不覆盖；
  - 同一账号开在多个标签页时，`storage` 事件会让首页/账号界面同步刷新；学习页在返回首页时重新载入最新数据（避免打断当前答题）；
  - 其它标签页修改自定义词库也会同步。
- 重置学习记录：只清空**当前账号/游客**的 store（进度、每日统计、设置、分组），**不会**删除账号和自定义词库；其他账号不受影响。

---

## 7. 自定义词库 CSV 格式

入口：首页「自定义词库」行 →「上传词库」。可先点「下载模板」得到带 BOM 的 `Guess自定义词库模板.csv`（含 3 行示例）。

### 7.1 表头

```
word,phonetic,pos,zh,sentence,answer,sentenceZh,alts
```

| 列 | 必填 | 说明 | 兼容的中文表头别名（不区分大小写、去空格） |
| --- | --- | --- | --- |
| `word` | ✅ | 词条名，只能含英文字母、空格、撇号、连字符、`&`，字母数 ≤24 | 单词、词、英文、英文单词 |
| `phonetic` | | 音标；没有首尾 `/` 会自动补上 | 音标、读音、ipa |
| `pos` | | 词性，最长 12 字符；留空时含空格/撇号记为 `phr.`，否则 `n.` | 词性 |
| `zh` | ✅ | 中文释义，≤120 字符 | 释义、中文、中文释义、中文意思、意思、翻译、meaning |
| `sentence` | ✅ | 英文例句，必须**恰好一个** `___`（3 个及以上连续下划线会规范为 `___`），≤240 字符 | 例句、英文例句 |
| `answer` | | 空格处应填形式；默认等于 `word`；同样受词条名字符规则限制，字母数 ≤24 | 答案、填空、句中形式、单词形式 |
| `sentenceZh` | ✅ | 整句中文翻译，≤240 字符 | 例句翻译、例句中文、例句释义、例句意思、句子翻译、翻译例句 |
| `alts` | | 其他可接受拼写，用 `\|`、`;` 或 `；` 分隔；不区分大小写去重；必须合法且字母数不超过 `answer` | 可接受拼写、其他拼写、备选拼写 |

### 7.2 校验规则（任一行不通过，整个文件拒绝）

- 文件 ≤ 3 MB；数据行 1–2000 行；每账号最多 20 个自定义词库；
- 必填列缺一不可；每行 `word/zh/sentence/sentenceZh` 不能为空；
- `sentence` 的空格数必须恰好为 1；
- `answer` 不能已经出现在例句的其它位置（不区分大小写、按词边界判断，如 `milk` 不会误判 `milkshake`）；
- 同一次上传内 `word` 不能重复（不区分大小写）；
- 所有字段不能包含 `<` 或 `>`；
- 错误会带行号列出（最多 12 条），修正后重新上传。

### 7.3 编码与解析

- 支持 UTF-8（带不带 BOM 均可）与 GBK/GB2312（UTF-8 严格解码失败时自动回退到 GBK）；
- 分隔符默认逗号；若首行只有制表符没有逗号则按 Tab 分隔；
- 支持 RFC 风格双引号字段（字段内可含逗号、换行，`""` 表示一个引号），CRLF/LF 换行均可；
- 空行自动忽略。

### 7.4 上传后的行为

- 词库名：上传弹窗输入的名称 → 文件名（去扩展名）→「我的词库」，最长 20 字符；重名自动加 ` (2)`、` (3)`；
- 新词库 id 形如 `b<时间36进制><4位随机>`，`bankId = custom:<id>`；
- 上传成功立即切到新词库并提示；首页「自定义词库」行出现新 chip；上传弹窗下方「我的词库」列表可删除（删除会同时清掉该库的进度与会话，若正在使用则回退到「全部」）；
- 词条写入 `guess-custom-v1[@u:<id>]`，进度键固定 `custom:<id>::<word>`，与内置词库、其他自定义词库完全独立。

---

## 8. 二次开发指南

### 8.1 增加/修改单词

直接编辑 `data.js` 的 `window.GUESS_WORDS` 数组。加点后务必运行自检：

```bash
node --check app.js && node --check auth.js && node --check data.js
node -e '
global.window = {};
require("./data.js");
const W = window.GUESS_WORDS, counts = {}, bad = [];
const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
W.forEach((w, i) => {
  counts[w.theme || w.level] = (counts[w.theme || w.level] || 0) + 1;
  if (!w.word || !w.zh || !w.sentence || !w.sentenceZh || !w.answer) bad.push([i, "缺少必填字段", w.word]);
  if (((w.sentence || "").match(/___/g) || []).length !== 1) bad.push([i, "空格不是恰好一个", w.word]);
  const rest = (w.sentence || "").replace("___", " ").toLowerCase();
  if (new RegExp("(^|[^a-z])" + esc(String(w.answer || "").toLowerCase()) + "([^a-z]|$)").test(rest)) bad.push([i, "例句别处泄漏答案", w.word]);
});
console.log("词条总数:", W.length, counts);
if (bad.length) { console.error("发现问题:", bad.slice(0, 10)); process.exit(1); }
console.log("数据自检通过");
'
```

手工检查还可以看：同一词条在同库不要重复；`answer` 字母数要 ≥ `alts` 中每个备选的字母数（输入框按答案长度截断）；专项词库的 `theme` 要和 `bank id` 一致。修改后重新部署（见第 9 节）。

### 8.2 新增一个内置专项词库（checklist）

1. `data.js`：添加 `theme:"<新id>"`、`level:"<新 level>"` 的词条；
2. `index.html`：在 `#themeChips` 里加 `<button class="lv" type="button" data-level="<新id>">名称</button>`；
3. `app.js`：
   - `THEME_LABELS` 加 `"<新id>": "名称"`；
   - `BANK_IDS` 数组加 `"<新id>"`；
   - `init()` 里的 `counts` 初始化与 `WORDS.forEach` 计数、`el.bankInfo` 文案按需要加该库；
4. 其它（新词池、每库新词额度、分组会话、五档熟练度、词汇本、进度键、删除保护）都由通用的 `theme` 逻辑自动生效；
5. 跑上面的数据自检，并本地实际切换词库答几张验证；最后 `./deploy.sh`。

### 8.3 关键函数索引（`app.js`）

| 关注点 | 函数 |
| --- | --- |
| 存储加载/保存 | `loadActive` / `applyActiveAccount` / `saveStore` / `onStorage` |
| 组卷与额度 | `newPool` / `availInfo` / `buildSession` / `goLearn` / `finishSession` |
| 出题与作答 | `loadCard` / `submitTyping` / `revealByUser` / `startCopy` / `evaluateCopy` / `copySuccess` / `finishCard` / `nextCard` |
| SRS | `applyResult` / `starsForBox` / `progKey` / `ownerBucketOf` |
| 词库目录 | `getBankCatalog` / `bankWordList` / `lookupWord` / `rebuildRuntime` |
| 账号 | `renderAuthModal` / `doLogin` / `doRegister` / `doSwitch` / `doLogout` |
| 自定义词库 | `templateCsvText` / `parseCsvRows` / `decodeBankBuffer` / `buildBankFromText` / `addCustomBank` / `deleteCustomBank` |
| 朗读 | `speak` / `readSentenceThenAdvance` / `manualSpeak` / `clearAuto` |
| 熟练度面板/词汇本 | `renderHome` / `renderProficiency` / `renderVocabModal` |

---

## 9. 自动部署（AI 可执行）

> **给 AI 的说明**：本节是自包含的部署规范。**部署目标服务器地址不随仓库公开**，由运行环境的 `DEPLOY_HOST` 环境变量、项目根目录未跟踪文件 `.deploy-target`（内容为一行主机地址，已列入 `.gitignore`）或命令行参数提供；若三者都没有，停止并向用户索要地址。只需读取 9.1 的 JSON 规格与 9.3 的步骤即可完成部署；不要凭猜测改动服务器上其它内容，不需要也不允许读取私钥内容。

### 9.1 机器可读部署规格

```json
{
  "spec": "guess-vocab-deploy",
  "version": 2,
  "updated": "2026-12-29",
  "project": "Guess · 语境记单词",
  "source": {
    "dir": ".",
    "files": ["index.html", "styles.css", "data.js", "app.js", "auth.js"],
    "not_shipped": ["README.md", "deploy.sh", "deploy/", "docs/", ".workbuddy/", ".deploy-target"]
  },
  "target": {
    "host_source_order": ["CLI 参数 <host>", "环境变量 DEPLOY_HOST", "项目根目录文件 .deploy-target"],
    "host_env": "DEPLOY_HOST",
    "host_file": ".deploy-target",
    "host_note": "目标地址与私钥由项目所有者私下提供，不写入公开仓库",
    "user": "root",
    "ssh_port": 22,
    "url_template": "http://<host>/",
    "site_dir": "/var/www/guess",
    "backup_dir": "/var/www/.guess-backup",
    "backups_kept": 5,
    "nginx_conf_remote": "/etc/nginx/conf.d/guess.conf",
    "nginx_conf_local": "deploy/guess.conf"
  },
  "auth": {
    "method": "ssh-key",
    "key_path": "~/.ssh/guess_deploy",
    "key_override_env": "DEPLOY_KEY",
    "non_interactive": true,
    "password_login_supported": false
  },
  "commands": {
    "deploy": "./deploy.sh",
    "deploy_explicit_host": "DEPLOY_HOST=<host> ./deploy.sh",
    "verify": "./deploy.sh --check",
    "rollback": "./deploy.sh --rollback",
    "help": "./deploy.sh --help",
    "precheck_local": "node --check app.js && node --check auth.js && node --check data.js"
  },
  "success": {
    "exit_code": 0,
    "deploy_stdout_contains": "全部校验通过",
    "verify_requires": "5 行 [OK] 线上内容一致"
  },
  "failure_policy": {
    "local_precheck_failed": "不部署，先修复本地文件",
    "missing_host": "停止并向用户索要服务器地址；可写入 .deploy-target（未跟踪文件）后重试",
    "missing_key": "停止并向用户索要部署私钥（放到 ~/.ssh/guess_deploy，chmod 600）",
    "ssh_exit_255": "报告网络或密钥错误，不重试密码登录",
    "nginx_test_failed": "不重载 nginx，保留线上旧配置并报告",
    "post_deploy_verify_failed": "执行 ./deploy.sh --rollback 并报告"
  },
  "forbidden": [
    "不要读取、打印或提交 ~/.ssh/guess_deploy 的内容",
    "不要把服务器地址、密码、私钥写入仓库、文档或日志",
    "不要尝试密码登录、不要暴力重试",
    "不要修改服务器上 /var/www/guess 与本项目 nginx 配置之外的任何文件",
    "不要跳过部署后的 ./deploy.sh --check"
  ]
}
```

### 9.2 `deploy.sh` 行为说明

服务器地址解析顺序：命令行参数 `<host>` → 环境变量 `DEPLOY_HOST` → 项目根目录 `.deploy-target` 文件（第一行/唯一一行，自动去掉空白）。本机只需在根目录放一份 `.deploy-target`，即可继续用 `./deploy.sh` 一键部署；该文件已在 `.gitignore` 中，不会被提交。

| 命令 | 作用 | 是否改动线上 |
| --- | --- | --- |
| `./deploy.sh` | 备份当前线上版本（保留最近 5 份）→ rsync 上传 5 个文件 → 必要时同步 nginx 配置并 `nginx -t && systemctl reload nginx` → 服务器本地 `curl 127.0.0.1` 自检 → 校验服务器文件与公网 HTTP 内容均与本地逐字节一致 | 是 |
| `./deploy.sh --check` | 通过公网 HTTP 拉取 5 个文件并与本地 sha256 比对（无需 ssh） | 否 |
| `./deploy.sh --rollback` | 用最近一份备份恢复 `/var/www/guess`，并要求 5 个文件均可 200 访问 | 是（回滚） |
| `./deploy.sh <host>` | 部署到指定服务器（优先级最高，需已配置同一公钥） | 是 |
| `DEPLOY_HOST=<host> ./deploy.sh` | 用环境变量指定服务器 | 是 |
| `./deploy.sh --help` | 打印用法 | 否 |

细节：

- SSH 使用 `BatchMode=yes`，任何需要交互（密码、确认 host key 等）的情况都会直接失败而不是挂起；
- rsync 只包含 `index.html styles.css data.js app.js auth.js`，`--exclude='*'` 保护服务器上其它文件；`--delete` 只清理这 5 个文件的旧版本；
- nginx 配置只有在本地 `deploy/guess.conf` 的 sha256 与服务器 `/etc/nginx/conf.d/guess.conf` 不同时才上传并 reload；`deploy/guess.conf` 不写死域名/IP，作为 80 端口的 `default_server` 站点；
- 备份目录：`/var/www/.guess-backup/<YYYYMMDD-HHMMSS>/`，部署前 `cp -a` 整个 `/var/www/guess`，保留最近 5 份；
- 退出码：`0` 成功；非 0 失败（未提供服务器地址、缺私钥、缺站点文件、ssh/rsync 出错、nginx 测试失败、校验不一致等），错误信息输出到 stderr。

### 9.3 AI 执行步骤（按顺序）

**Step 0 — 预检（只读）**

```bash
cd <项目根目录>        # 含 deploy.sh 的目录
bash -n deploy.sh
[ -n "${DEPLOY_HOST:-}" ] && echo HOST_OK || { [ -s .deploy-target ] && echo HOST_OK || echo HOST_MISSING; }
test -f ~/.ssh/guess_deploy && echo KEY_OK || echo KEY_MISSING
node --check app.js && node --check auth.js && node --check data.js && echo SYNTAX_OK
```

- `HOST_MISSING`：停止，向用户索要服务器地址；拿到后写入项目根目录 `.deploy-target`（一行地址，未跟踪）或使用 `DEPLOY_HOST=<host> ./deploy.sh`。
- `KEY_MISSING`：停止，告知用户把部署私钥放到 `~/.ssh/guess_deploy`（`chmod 600`），不要尝试密码登录。
- 若改动了 `data.js`：再跑 8.1 的数据自检；不通过则不部署。

**Step 1 — 部署**

```bash
./deploy.sh
echo "EXIT=$?"
```

期望输出关键行（同时退出码为 0；`<host>` 为实际服务器地址）：

```
==> 备份当前线上版本
  已备份到 /var/www/.guess-backup/<时间戳>
==> 同步静态文件到 /var/www/guess
  服务器本地自检: 200
  [OK] 服务器文件一致：index.html ...（共 5 行）
  [OK] 线上内容一致：http://<host>/index.html ...（共 5 行）
部署完成：http://<host>/（全部校验通过）
```

**Step 2 — 线上复检（独立于部署脚本的只读校验）**

```bash
./deploy.sh --check
echo "EXIT=$?"
```

期望：5 行 `[OK] 线上内容一致`，最后一行 `校验通过：线上 5 个文件与本地完全一致。`，退出码 0。

**Step 3 — 向用户汇报**

汇报内容至少包含：线上地址、`--check` 是否通过、本次改动的文件与词库总数（若相关）、备份时间戳。示例：

> 已部署到 `http://<host>/`。`./deploy.sh --check` 5/5 文件一致；部署前备份在 `/var/www/.guess-backup/<时间戳>`。

### 9.4 失败处理

| 现象 | 原因 | 处理 |
| --- | --- | --- |
| `未指定部署服务器` | 没有 `<host>` 参数、`DEPLOY_HOST` 和 `.deploy-target` | 向用户索要服务器地址；写入 `.deploy-target` 或 `DEPLOY_HOST=<host> ./deploy.sh` |
| `找不到部署私钥` | 本机没有 `~/.ssh/guess_deploy` | 停止并告知用户提供私钥；**不要**尝试密码登录或其他机器上的密钥 |
| `Permission denied (publickey)` / ssh 退出码 255 | 公钥未在服务器 `/root/.ssh/authorized_keys`、网络不通、22 端口不可达 | 报告 ssh 原始错误与网络探测结果（如 `nc -vz -w 5 <host> 22`），不要暴力重试 |
| `nginx: configuration file ... test failed` | `deploy/guess.conf` 语法错误 | 本地修正 `deploy/guess.conf`；服务器旧配置不会被重载，线上保持旧版可用 |
| `[FAIL] 线上内容与本地不一致` | CDN/缓存、上传未生效或目录权限 | 先看服务器文件校验是否通过；可重跑 `./deploy.sh`；仍失败则 `./deploy.sh --rollback` 回滚并报告 |
| `rsync: command not found`（服务器端） | 服务器缺少 rsync | 仅在用户确认后执行 `ssh -i ~/.ssh/guess_deploy root@<host> "dnf install -y rsync"` 后重试 |
| 任何部署后校验失败且原因不明 | — | `./deploy.sh --rollback`，确认 `--check` 恢复到部署前（若本地也已改则无法通过，回滚只保证网站可访问）并如实报告 |

> 回滚只恢复 `/var/www/guess` 的 5 个静态文件（不含 nginx 配置）。回滚后 `--check` 会与**当前本地文件**比较，因此本地若已改动，`--check` 不一致是预期现象；判断回滚成功以 `--rollback` 输出的 5 行 `[OK] 线上可访问` 与退出码 0 为准。

### 9.5 可直接粘贴给其他 AI 的指令

```text
请把当前项目（Guess 语境记单词，纯静态站点）部署到线上。
部署目标地址取环境变量 DEPLOY_HOST 或项目根目录 .deploy-target；两者都没有就先问我，不要猜。
1. 在项目根目录执行 `./deploy.sh`，要求退出码 0 且输出含「全部校验通过」。
2. 再执行 `./deploy.sh --check`，要求 5 个文件全部 [OK] 且退出码 0。
3. 若部署后校验失败，执行 `./deploy.sh --rollback`；若缺私钥或 ssh 失败，直接停止并告诉我原因。
约束：不要读取/输出 ~/.ssh/guess_deploy 的内容；不要尝试密码登录；不要修改服务器上 /var/www/guess 和 /etc/nginx/conf.d/guess.conf 之外的文件；不要跳过校验。完成后告诉我线上地址、校验结果和备份时间戳。
```

### 9.6 服务器与运维备忘

- 服务器：地址由 `DEPLOY_HOST` / `.deploy-target` 提供（不写入仓库），`root` 登录、SSH 22 端口，已安装 nginx 1.30.x 与 rsync；站点为 HTTP 80 端口，无域名、无 HTTPS；
- 站点目录 `/var/www/guess`（属主 root:root）；nginx 配置 `/etc/nginx/conf.d/guess.conf`（`deploy/guess.conf` 为源文件，作为 80 端口默认站点）；
- 缓存策略：HTML/CSS/JS 响应头 `Cache-Control: no-cache`，gzip 对 CSS/JS/`text/javascript` 生效（`data.js` 约 1.8 MB，gzip 后约 0.6 MB）；
- 查看线上实时状态（只读）：
  ```bash
  curl -fsS -o /dev/null -w 'HTTP %{http_code}\n' "http://${DEPLOY_HOST}/"
  ssh -i ~/.ssh/guess_deploy "root@${DEPLOY_HOST}" "ls -la /var/www/guess /var/www/.guess-backup"
  ```
- 部署私钥只保存在本机 `~/.ssh/guess_deploy`，不进入仓库和文档；服务器地址、密码不出现在任何公开文件与 git 历史里。

---

## 10. 打包 Android APK

`android/` 是一个原生 WebView 壳：把根目录的 5 个网页文件原样打进 APK 的 `assets/www/`，完全离线运行。`android/build-apk.sh` 不依赖 Gradle 或 Android Studio，只用 Android SDK 命令行工具即可一键出包。

### 10.1 壳的能力

- **资源映射**：`https://appassets.androidplatform.net/` 通过 `shouldInterceptRequest` 从 APK 的 `assets/www/` 读取，页面运行在固定的安全 origin 上，`localStorage`（账号、进度、自定义词库）与网页版行为一致；
- **系统朗读**：`app.js` 检测到 `window.GuessNative` 时改走 Android `TextToSpeech`——`GuessNative.speak(text, id)` 朗读，读完/出错回调 `window.__guessNativeSpeechDone(id)` 后再自动进入下一词；`GuessNative.stop()` 在跳过或切词时立即停止。没有原生桥时仍走浏览器 `speechSynthesis`，网页版不受影响；
- **文件选择**：实现 `onShowFileChooser`，自定义词库上传 CSV 可直接从手机文件管理器选择文件；
- **返回键**：弹窗打开 → 关闭弹窗；学习页 / 完成页 → 回到首页；首页再按 → 退出应用；
- **干净权限**：纯本地运行，不申请任何权限（没有 `INTERNET`）；竖屏锁定；浅色主题、状态栏与页面底色 `#F4EFE5` 一致，启动不闪白屏；
- **包信息**：applicationId `com.mastersumcloud.learnvist`，应用名 `LearnVist`，minSdk 24（Android 7.0），targetSdk 34（Android 14），versionName `1.0.0`。

### 10.2 构建

依赖：

| 工具 | 版本 / 位置 | 说明 |
| --- | --- | --- |
| JDK | 17（`javac`） | 脚本会尝试 `/usr/libexec/java_home -v 17` 或读取 `JAVA_HOME` |
| Android SDK | `platforms;android-34`、`build-tools;34.0.0` | `ANDROID_HOME`（默认找 `~/Library/Android/sdk` 或 `~/Android/Sdk`）；缺组件可用 `sdkmanager "platforms;android-34" "build-tools;34.0.0"` 安装 |
| python3 | 任意 3.x | 组装 APK：加入 `classes.dex`，保证 `resources.arsc` 不压缩存储 |

```bash
export ANDROID_HOME="$HOME/Library/Android/sdk"   # 按需
./android/build-apk.sh
# 成功标志（最后一行）：BUILD_OK dist/LearnVist-v1.0.0.apk
```

脚本流程：复制 5 个网页文件到 `android/build/assets/www/` → `aapt2 compile` / `aapt2 link`（资源 + Manifest + assets）→ `javac --release 8` → `d8` 生成 `classes.dex` → Python 组装 APK（`resources.arsc` 与 `classes.dex` 不压缩）→ `zipalign -p 4` → `apksigner sign`（v2 + v3）→ `apksigner verify`、`aapt2 dump badging` 自检。

### 10.3 签名密钥

- 默认读取 `~/.android-keys/learnvist-release.jks` 与 `~/.android-keys/learnvist-release.pass`（**不入库**）：别名 `learnvist`，密码文件为两行相同密码（第 1 行 keystore 密码、第 2 行 key 密码）；
- 可用 `KEYSTORE=... KEYSTORE_PASS_FILE=... KEY_ALIAS=... ./android/build-apk.sh` 覆盖；`UNSIGNED=1 ./android/build-apk.sh` 只构建未签名包；
- `DEBUG=1 ./android/build-apk.sh` 构建调试包 `dist/LearnVist-v<版本>-debug.apk`（`application-debuggable`，仅 debuggable 构建才开启 WebView 远程调试），用于 `adb` + DevTools 协议做端到端验证；不用于分发；
- 升级安装必须使用同一签名密钥，请妥善备份 `~/.android-keys/`；丢失后只能卸载重装（应用内进度会一起清空）；
- 2026-12-30 构建的 v1.0.0 证书 SHA-256：`47:14:04:7A:26:A0:04:32:4B:19:38:72:FE:3F:B5:93:07:25:9D:91:A8:ED:7A:5E:77:0D:83:05:4D:B2:61:22`。

### 10.4 修改版本与发布

- 版本号在 `android/AndroidManifest.xml` 的 `android:versionCode` / `android:versionName` 修改，APK 文件名自动跟随 versionName；
- 只改网页功能时，重新运行 `./android/build-apk.sh` 即可，无需改 Android 代码；
- 网页端的 `./deploy.sh` 只发布 5 个网页文件，不会动 APK；
- 发布到 GitHub Releases（手机可直接下载安装）：
  ```bash
  ~/.local/bin/gh release create v1.0.0 dist/LearnVist-v1.0.0.apk \
    --title "LearnVist v1.0.0 (Android APK)" --notes "首个 Android 安装包"
  ```

### 10.5 已验证 / 注意事项

**已验证**

- 构建与签名：`apksigner verify`（v2 + v3）通过；`zipalign -c -p 4` 通过；`aapt2 dump badging`：包名 `com.mastersumcloud.learnvist`、versionName `1.0.0`、minSdk 24、targetSdk 34、应用名 `LearnVist`、无 `uses-permission`（无 INTERNET 权限）；`resources.arsc` 与 `classes.dex` 均未压缩存储；APK 内 `assets/www/` 5 个文件与仓库逐字节一致；
- 逻辑测试：`GuessNative` 朗读桥新增 20 项 jsdom 集成测试（原生朗读、跳过停止、异常兜底、旧回调忽略）与原有 605 项网页测试全部通过；
- Android 14（API 34）ATD x86_64 模拟器端到端实测（debug 包 + WebView DevTools 协议，36 项断言全过）：安装启动后页面从 `https://appassets.androidplatform.net/index.html` 加载（词库 6093、CSS 底色、视口 393×802 无横向溢出）；开始学习 → 答对 → 详情/星级/进度写入；原生 TTS 不可用时自动回调并进入下一词；硬件返回键：学习页 → 首页（保留未完成分组）、弹窗 → 关闭、首页 → 退出应用；`location.reload()` 后 `localStorage` 进度保留且「继续上次学习」；真实触摸上传弹窗可拉起系统文件选择器（ChooserActivity），取消后正常回到应用；
- 调试包不用于分发：正式包不含 `application-debuggable`。

**注意事项**

- 语音：依赖设备自带的英文 TTS 引擎（多数手机已内置）。ATD 模拟器镜像没有 TTS 引擎，实测了「引擎不可用 → 立即回调跳过朗读 → 自动进入下一词」的兜底；有英文语音包的真机上会正常朗读单词与例句（未在真机实测音频输出）；
- 数据：进度、账号、自定义词库仍在 WebView 私有目录的 `localStorage` 中，卸载应用或清除应用数据会丢失，不会与浏览器版/其他设备同步；
- 图标重做：`python3 android/tools/make-icons.py`（需 Pillow，会同时更新 `docs/screenshots/app-icon.png`）。

---

## 11. 已知限制

- **无服务端同步**：账号、进度、自定义词库都只存在当前浏览器的 `localStorage` 里；换设备、换浏览器、清除站点数据后不可恢复，也无法由服务器找回。
- **账号非真实鉴权**：密码哈希存于本地，仅用于防止误切换，不能防住能访问浏览器存储的人；请勿复用重要密码。
- **自定义词库有容量上限**：单库 2000 词、单账号 20 库、文件 3 MB；`localStorage` 写满时保存会失败并提示清理旧词库。
- **语音依赖浏览器**：`speechSynthesis` 的可用声音与质量因系统/浏览器而异；没有语音包时朗读会直接跳过，自动跳转仍正常。
- **无域名 / 无 HTTPS**：目前通过服务器 IP 以 HTTP 访问；若后续绑定域名，可在 `deploy/guess.conf` 增加 `server_name` 并同步更新 `.deploy-target`。
- **网页端无构建步骤**：网页仍是 5 个静态文件，改完按 8.1 自检并实际走一遍作答流程再部署；Android 端用 `./android/build-apk.sh` 重新打包（见第 10 节）。

---

*文档最后更新：2026-12-29（对应词库总量 6093 词，功能：多词库 / 五档熟练度 / 多账号 / 自定义词库 / 自动部署）。*
