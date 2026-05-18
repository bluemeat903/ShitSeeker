# ShitSeeker · 刷石机 💩

> **B 站 猎奇 / 抽象 / 烂梗 视频自动扫描器**
> 评论区语义分析 · DeepSeek 判定 · BFS/DFS 推荐爬取 · 命中关系图谱

一个本地 Web 工具，从你给的种子关键词出发，沿 B 站推荐图广度/深度爬取视频，
对每个视频抓评论区做语义分析，让 DeepSeek 判断它是不是『**猎奇 / 抽象 / 烂梗**』，
命中的视频在主舞台以可视化树/图/网展示，鼠标一过即看详情。

```
🌱 关键词种子  ─┬─→ 🔍 B 站搜索  ─→ 📥 BFS/DFS 推荐爬取
                │                          │
                │                          ↓
                │                  💬 评论区抓取 (LIKE + TIME 两轴)
                │                          │
                │                          ↓
                │              📊 @朋友活性 + 触发词 + 热评统计
                │                          │
                │                          ↓
                │                  🧠 DeepSeek 语义判定
                │                          │
                │                ┌─────────┴─────────┐
                │                ↓                   ↓
                │           ✅ 命中                ❌ 不命中
                │                │                   │
                │       ⚖ @救活复议? ←─ @ 比例高 ──┘
                │       ✗ @否决!    ←─ @ 比例低 ─── ↓
                │                                 ✗ 真不命中
                ↓
        🌌 命中图谱主舞台 (卡片节点 + 父子边 + hover + 点击浮窗)
```

---

## ✨ 功能

### 判定引擎
- **评论区语义分析**（而非 B 站官方 AI 总结）
  - 按 `LIKE` 抓 20 条热评 → 喂 DeepSeek 做主判定
  - 按 `TIME` 抓 25 条最新 → 提取「@ 朋友活性」信号
- **三类识别**：猎奇 / 抽象 / 烂梗，各自独立的触发词典 + AI 软判
- **@ 朋友活性双向硬门槛**
  - 比例 ≥ 30% → 让 DS **二次判断**（区分真猎奇 vs 游戏攻略召集 / 粉丝打卡 / 信息分享）
  - 比例 < 5% + 样本充足 → 强行否决 DS 通过（群众不愿分享 ≈ 不是真稀有）
- **@ 名单智能过滤**：识图 bot / AI 助手 / 弹幕姬 / 被反复 @ 的名人都不算「朋友」
- **AND/OR 关键词组合**：AND 模式 DS 必须同时认定所有标签才命中

### 爬取策略
- 多种子并发搜索，每词翻 N 页去重
- 命中即深挖（DFS 把推荐插队首）
- 持久化 `state.json` 跨次扫描去重已访问 bvid
- 串行评论拉取 + jitter sleep 缓解风控
- 排序选项：综合 / 播放 / 最新 / 弹幕 / 评论 / 收藏

### B 站 412 风控绕过
- 自动拦截 412 响应 → 解 SHA256 算力 puzzle → 注入新 `X-BILI-SEC-TOKEN` → 重试原请求
- Monkey-patch `bilibili-api-python` 的 `Api._request`，对调用方完全透明
- PoW 求解 ~2.3 M h/s，500 万步上限最坏 ~2.2s（CPython 单线程，`asyncio.to_thread` 不阻塞）
- 并发锁防止多协程重复求解
- 连续 5 次绕过失败自动停扫，避免轰炸

### 主舞台 UI
- **§01 / §02 折叠侧栏**：关键词 + 刷石参数（360px ↔ 42px 可折叠）
- **§03 日志右下角弹出抽屉**：未读 badge / error 自动弹 / 可拖拽 resize
- **§04 命中档案 = 主舞台**：树/图/网结构
  - 关键词 → 命中卡（封面 + 标题 + 评级戳 + 分数）
  - 父子贝塞尔曲线边，按 tag 着色
  - hover 看 tooltip（理由 + 信号 chips + 热评预览 + 最新 @ 示例）
  - 点击弹出**可拖拽悬浮详情面板**（最小化到 dock / 多窗叠加 / z-index 管理）

### 视觉设计
中国亚文化档案库 / 鬼畜调查档案 风格：
- 字体：ZCOOL QingKe HuangYou + 马善政手写 + Bebas Neue + JetBrains Mono
- 配色：墨黑 + 洋红 `#ff2e93` + 酸橙 `#d3ff3a` + 血橙 `#ff5e2c` + 青 `#2ee5ff`
- CRT 扫描线 + SVG 噪点 + 全屏 `屎` 字水印 + 跑马灯黑话条
- 命中节点橡皮戳 + 旋转角度按 tag 区分 + drop-shadow 辉光

---

## 🚀 快速开始

```bash
# 1. 装依赖
pip install -r requirements.txt

# 2. 复制配置模板
cp config.example.json config.json

# 3. 启动
python app.py
# → 浏览器打开 http://localhost:8765
```

第一次运行先去 **配 · CONFIG** 标签填：

| 字段 | 怎么拿 |
|---|---|
| B 站 SESSDATA / bili_jct / buvid3 / DedeUserID | 登录 bilibili.com → F12 → Application → Cookies |
| DeepSeek API Key | https://platform.deepseek.com → API Keys |
| 好友 @ 名单 | JSON 数组 `[{"name": "张三", "uid": 12345}, ...]`，命中后给你拼好评论文案 |

填完保存，回到 **扫 · SCAN** 标签：
1. 输入种子关键词（或点 `+ 猎奇 / + 抽象 / + 烂梗 / + 全套` 预设）
2. 调刷石参数（视频上限、最大深度、每视频推荐数等）
3. 点 **▶ 执行**
4. 看主舞台树形图实时生长，hover 看细节，点击弹浮窗

---

## ⚙️ 配置项详解

```jsonc
{
  "bilibili": { "SESSDATA": "", "bili_jct": "", "buvid3": "", "DedeUserID": "" },
  "deepseek": {
    "api_key": "",
    "base_url": "https://api.deepseek.com/v1",
    "model": "deepseek-chat"
  },
  "friends": [
    { "name": "好友1", "uid": 0 }
  ],
  "judge_prompt": "...完整 prompt 见 config.example.json...",
  "min_score_threshold": 7,        // DS 判定分数阈值，越高越严（建议 7-8）
  "at_rescue_min_count": 5,        // @救活：最少 @ 评论数
  "at_rescue_min_ratio": 0.30,     // @救活：最低 @ 比例 (uniq/n_latest)
  "at_veto_max_ratio":   0.05,     // @否决：最高 @ 比例
  "at_veto_min_sample":  10        // @否决：最少 latest 样本（避免新视频误杀）
}
```

⚠️ `config.json` 和 `state.json` 已在 `.gitignore` 里，**不要手动提交**。

---

## 🔬 几个值得说道的设计

### 1. 为什么用评论而不是视频内容？
B 站官方 AI 总结对短视频常常返空 / 不准 / 偏正面化，而**评论区是最直接的群众反应**：

- 猎奇视频下方常见：「太猎奇了 / 我吐了 / 活久见 / 童年阴影」+ 大量 `@朋友`
- 抽象视频下方常见：「典 / 急 / 麻 / 绷 / 笑死 / 草」
- 烂梗视频下方梗词扎堆：「栓Q / 退退退 / 破防 / 绝绝子」

热评（LIKE 排序）反映**典型口碑**，最新（TIME 排序）反映**当下活性**。两轴分开抓。

### 2. @ 朋友活性 = 强信号
> 正常教程 / 科普 / Vlog 评论区**几乎不会有人 @ 朋友**。

`at_ratio = 含 @ 的评论 / 最新评论总数` 是单一最强信号。但纯硬规则会误收游戏攻略召集（「@xxx 这个 BOSS 你打过没」），所以：

- **救活**：DS 判否但 `at_ratio ≥ 30%` → 让 DS **二次判定** (`Judge.reconsider`)
  - 二次 prompt 专门分辨：(A) 真猎奇 vs (B) 游戏召集 / (C) 粉丝打卡 / (D) 信息分享
- **否决**：DS 判过但 `at_ratio < 5%` + 样本充足 → 强行毙掉

### 3. @ 名单过滤
- 静态黑名单：识图 bot / 字幕侠 / 弹幕姬 / B 站官方 / 哔哩哔哩 / 小爱同学 ...
- 模糊正则：`助手$` / `bot$` / `^AI[识搜辨译]` / `官方` / `客服` ...
- 启发式：同一 `@xxx` 在最新评论里出现 ≥3 次 → 视作 UP / 名人 / 被 cue 的角色

### 4. B 站 412 风控自动绕过
B 站对疑似爬虫的请求返回 HTTP 412 + Set-Cookie 一个 JWT-like 的 `X-BILI-SEC-TOKEN`。
**这不是传统验证码，而是一个 SHA256 算力 puzzle**：

```
1. Set-Cookie: X-BILI-SEC-TOKEN=<header>.<base64(payload)>.<sig>
2. payload = {"q": "<prefix>", "r": "<sha256_hex>"}
3. 找 i 使 sha256(q + str(i)).hexdigest() == r （i 上限 ~5M）
4. POST security.bilibili.com/th/captcha/cc/check  {token, result: i}
5. 拿响应的 message 作新 X-BILI-SEC-TOKEN cookie
6. 重放原请求 ✓
```

实现：[`bili412.py`](./bili412.py) monkey-patch `bilibili-api-python` 的 `Api._request`：
- `_process_response` 拦截存 response（默认会被丢弃）
- `_request` 捕获 `NetworkException(412)` → 抽 Set-Cookie → 解 puzzle → POST 校验 → 注入 cookie → 重试一次
- `_prepare_request` 给后续每次请求自动注入 `EXTRA_COOKIES`

> ⚠️ 校验端点 URL / payload schema 来自[公开逆向文章](https://zone.ci/secarticles/wx/489980.html)的推断，B 站可能随时调整。

### 5. 命中图谱 = 主舞台
不再是「日志列表 + 卡片列表」的传统布局。命中档案本身就是树/网/图：
- 关键词作为根（左侧文本标签）
- 每个命中是一张卡（封面 + 标题 + tag 戳 + 分数）
- 父子之间贝塞尔曲线连边，按子节点 tag 着色
- 同一节点多个父 → 多条入边（网状）
- 滚动时容器自适应扩展，节点 `findFreeY` 优先放父附近

---

## 🎨 UI 布局

```
┌─ MASTHEAD: 💩 SHITSEEKER · 刷·石·机 ───────── [扫 §01] [配 §02] ─┐
├─ marquee: 猎奇 ▲ 抽象 ▲ 烂梗 ▲ giao ▲ 老八 ▲ 原批 ▲ ... ──────┤
│ ┌────────────┬───────────────────────────────────────────────┐ │
│ │ SIDEBAR    │ HUD: 已处理 · 队列 · 神集 · 上限              │ │
│ │ ⫷ 可折叠   │                                                │ │
│ │            │ ╔════════════════════════════════════════════╗ │ │
│ │ §01 要看   │ ║  这集神了         DOSSIER · TREE / NET    ║ │ │
│ │   什么石   │ ╠════════════════════════════════════════════╣ │ │
│ │ [关键词]   │ ║                                            ║ │ │
│ │ [预设]     │ ║   猎奇 ┐                                   ║ │ │
│ │            │ ║        ├→ [视频卡][视频卡]                 ║ │ │
│ │ §02 刷石   │ ║        │           └→ [视频卡]             ║ │ │
│ │   参数     │ ║   抽象 ┘                                   ║ │ │
│ │ [模式/排序]│ ║                                            ║ │ │
│ │ [9 个数字框│ ║         主舞台树/图/网                     ║ │ │
│ │  滑块 等]  │ ║                                            ║ │ │
│ │            │ ╚════════════════════════════════════════════╝ │ │
│ │ [▶ 执行]   │  legend · meta                                  │ │
│ │ [中止 清空 │                                ┌──────────────┐│ │
│ │  历史清零] │                                │ 📜 §03 LOG(N)││ │
│ └────────────┴────────────────────────────────┴──────────────┘ │
└─────────────────────────────────────────────────────────────────┘

(点 §03 弹出日志抽屉，点命中卡弹出可拖拽悬浮详情面板)
```

---

## 📦 技术栈

| 层 | 技术 |
|---|---|
| 后端 | FastAPI + uvicorn + sse-starlette |
| B 站 API | bilibili-api-python (`search`, `video`, `comment`) |
| 判定引擎 | openai SDK + DeepSeek |
| 前端 | 原生 HTML / CSS / SVG / JS（**零依赖**） |
| 字体 | ZCOOL QingKe HuangYou / Ma Shan Zheng / Noto Serif SC / Bebas Neue / JetBrains Mono |
| 反风控 | 自实现 SHA256 PoW + monkey-patch (`bili412.py`) |

---

## 📁 文件结构

```
.
├── app.py                  # FastAPI 后端 + 扫描调度
├── bili412.py              # B 站 412 风控绕过补丁
├── index.html              # 单页前端（HTML + CSS 全部内联）
├── static/app.js           # 前端逻辑（图谱渲染 / 浮窗 / 日志 / 配置）
├── config.example.json     # 配置模板（含完整 prompt）
├── config.json             # 你的本地配置（gitignored）
├── state.json              # 已访问 bvid 持久化（gitignored）
├── requirements.txt
├── start.bat               # Windows 一键启动
└── README.md
```

---

## ⚠️ 免责声明

- 本工具仅用于**个人娱乐**和**评论分析研究**目的
- 不自动发送任何评论，所有 @ 朋友评论都由你**手动复制粘贴**发送
- B 站 412 绕过为本地访问体验改善，请勿用于大规模爬取或商业用途
- 请合理设置爬取间隔，尊重 B 站服务器
- 你的 B 站 Cookie 与 DeepSeek Key 仅保存在本地 `config.json`，**不要上传 git**
- 如需撤回授权：B 站「安全中心 → 设备管理」踢掉登录、DeepSeek 控制台撤销 API Key

---

<sub>v4 · 评论分析判定 + 412 绕过 + @救活 DS 复议 + 命中图谱主舞台</sub>
