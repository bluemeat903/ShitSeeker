<div align="center">

# 💩 ShitSeeker · 刷石机

### 拾石 · 验屎 · 入史

[![version](https://img.shields.io/badge/version-v3.3-ff2e93?style=flat-square)](.)
[![python](https://img.shields.io/badge/python-3.11+-3776AB?style=flat-square&logo=python&logoColor=white)](.)
[![fastapi](https://img.shields.io/badge/FastAPI-0.110+-009688?style=flat-square&logo=fastapi&logoColor=white)](.)
[![deepseek](https://img.shields.io/badge/DeepSeek-验屎师-4D6BFE?style=flat-square)](.)

**B站屎海 / 猎奇 抽象 烂梗 / 自动拾石 · DS 验屎 · 沿屎脉续刨**

</div>

---

## 这玩意儿是什么

一个跑在本地的 Web 工具，干一件事：**从 B 站屎海里把猎奇/抽象/烂梗的真神屎给你刨出来**。

- 你给几个**屎脉关键词**（"猎奇"、"老八秘制小汉堡"、"giao"…）
- 它沿 B 站推荐图 BFS/DFS 一路刨
- 每刨到一坨视频，**不看视频本身，看评论区**：
  - 高赞围观说啥（典型口碑）
  - 最新围观谁在 @ 朋友（活性 / 召集率）
- 喂给 **DeepSeek 验屎师**做语义判定
- 通过的进**屎金石谱**（树/网图）
- 鼠标一悬就能验石，点击进**浮窗把玩**，里面直接嵌 B 站播放器
- 看完一坨可以**一键沿屎脉连刷**，或者**直接出货**（发 @ 朋友的评论）
- 历史全部入**屎史树**，永久存档，可右键续拾

```
🌱 屎脉关键词 ─→ 🔍 B 站搜索 ─→ 📥 BFS/DFS 沿屎脉刨
                                       │
                                       ↓
                              💬 评论区双轴抓 (LIKE + TIME)
                                       │
                                       ↓
                          📊 @召集率 + 触发词 + 高赞围观统计
                                       │
                                       ↓
                              🧪 DeepSeek 验屎师鉴定
                                       │
                          ┌────────────┼────────────┐
                          ↓            ↓            ↓
                       ✅ 真屎       ⚖ 二验         ❌ 假屎
                                    (高@→ DS 复议)
                                       │
                                       ↓
                          🪨 这石神了 · 屎金石谱
                              (树/网 · 拖动平移 · hover 验石 · 点击把玩)
                                       │
                                       ↓
                          ▶ 沿屎脉连刷 + 🚀 直接出货
                                       │
                                       ↓
                              🪨 屎史树（永久家底）
```

---

## ✨ 功能一览

### 🧪 验屎引擎
| 信号 | 说明 |
|---|---|
| 🔥 **高赞围观** (LIKE 排序前 20) | 典型口碑——『太猎奇了 / 我吐了 / 笑死 / 典中典』 |
| ⏱ **新晋围观** (TIME 排序前 25) | 当下活性——谁在 @ 谁来看 |
| 📣 **@ 召集率** | `含@的评论数 / 最新评论数`，最强单一信号 |
| 🚫 **@ 黑名单过滤** | 识屎 bot / 弹幕姬 / 字幕侠 / 被反复 @ 的名人 不算屎友 |
| 🎯 **触发词命中** | 三类（猎奇 / 抽象 / 烂梗）独立词典，纯统计 |

### ⚖ 双向硬门槛
- **救屎复议**：DS 验不过 + `@召集率 ≥ 30%` → 把信号回喂 DS 让其二次鉴定（区分真神屎 vs 游戏攻略召集）
- **毙屎否决**：DS 即便发了证 + `@召集率 < 5%` 且围观样本够 → 强行打回（没人愿叫屎友 ≈ 不是真稀奇）

### 🪙 B 站 412 风控自动绕过
B 站对疑似爬虫返回 HTTP 412 + Set-Cookie 一个 JWT-like 的 `X-BILI-SEC-TOKEN`。**不是图形验证码，是 SHA256 算力 puzzle**：

```
1. Set-Cookie: X-BILI-SEC-TOKEN=<header>.<base64(payload)>.<sig>
2. payload = { q: "<prefix>", r: "<sha256_hex_target>" }
3. 找 i 使 sha256(q + str(i)).hexdigest() == r  (上限 ~5M)
4. POST security.bilibili.com/th/captcha/cc/check  {token, result: i}
5. 拿响应 message 作新 X-BILI-SEC-TOKEN 注入 cookie 重放
```

实现：[`bili412.py`](./bili412.py) monkey-patch `bilibili-api-python` 的 `Api._request`，对调用方透明。Python 单线程 ~2.3M h/s，最坏 ~2.2s 解出，`asyncio.to_thread` 不阻塞。

### 🪨 主舞台 · 屎金石谱
- 树/网结构：屎脉 → 真屎 → 沿屎脉子节点
- 每个节点 = 一张卡（封面 + 标题 + tag 戳 + 分数）
- 父子贝塞尔曲线边，按 tag 着色（猎奇橙 / 抽象绿 / 烂梗洋红）
- **拖动平移**（背景空白处按住拖）
- **高度可拉**（右下角抓手柄上下拖）
- **悬停验石**（弹出 fixed tooltip：判定理由 + 围观信号 chips + 召屎现场 + 高赞围观预览 + 简介）
- **点击上手把玩**（弹出浮动详情面板）
- **右键续拾**（沿这坨屎继续刨 / 把玩 / 去 B 站 / 抄 BV）

### 🪨 浮动详情面板（可拖拽 · 可叠加 · 可最小化）
- 顶部 **B 站 iframe 播放器**（点封面才加载，省资源）
- 紧贴 **🚀 直接出货框**：@ 朋友评论可编辑、复制、一键发到 B 站
- 标签戳 + 户口本 + 验屎报告 + 围观信号 chips
- 召屎现场（已剔 bot/名人）
- 黑名单 @ 列表
- **现场围观 LIVE**：拉实时评论（🔥 高赞 / ⏱ 新晋 切 tab，含 @ 的酸橙绿高亮）
- 拾屎当时的围观快照
- 拖标题栏移动 · 最小化到右下角 dock · 关闭

### 🪨 屎史树（永久家底）
- 每次拾完自动追加到 `history.json`
- 独立 tab，独立图谱实例
- 父子关系**跨次扫描重建**（依 discovered_at 排序回放）
- 右键任意节点 → **沿这坨屎续拾**：跳过搜索阶段、直接以该 BV 为种子继续往下挖
- ▶ 通屎连刷：把整棵屎史树按 DFS 顺序灌进播放器

### 🛠 UI
- 左侧 **可折叠侧栏** (§01 屎脉 + §02 装备 + 执行/上岸/倒筐/抹拾迹)
- 右下角 **📜 拾屎流水账抽屉**（未读 badge / error 自动弹）
- **大屏播放器面板**（独立窗口，可拖拽，可 resize，‹ › 切坨）
- 全屏背景：CRT 扫描线 + SVG 噪点 + 巨型 `屎` 字水印 + 跑马灯黑话
- 字体：ZCOOL QingKe HuangYou + 马善政手写 + Noto Serif SC + Bebas Neue + JetBrains Mono
- 配色：墨黑 + 洋红 `#ff2e93` + 酸橙 `#d3ff3a` + 血橙 `#ff5e2c` + 青 `#2ee5ff`

---

## 🚀 快速开始

```bash
# 装备入库
pip install -r requirements.txt

# 装备配置模板
cp config.example.json config.json

# 下海拾屎
python app.py
# → 浏览器开 http://localhost:8765
```

进 **🛠 拾石装备** tab 填：

| 字段 | 怎么拿 |
|---|---|
| 🪪 B 站拾屎证 | 登录 bilibili.com → F12 → Application → Cookies |
| 🧪 验屎引擎 API Key | https://platform.deepseek.com → API Keys |
| 📣 召屎名册 | JSON `[{"name": "屎友1", "uid": 12345}, ...]` |

回 **⛏ 拾屎** tab：
1. 在 §01 输屎脉关键词（或点 `+猎奇 / +抽象 / +烂梗 / +全套` 预设）
2. 在 §02 调装备（最多拾几石、屎海深度等）
3. 点 **⛏ 下海拾屎**
4. 看 §04 屎金石谱实时生长，hover 验石，点击把玩

---

## ⚙️ 配置详解

```jsonc
{
  "bilibili": { "SESSDATA": "", "bili_jct": "", "buvid3": "", "DedeUserID": "" },
  "deepseek": {
    "api_key": "",
    "base_url": "https://api.deepseek.com/v1",
    "model": "deepseek-chat"
  },
  "friends": [
    { "name": "屎友1", "uid": 0 }
  ],
  "judge_prompt": "...完整 prompt 见 config.example.json...",
  "min_score_threshold": 7,        // DS 收屎阈值（0-10，越高越挑）
  "at_rescue_min_count": 5,        // @救屎：最少召集条数
  "at_rescue_min_ratio": 0.30,     // @救屎：最低召集率（uniq/n_latest）
  "at_veto_max_ratio":   0.05,     // @毙屎：最高召集率
  "at_veto_min_sample":  10        // @毙屎：最少围观样本（避免新视频误杀）
}
```

⚠️ `config.json` / `state.json` / `history.json` 已在 `.gitignore`，**不要提交**。

---

## 🔬 设计速读

### 1. 为啥不用 B 站 AI 总结？
官方 AI 总结对短视频常常返空 / 不准 / 偏正面化。评论区才是**最直接的群众屎评**。我们抓两轴：

- 🔥 **热评 (LIKE)** → 典型口碑 → 喂 DS 判断"这玩意儿是不是真屎"
- ⏱ **最新 (TIME)** → 现在还有没有人在 @ 朋友"快来看这屎" → 活性信号

### 2. 为啥 @ 召集率是金标准？
> 正常教程 / 科普 / Vlog 评论区**几乎没人 @ 朋友**。
> 真神屎下方一定有人 @ 屎友——"@xxx 你给我看看这是什么鬼"。

但纯硬规则会误收游戏攻略召集（"@xxx 这个 BOSS 你打过没"），所以：

- **救屎复议**（高@且 DS 判否）→ 调 `Judge.reconsider`，专门分辨：
  - (A) 真猎奇/抽象/烂梗 ← 收
  - (B) 游戏攻略召集 / (C) 粉丝打卡 / (D) 信息分享 ← 不收
- **毙屎否决**（低@且 DS 判过）→ 强行打回

### 3. @ 名单怎么过滤掉 bot 和名人？
- 静态黑名单：识图 bot / 字幕侠 / 弹幕姬 / B 站官方 / 哔哩哔哩 / 小爱同学 ...
- 模糊正则：`助手$` / `bot$` / `^AI[识搜辨译]` / `官方` / `客服` ...
- 启发式：**同一 `@xxx` 在最新评论里出现 ≥3 次** → 视作 UP / 名人 / 被 cue 的角色

### 4. 主舞台为啥要做成树/网？
- 看清"这坨真屎是从哪条屎脉刨出来的"
- 看清"这坨屎拉出了多少屎子屎孙"
- 右键续拾 → 沿这坨的相关视频继续挖一层

### 5. 历史为啥还要独立一棵屎史树？
- `state.json` 只记"已访问"用于去重
- `history.json` 记**完整命中信息** + 父系 + 时序
- 屎史树跨次扫描重建，能看到"这条屎脉去年挖到过这坨"
- 右键续拾历史节点 → 不用重输关键词，直接从该 BV 接着刨

---

## 🎨 布局速览

```
┌─ 💩 SHITSEEKER · 刷·石·机 ────────────── [拾屎] [屎史] [装备] ──┐
├─ 跑马灯：拾屎 ⛏ 验石 ▲ 入史 ▲ 屎海无垠 ▲ 沿屎脉刨 ⛏ ───────────┤
│ ┌──────────┬──────────────────────────────────────────────┐ │
│ │ SIDEBAR  │  HUD: 已嗅 · 待嗅 · 真屎 ★ · 屎额            │ │
│ │ ⫷ 折叠   │                                              │ │
│ │          │  ╔══════════════════════════════════════════╗ │ │
│ │ §01 屎脉 │  ║ 🪨 这石神了 · 屎金石谱  STONE MAP        ║ │ │
│ │ [关键词] │  ╠══════════════════════════════════════════╣ │ │
│ │          │  ║                                          ║ │ │
│ │ §02 装备 │  ║   猎奇 ┐                                 ║ │ │
│ │ [9 个框] │  ║        ├→[石卡][石卡]                    ║ │ │
│ │          │  ║        │     └→[石卡]                    ║ │ │
│ │ ⛏ 下海   │  ║   抽象 ┘                                 ║ │ │
│ │ ▶ 连刷   │  ║                                          ║ │ │
│ │ ■ 上岸   │  ║         (拖动平移 · 高度可拖)            ║ │ │
│ │ 倒屎筐   │  ╚══════════════════════════════════════════╝ │ │
│ │ ⌫ 抹拾迹 │  legend                          ┌──────────┐│ │
│ └──────────┴──────────────────────────────────┤📜 流水账 ││ │
│                                                └──────────┘│ │
└─────────────────────────────────────────────────────────────┘

(右键石卡 → 沿屎脉续拾 / 点击 → 浮窗内嵌 B 站播放器 + 🚀 直接出货)
```

---

## 📦 技术栈

| 层 | 技术 |
|---|---|
| 后端 | FastAPI + uvicorn |
| B 站 | bilibili-api-python (`search` / `video` / `comment`) |
| 验屎师 | OpenAI SDK + DeepSeek |
| 前端 | 原生 HTML / CSS / SVG / JS（**零构建工具**） |
| 字体 | Google Fonts (ZCOOL / 马善政 / Noto Serif SC / Bebas Neue / JetBrains Mono) |
| 反风控 | 自实现 SHA256 PoW + monkey-patch (`bili412.py`) |

---

## 📁 文件结构

```
.
├── app.py                  # FastAPI 后端 + 拾屎调度 + 验屎逻辑
├── bili412.py              # B 站 412 风控绕过补丁
├── index.html              # 单页前端（HTML + CSS 全部内联）
├── static/app.js           # 前端逻辑（图谱 / 浮窗 / 播放器 / 抽屉 / 历史）
├── config.example.json     # 配置模板（含完整 prompt）
├── config.json             # 你的本地配置（gitignored）
├── state.json              # 已访问 bvid 持久化（gitignored）
├── history.json            # 屎史家底（gitignored）
├── requirements.txt
├── start.bat               # Windows 启动脚本
└── README.md
```

---

## 🌐 API 速查

| Method | 路径 | 用途 |
|---|---|---|
| `GET`  | `/`                              | 单页 UI |
| `GET`  | `/api/config`                    | 返回脱敏配置 |
| `POST` | `/api/config`                    | 更新配置 |
| `POST` | `/api/scan`                      | 启动拾屎任务（`keywords` 或 `seed_bvids`） |
| `GET`  | `/api/scan/{id}?since=N`         | 轮询任务事件 |
| `POST` | `/api/scan/{id}/cancel`          | 上岸 |
| `POST` | `/api/state/reset`               | 抹拾迹（清空已访问 bvid） |
| `GET`  | `/api/history`                   | 拉屎史家底 |
| `POST` | `/api/history/clear`             | 砸屎家底 |
| `GET`  | `/api/comments?bvid=...`         | 实时拉这坨的围观（hot + latest） |
| `POST` | `/api/comment/send` `{bvid,text}`| 🚀 直接出货（发评论） |

---

## ⚠️ 免责声明

- 本工具仅供**个人娱乐**和**评论分析研究**
- 评论默认手动发；浮窗内的 `🚀 直接出货` 有二次 confirm
- B 站 412 绕过仅为改善本地访问体验，**勿大规模爬取或商用**
- 合理设置间隔，尊重 B 站服务器
- 你的 B 站 Cookie 与 DeepSeek Key 仅本地落盘，**别提交 git**
- 撤回授权：B 站「安全中心 → 设备管理」踢登录、DeepSeek 控制台撤销 Key

---

<div align="center">

<sub>v3.3 · 拾石 · 验屎 · 入史 · 沿屎脉一刨到底</sub>

</div>
