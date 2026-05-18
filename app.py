"""bilibili-hauler 网页版

本地启动: python app.py  → 浏览器打开 http://localhost:8765

功能：
- 配置面板：B站 cookie / DeepSeek key / 好友 @ 名单
- 扫描面板：种子关键词 → BFS 爬推荐图 → AI 总结 → DeepSeek 判定
- 命中视频在表格里列出（含 B站 URL + 建议复制的 @ 评论文案）
- 不自动发评论，命中视频你点链接手动评论
"""

from __future__ import annotations

import asyncio
import json
import logging
import random
import re
import time
import uuid
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Any, AsyncGenerator

from fastapi import FastAPI, HTTPException, Request
from fastapi.responses import HTMLResponse, JSONResponse, Response
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel
from sse_starlette.sse import EventSourceResponse
from starlette.middleware.base import BaseHTTPMiddleware

try:
    from bilibili_api import Credential, comment as bili_comment, search, video
    from bilibili_api.comment import CommentResourceType, OrderType
    from bilibili_api.search import OrderVideo, SearchObjectType
except ImportError:
    raise SystemExit("缺少依赖: pip install bilibili-api-python")

try:
    from openai import AsyncOpenAI
except ImportError:
    raise SystemExit("缺少依赖: pip install openai")

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s", datefmt="%H:%M:%S")

# 安装 B 站 412 风控绕过补丁（SHA256 算力 puzzle）
import bili412
bili412.install()


CONFIG_PATH = Path("config.json")
STATE_PATH = Path("state.json")
HISTORY_PATH = Path("history.json")
INDEX_HTML = Path(__file__).parent / "index.html"
HISTORY_CAP = 2000


def load_history() -> list[dict]:
    if not HISTORY_PATH.exists():
        return []
    try:
        with HISTORY_PATH.open(encoding="utf-8") as f:
            return list(json.load(f).get("hits", []))
    except Exception:
        return []


def append_history(new_hits: list[dict]) -> None:
    """追加命中到历史；同 bvid 去重保留最新；尾部封顶 HISTORY_CAP。"""
    if not new_hits:
        return
    cur = load_history()
    seen_new = {h["bvid"] for h in new_hits}
    cur = [h for h in cur if h.get("bvid") not in seen_new]
    cur.extend(new_hits)
    if len(cur) > HISTORY_CAP:
        cur = cur[-HISTORY_CAP:]
    with HISTORY_PATH.open("w", encoding="utf-8") as f:
        json.dump({"hits": cur}, f, ensure_ascii=False, indent=2)


def load_visited() -> set[str]:
    if not STATE_PATH.exists():
        return set()
    try:
        with STATE_PATH.open(encoding="utf-8") as f:
            return set(json.load(f).get("visited", []))
    except Exception:
        return set()


def save_visited(visited: set[str]) -> None:
    with STATE_PATH.open("w", encoding="utf-8") as f:
        json.dump({"visited": sorted(visited)}, f, ensure_ascii=False, indent=2)

# ---------- 配置 ----------

def load_config() -> dict:
    if not CONFIG_PATH.exists():
        return {}
    with CONFIG_PATH.open(encoding="utf-8") as f:
        return json.load(f)


def save_config(cfg: dict) -> None:
    with CONFIG_PATH.open("w", encoding="utf-8") as f:
        json.dump(cfg, f, ensure_ascii=False, indent=2)


def sanitize_config(cfg: dict) -> dict:
    """返回给前端的脱敏版，不暴露 cookie/key 的真实值，只显示长度。"""
    out = json.loads(json.dumps(cfg))
    bb = out.get("bilibili", {})
    for k in ("SESSDATA", "bili_jct", "buvid3"):
        if v := bb.get(k):
            bb[k] = f"***（已配置，长度 {len(v)}）"
    ds = out.get("deepseek", {})
    if v := ds.get("api_key"):
        ds["api_key"] = f"***（已配置，长度 {len(v)}）"
    return out


# ---------- B站 + DeepSeek ----------

def make_credential(cfg: dict) -> Credential:
    b = cfg["bilibili"]
    return Credential(
        sessdata=b["SESSDATA"],
        bili_jct=b["bili_jct"],
        buvid3=b["buvid3"],
        dedeuserid=b["DedeUserID"],
    )


def strip_em(s: str) -> str:
    return re.sub(r"<[^>]+>", "", s or "")


_ORDER_MAP = {
    "totalrank": OrderVideo.TOTALRANK, "click": OrderVideo.CLICK,
    "pubdate": OrderVideo.PUBDATE, "dm": OrderVideo.DM,
    "stow": OrderVideo.STOW, "scores": OrderVideo.SCORES,
}


async def search_seed(keyword: str, page_size: int, page: int = 1, order: str = "totalrank") -> list[dict]:
    """搜索关键词单页。"""
    try:
        kwargs: dict = dict(
            keyword=keyword,
            search_type=SearchObjectType.VIDEO,
            page_size=page_size,
            page=page,
        )
        if order in _ORDER_MAP:
            kwargs["order_type"] = _ORDER_MAP[order]
        res = await search.search_by_type(**kwargs)
    except Exception as e:
        logging.warning(f"搜索 '{keyword}' page={page} 失败: {e}")
        return []
    items = []
    for r in (res.get("result") or [])[:page_size]:
        bvid = r.get("bvid")
        if not bvid:
            continue
        items.append({
            "bvid": bvid,
            "title": strip_em(r.get("title", "")),
            "author": r.get("author", ""),
            "desc": r.get("description", ""),
        })
    return items


async def search_seed_paged(keyword: str, page_size: int, pages: int, order: str) -> list[dict]:
    """多页合并，按 bvid 去重。"""
    all_items: list[dict] = []
    seen: set[str] = set()
    for p in range(1, pages + 1):
        batch = await search_seed(keyword, page_size, page=p, order=order)
        for it in batch:
            if it["bvid"] not in seen:
                seen.add(it["bvid"])
                all_items.append(it)
        if len(batch) < page_size:
            break
        await asyncio.sleep(0.3)
    return all_items


async def get_related(bvid: str, limit: int) -> list[dict]:
    v = video.Video(bvid=bvid)
    try:
        related = await v.get_related()
    except Exception as e:
        logging.warning(f"取 {bvid} 推荐失败: {e}")
        return []
    items = []
    for r in (related or [])[:limit]:
        items.append({
            "bvid": r.get("bvid"),
            "title": r.get("title", ""),
            "author": (r.get("owner") or {}).get("name", ""),
            "desc": r.get("desc", ""),
        })
    return items


TRIGGER_WORDS = {
    "猎奇": [
        "猎奇", "重口", "下饭", "什么鬼", "什么玩意", "好恶心", "辣眼", "辣眼睛",
        "活久见", "怪谈", "瓦特", "我吐了", "瘆人", "细思极恐", "渗人", "晚上不敢睡",
        "睡前不能看", "童年阴影", "童年噩梦",
    ],
    "抽象": [
        "抽象", "鬼畜", "原批", "典", "急了", "麻了", "绷不住", "孝子", "玩抽象",
        "giao", "奥利给", "电棍", "笑死", "笑不活", "笑麻", "笑拥", "草（", "草(",
        "典中典", "典孝急麻绷",
    ],
    "烂梗": [
        "栓Q", "退退退", "yyds", "绝绝子", "破防", "尊嘟假嘟", "芭比Q", "芭比q",
        "背景太假", "我真的会谢", "那咋了", "纯纯", "炒鸡", "芜湖", "起飞", "孩子们",
        "宝宝们", "家人们", "u1s1",
    ],
}

_AT_RE = re.compile(r"@([^\s@\n\r,，。！!？?:：、\(（\)）\[\]【】]+)")

# 明显是 bot / AI 助手 / 官方账号 — 直接拉黑
AT_BLOCKLIST_NAMES: set[str] = {
    "识图助手", "识图bot", "AI识图bot", "万能的AI识图bot", "万能识图bot",
    "识片助手", "视频识片助手", "AI识片bot", "AI视频小助手",
    "搜索一下bot", "搜索一下", "搜索助手",
    "字幕侠", "字幕熊", "字幕组",
    "B站小助手", "哔哩哔哩弹幕网", "哔哩哔哩", "bilibili",
    "小爱同学", "小冰", "度娘", "Siri",
    "弹幕姬", "BV号转换", "BV转换",
}
# 模糊命中：助手/bot/机器人/AI识*/B站官方 等后缀/前缀
AT_BLOCKLIST_RX = re.compile(
    r"(助手$|姬$|bot$|机器人$|^AI[识搜辨译]|^哔哩哔哩|^B站|官方|客服|小秘书)",
    re.IGNORECASE,
)


def _is_bot_name(name: str) -> bool:
    if name in AT_BLOCKLIST_NAMES:
        return True
    return bool(AT_BLOCKLIST_RX.search(name))


_EMPTY_SIGNALS = {
    "n_hot": 0, "n_latest": 0, "at_count": 0,
    "at_examples": [], "trigger_hits": {}, "trigger_examples": {},
    "top_comments": [],
}


async def _fetch_comments(aid: int, order, n: int, credential: Credential) -> tuple[list[dict], bool]:
    """返回 (评论列表, 是否被 412 风控)"""
    try:
        res = await bili_comment.get_comments(
            oid=int(aid),
            type_=CommentResourceType.VIDEO,
            page_index=1,
            order=order,
            credential=credential,
        )
    except Exception as e:
        msg = str(e)
        blocked = "412" in msg or "风控" in msg or "rejected" in msg.lower()
        logging.warning(
            f"取评论 aid={aid} order={order} 失败{'(412风控)' if blocked else ''}: {msg[:140]}"
        )
        return [], blocked
    out = []
    for r in ((res or {}).get("replies") or [])[:n]:
        m = ((r.get("content") or {}).get("message") or "").strip()
        if m:
            out.append({"text": m, "likes": int(r.get("like", 0) or 0)})
    return out, False


async def get_comment_signals(bvid: str, credential: Credential,
                              n_hot: int = 20, n_latest: int = 25) -> tuple[dict, dict]:
    """
    并发拉两批评论：
      - LIKE 排序 → 用于「内容信号」（典型口碑 / 触发词命中 / 喂给 DeepSeek）
      - TIME 排序 → 用于「@ 朋友活性」（最近还有没有人在 @ 朋友来看这玩意）
    """
    v = video.Video(bvid=bvid, credential=credential)
    try:
        info = await v.get_info()
    except Exception as e:
        logging.warning(f"取 {bvid} info 失败: {e}")
        return dict(_EMPTY_SIGNALS), {}

    aid = info.get("aid")
    if not aid:
        return dict(_EMPTY_SIGNALS), info

    # 串行拉取（不并发）以降低风控指纹；中间抖动 0.4-0.9s
    hot, blocked_hot = await _fetch_comments(aid, OrderType.LIKE, n_hot, credential)
    await asyncio.sleep(0.4 + random.random() * 0.5)
    latest, blocked_latest = await _fetch_comments(aid, OrderType.TIME, n_latest, credential)

    # @ 朋友：从最新评论里数
    # 先两遍：① 统计每个 @ 名字的出现次数 → 找出『被反复 @ 的（≈名人/UP/bot）』
    #        ② 再用过滤后的有效 @ 重新计数
    popular_threshold = 3  # 同名出现 ≥ N 次视作名人（与 cfg 解耦，作为函数默认）
    # 注：cfg 在调用方传入，这里默认 3；如需可改为参数。
    name_counts: dict[str, int] = {}
    for c in latest:
        for name in _AT_RE.findall(c["text"]):
            name_counts[name] = name_counts.get(name, 0) + 1

    blocked_bot = {n for n in name_counts if _is_bot_name(n)}
    blocked_popular = {n for n, k in name_counts.items()
                       if k >= popular_threshold and n not in blocked_bot}
    blocked_names = blocked_bot | blocked_popular

    # at_count       = 有效 @ 总数（已过滤 bot/名人）
    # at_uniq_count  = 含至少一个有效 @ 的评论条数
    at_count = 0
    at_uniq_count = 0
    at_examples: list[str] = []
    for c in latest:
        msg = c["text"]
        valid = [n for n in _AT_RE.findall(msg) if n not in blocked_names]
        if valid:
            at_count += len(valid)
            at_uniq_count += 1
            if len(at_examples) < 5:
                at_examples.append(msg[:100])

    # 触发词：从热评里数
    trigger_hits = {cat: 0 for cat in TRIGGER_WORDS}
    trigger_examples: dict[str, list[str]] = {cat: [] for cat in TRIGGER_WORDS}
    for c in hot:
        msg = c["text"]
        for cat, words in TRIGGER_WORDS.items():
            if any(w.lower() in msg.lower() for w in words):
                trigger_hits[cat] += 1
                if len(trigger_examples[cat]) < 2:
                    trigger_examples[cat].append(msg[:80])

    # 给前端展示被过滤掉的名字 (top 8 by count)
    filtered_list = sorted(
        ((n, name_counts[n], "bot" if n in blocked_bot else "名人")
         for n in blocked_names),
        key=lambda x: -x[1],
    )[:8]

    signals = {
        "n_hot": len(hot),
        "n_latest": len(latest),
        "at_count": at_count,
        "at_uniq_count": at_uniq_count,
        "at_ratio": (at_uniq_count / len(latest)) if latest else 0.0,
        "at_examples": at_examples,
        "at_blocked": [{"name": n, "count": k, "kind": kind}
                       for (n, k, kind) in filtered_list],
        "trigger_hits": trigger_hits,
        "trigger_examples": trigger_examples,
        "top_comments": [c["text"] for c in hot[:20]],
        "risk_blocked": bool(blocked_hot or blocked_latest),
    }
    return signals, info


def build_judge_text(title: str, author: str, desc: str, signals: dict) -> str:
    """把评论信号渲染成给 DeepSeek 的输入文本（两类来源分开标注）。"""
    lines = [f"标题: {title}", f"UP主: {author}"]
    if desc:
        lines.append(f"简介: {desc[:160]}")

    n_hot = signals.get("n_hot", 0)
    n_latest = signals.get("n_latest", 0)
    if n_hot == 0 and n_latest == 0:
        lines.append("评论区: 无可用样本（可能被关闭/隐藏，仅凭标题与简介判定）")
        return "\n".join(lines)

    th = signals.get("trigger_hits", {})
    at_count = signals.get("at_count", 0)
    at_uniq = signals.get("at_uniq_count", 0)
    at_ratio = signals.get("at_ratio", 0.0)

    blocked = signals.get("at_blocked", [])
    blocked_note = ""
    if blocked:
        sample = "、".join(f"{b['name']}×{b['count']}({b['kind']})" for b in blocked[:5])
        blocked_note = f"   （已过滤 bot/名人 {len(blocked)} 个: {sample}）"

    lines.extend([
        "",
        f"【按时间拉取的最新 {n_latest} 条评论 · 用于活性信号】",
        f"★ @ 朋友活性: {at_uniq}/{n_latest} 条评论含 @（比例 {at_ratio:.0%}），"
        f"有效 @ 次数 {at_count}",
        "   ↑ 注意：这里只数『真朋友 @』——已剔除 AI 助手/识图 bot/弹幕姬/被反复 @ 的名人。",
        blocked_note if blocked_note else None,
        "   这是非常强的双向信号：",
        "     · 比例 ≥ 30% → 几乎可以肯定是猎奇/抽象/烂梗，"
        "即便热评偏隐晦（『懂的都懂 / 草』）也应倾向 is_match=true",
        "     · 比例 < 5% 且样本充足 → 几乎可以肯定不是，"
        "哪怕标题有梗、热评有零星触发词也应 is_match=false（群众不愿分享 = 不是真的稀有）",
    ])
    lines = [l for l in lines if l is not None]
    at_ex = signals.get("at_examples", [])
    if at_ex:
        lines.append("最新 @ 示例:")
        for c in at_ex:
            lines.append(f"  · {c}")

    lines.extend([
        "",
        f"【按点赞拉取的热评 {n_hot} 条 · 视频的典型口碑】",
        f"三类触发词命中: 猎奇 {th.get('猎奇', 0)} · 抽象 {th.get('抽象', 0)} · "
        f"烂梗 {th.get('烂梗', 0)}（同条评论每类只算一次）",
        "",
        "热评原文（作为主要定性证据，请综合判断这些评论是否在表达"
        "『这视频太猎奇 / 太抽象 / 全是烂梗』）:",
    ])
    for c in signals.get("top_comments", []):
        lines.append(f"  · {c[:140]}")
    return "\n".join(lines)


class Judge:
    def __init__(self, cfg: dict):
        d = cfg["deepseek"]
        self.client = AsyncOpenAI(api_key=d["api_key"], base_url=d["base_url"])
        self.model = d["model"]
        self.prompt = cfg.get("judge_prompt", "")

    async def reconsider(self, user_text: str,
                         required_tags: list[str] | None = None) -> dict:
        """
        @ 救活的二次判断：第一次 DS 判否但 @ 比例高，复议时要分辨：
        (A) 真猎奇/抽象/烂梗 vs (B) 游戏攻略召集 / (C) 粉丝打卡 / (D) 信息分享
        """
        extra = (
            "\n\n【二次判断 · @救活复议】"
            "本次输入是一个『DS 第一次判为不命中，但 @ 朋友比例 ≥ 30%』的边界 case。"
            "高 @ 比例可能来自以下任一类，请明确二选一：\n"
            "  (A) 真·猎奇/抽象/烂梗——用户在叫朋友『来看这破玩意儿』\n"
            "  (B) 游戏攻略/解法召集——『@xxx 这个 BOSS 你打过没』『这装备配置对吧』\n"
            "  (C) 粉丝打卡/抽奖召集——『@xxx 来打卡』『抽奖求带』\n"
            "  (D) 实用信息分享/教程转发——『@xxx 这个有用』\n\n"
            "判定要点：\n"
            "  · (B) 评论通常含 BOSS / 装备 / 通关 / 版本 / 技能名 / 数值 / 攻略 / 配队\n"
            "  · (C) 评论很短很整齐，多 emoji，多重复语\n"
            "  · (D) 评论里出现 教程 / 方法 / 链接 / 求 / 谢 等关键词\n"
            "  · (A) 评论才有真实情绪反应：太离谱/我吐了/笑死/什么鬼/活久见\n\n"
            "输出：\n"
            "  · 如果是 (A) → is_match=true，score≥7，给猎奇/抽象/烂梗中证据最强的 tag\n"
            "  · 如果是 (B)(C)(D) → is_match=false，score≤3，reason 标明类别"
        )
        if required_tags:
            extra += (
                f"\n\n【本次扫描必须同时满足】{required_tags}"
                "，缺任一就 is_match=false。"
            )
        try:
            resp = await self.client.chat.completions.create(
                model=self.model,
                messages=[
                    {"role": "system", "content": self.prompt + extra},
                    {"role": "user", "content": user_text},
                ],
                temperature=0.2,
                response_format={"type": "json_object"},
            )
            return json.loads(resp.choices[0].message.content or "{}")
        except Exception as e:
            logging.warning(f"DeepSeek 复议失败: {e}")
            return {"is_match": False, "score": 0, "tag": "错误", "reason": str(e)}

    async def judge(self, user_text: str,
                    required_tags: list[str] | None = None) -> dict:
        extra = (
            "\n\n【本次输入说明】用户消息里给你的不是 AI 自动总结，而是：标题 + UP主 + "
            "对评论区的统计分析（@朋友活性 + 三类触发词命中数 + 热评原文）。"
            "评论是最直接的群众反应：猎奇视频下方常见『太猎奇了 / 我吐了 / 活久见』 + 大量 "
            "@ 朋友『来看这玩意』；抽象视频下方常见『典 / 急 / 麻 / 绷 / 笑死』；烂梗视频"
            "下方梗词扎堆。把这些当作主要证据。"
            "\n\n【强信号优先】"
            "@ 朋友活性比例（at_ratio）是最强的单一信号——正常教程/科普/Vlog "
            "几乎不会出现 @ 朋友。"
            "\n  · 若 at_ratio ≥ 30%：即便热评偏隐晦或没典型梗词，也应倾向命中并给 score≥7；"
            "只要不是明显的对立信号（粉丝打卡 / 抽奖召集），按猎奇/抽象/烂梗中证据最强的那类判。"
            "\n  · 若 at_ratio < 5% 且最新评论样本 ≥ 10 条：直接给 is_match=false，"
            "score≤3。哪怕标题有触发词、热评里有零星梗，群众不愿 @ 朋友来看，"
            "就不算真正的猎奇/抽象/烂梗。"
        )
        if required_tags:
            extra += (
                f"\n\n【本次扫描必须同时满足的所有标签】{required_tags}\n"
                f"视频必须同时具备以上每一个标签的特征才能 is_match=true，"
                "缺任何一个都判 false。"
            )
        try:
            resp = await self.client.chat.completions.create(
                model=self.model,
                messages=[
                    {"role": "system", "content": self.prompt + extra},
                    {"role": "user", "content": user_text},
                ],
                temperature=0.2,
                response_format={"type": "json_object"},
            )
            return json.loads(resp.choices[0].message.content or "{}")
        except Exception as e:
            logging.warning(f"DeepSeek 失败: {e}")
            return {"is_match": False, "score": 0, "tag": "错误", "reason": str(e)}


# ---------- 扫描器 ----------

class ScanRequest(BaseModel):
    keywords: list[str] = []
    seed_bvids: list[str] = []   # 从历史视频继续挖：跳过搜索阶段，直接入队
    keyword_mode: str = "and"  # "and" 拼成一句搜，"or" 各搜各的
    search_order: str = "totalrank"
    search_pages: int = 1
    skip_visited: bool = True
    dfs_on_hit: bool = True
    max_videos: int = 30
    max_depth: int = 3
    related_per_video: int = 8
    search_per_keyword: int = 10


# 任务存储：{task_id: {events: [...], done: bool, cancel: bool, started_at: float}}
TASKS: dict[str, dict] = {}


async def run_scan(task_id: str, req: ScanRequest, cfg: dict) -> None:
    """后台任务：把事件写入 TASKS[task_id]['events'] 供前端轮询。"""
    task = TASKS[task_id]
    events = task["events"]

    def push(typ: str, **kw) -> None:
        events.append({"type": typ, **kw})

    try:
        if not cfg.get("bilibili", {}).get("SESSDATA") or not cfg.get("deepseek", {}).get("api_key"):
            push("error", message="未配置 B站 cookie 或 DeepSeek key，请先去【配置】填写")
            return

        credential = make_credential(cfg)
        judge = Judge(cfg)

        # 持久化已访问列表
        persistent_visited: set[str] = load_visited() if req.skip_visited else set()
        visited: set[str] = set(persistent_visited)
        if req.skip_visited and persistent_visited:
            push("log", level="info", message=f"加载了 {len(persistent_visited)} 个已访问视频，会跳过")
        queue: list[tuple[dict, int]] = []
        # 父系追踪：bvid → (parent_bvid|None, parent_kw|None, depth)
        parentage: dict[str, tuple[str | None, str | None, int]] = {}
        # 这次扫描产生的所有命中（结束时落盘历史）
        session_hits: list[dict] = []

        # 搜索阶段：始终对每个关键词分别搜（最大化种子覆盖）
        # AND 关系通过 DeepSeek 判定阶段 enforce
        required_tags = req.keywords if req.keyword_mode == "and" else None
        if required_tags:
            push("log", level="info",
                 message=f"AND 严判模式：DeepSeek 必须同时认定具备所有标签 {required_tags} 才命中")

        # 入队种子：要么从 seed_bvids（历史续挖），要么走关键词搜索
        if req.seed_bvids:
            seed_kw = "⇢ 从历史"
            new_count = 0
            for bvid in req.seed_bvids:
                # 历史续挖：即便 BV 已在 visited 也强制入队（用户显式指定的起点）
                visited.discard(bvid)
                v = {"bvid": bvid, "title": "", "author": "", "desc": ""}
                queue.append((v, 0))
                push("node", bvid=bvid, title=f"(历史续挖 {bvid})", author="",
                     parent=None, parent_kw=seed_kw, depth=0)
                new_count += 1
            push("log", level="info",
                 message=f"⇢ 历史续挖：强制入队 {new_count} 个种子 BV ({req.seed_bvids[:3]}…)")

        for kw in req.keywords:
            if task["cancel"]:
                push("log", level="info", message="已取消")
                return
            push("log", level="info",
                 message=f"搜索 '{kw}' 前 {req.search_pages} 页（每页 {req.search_per_keyword}，排序={req.search_order}）")
            items = await search_seed_paged(kw, req.search_per_keyword, req.search_pages, req.search_order)
            new_count = 0
            for v in items:
                if v["bvid"] not in visited:
                    queue.append((v, 0))
                    push("node", bvid=v["bvid"], title=v["title"], author=v["author"],
                         parent=None, parent_kw=kw, depth=0)
                    new_count += 1
            push("log", level="info",
                 message=f"  共得 {len(items)} 条，加入队列 {new_count} 条新视频（去重历史后）")
            for v in items:
                parentage.setdefault(v["bvid"], (None, kw, 0))
            await asyncio.sleep(0.3)

        processed = 0
        hits = 0
        risk_streak = 0   # 连续 412 计数
        # seed_bvids 续挖的种子也记一下根关系（在 seed_bvids 入队时已 push node，这里补 parentage）
        if req.seed_bvids:
            for bvid in req.seed_bvids:
                parentage.setdefault(bvid, (None, "⇢ 从历史", 0))

        while queue and processed < req.max_videos:
            if task["cancel"]:
                push("log", level="info", message="已取消")
                break
            v, depth = queue.pop(0)
            bvid = v["bvid"]
            if bvid in visited:
                continue
            visited.add(bvid)
            processed += 1

            push("progress", processed=processed, queued=len(queue), hits=hits, total=req.max_videos)
            push("log", level="info", message=f"[{processed}/{req.max_videos}] depth={depth} {bvid} 《{v['title']}》")
            push("processing", bvid=bvid)

            signals, vinfo = await get_comment_signals(bvid, credential)
            # 续挖种子可能没有标题/作者，用 vinfo 补
            if (not v.get("title")) and vinfo:
                v["title"] = vinfo.get("title") or v.get("title") or bvid
            if (not v.get("author")) and vinfo:
                v["author"] = (vinfo.get("owner") or {}).get("name", "") or ""
            if (not v.get("desc")) and vinfo:
                v["desc"] = vinfo.get("desc") or ""
            th = signals.get("trigger_hits", {})
            if signals.get("risk_blocked"):
                risk_streak += 1
                push("log", level="error",
                     message=f"  ⚠ B站 风控 412 (连续 {risk_streak} 次)，评论拿不到")
                if risk_streak >= 5:
                    push("error", message=(
                        "连续 5 次触发 B站 风控 (412)，已自动停止。"
                        "建议等 5-10 分钟再扫，或者降低速度 / 换 Cookie / 换网络。"
                    ))
                    break
            else:
                risk_streak = 0
                push("log", level="debug",
                     message=f"  评论信号: hot={signals['n_hot']} latest={signals['n_latest']} "
                             f"@={signals['at_count']}  "
                             f"猎奇={th.get('猎奇',0)} 抽象={th.get('抽象',0)} 烂梗={th.get('烂梗',0)}")

            judge_text = build_judge_text(v["title"], v["author"], v.get("desc", ""), signals)
            verdict = await judge.judge(judge_text, required_tags)
            raw_match = bool(verdict.get("is_match"))
            score = verdict.get("score", 0)
            try:
                score_num = float(score)
            except Exception:
                score_num = 0
            tag = verdict.get("tag", "?")
            reason = verdict.get("reason", "")
            threshold = float(cfg.get("min_score_threshold", 7))
            is_match = raw_match and score_num >= threshold
            push("log", level="info",
                 message=f"  → raw={raw_match} score={score} tag={tag} | {reason}"
                          + (f"  [PASS≥{threshold}]" if is_match else f"  [REJECT<{threshold}]"))

            # @ 朋友救活：DS 没过门槛但 @ 比例够高 → 把信号给 DS 让其二次判断
            # （硬救活会把游戏攻略/抽奖召集/粉丝打卡误收，所以改成复议）
            rescue_min_count = int(cfg.get("at_rescue_min_count", 5))
            rescue_min_ratio = float(cfg.get("at_rescue_min_ratio", 0.30))
            at_uniq = signals.get("at_uniq_count", 0)
            at_ratio = signals.get("at_ratio", 0.0)
            n_lat = signals.get("n_latest", 0)
            reconsidered = False
            if (not is_match) and at_uniq >= rescue_min_count and at_ratio >= rescue_min_ratio:
                push("log", level="info",
                     message=f"  ⚖ @救活复议: @uniq={at_uniq}/{n_lat}={at_ratio:.0%}, 让 DS 二次判断…")
                reconsidered = True
                verdict2 = await judge.reconsider(judge_text, required_tags)
                raw2 = bool(verdict2.get("is_match"))
                score2_raw = verdict2.get("score", 0)
                try:
                    score2_num = float(score2_raw)
                except Exception:
                    score2_num = 0
                tag2 = verdict2.get("tag", "?")
                reason2 = verdict2.get("reason", "")
                if raw2 and score2_num >= threshold:
                    is_match = True
                    tag = tag2 if tag2 in ("猎奇", "抽象", "烂梗") else tag
                    score = score2_raw
                    reason = f"⚖ @救活复议通过 (二次 score={score2_raw} tag={tag2}): {reason2}  | 原: {reason}"
                    push("log", level="ok",
                         message=f"  ✓ 复议通过 → tag={tag} score={score} | {reason2}")
                else:
                    reason = f"⚖ @救活复议仍拒 (二次 score={score2_raw} tag={tag2}): {reason2}  | 原: {reason}"
                    push("log", level="info",
                         message=f"  ✗ 复议仍拒 (tag={tag2} score={score2_raw}) | {reason2}")

            # @ 朋友否决：DS 即便过了，若 @ 比例太低 → 毙掉
            veto_max_ratio = float(cfg.get("at_veto_max_ratio", 0.05))
            veto_min_sample = int(cfg.get("at_veto_min_sample", 10))
            if is_match and n_lat >= veto_min_sample and at_ratio < veto_max_ratio:
                is_match = False
                veto_msg = (f"@否决: 最新 {n_lat} 条评论 @ 比例仅 {at_ratio:.0%} "
                            f"(<{veto_max_ratio:.0%})，群众不愿分享——"
                            f"原通过理由: {reason}")
                reason = veto_msg
                push("log", level="info",
                     message=f"  ✗ @否决 @uniq={at_uniq}/{n_lat}={at_ratio:.0%} "
                             f"(阈值 {veto_max_ratio:.0%}) → REJECT")
            push("verdict", bvid=bvid, is_match=is_match, score=score, tag=tag if is_match else None)

            if is_match:
                hits += 1
                friends = cfg.get("friends", [])
                names = " ".join(f"@{f['name']}" for f in friends)
                stat = (vinfo or {}).get("stat") or {}
                dur_s = (vinfo or {}).get("duration", 0)
                dur_str = f"{dur_s//60}:{dur_s%60:02d}" if dur_s else ""
                p_bvid, p_kw, p_depth = parentage.get(bvid, (None, None, depth))
                hit_payload = {
                    "bvid": bvid,
                    "url": f"https://www.bilibili.com/video/{bvid}",
                    "title": v["title"],
                    "author": v["author"],
                    "tag": tag,
                    "score": score,
                    "reason": reason,
                    "suggested_comment": f"{names} 这玩意儿你们品品：{tag}",
                    "pic": (vinfo or {}).get("pic", ""),
                    "play": stat.get("view", 0),
                    "danmaku": stat.get("danmaku", 0),
                    "duration": dur_str,
                    "desc": (v.get("desc", "") or "")[:240],
                    "parent": p_bvid,
                    "parent_kw": p_kw,
                    "depth": p_depth,
                    "discovered_at": time.time(),
                    "signals": {
                        "n_hot": signals.get("n_hot", 0),
                        "n_latest": signals.get("n_latest", 0),
                        "at_count": signals.get("at_count", 0),
                        "at_uniq_count": signals.get("at_uniq_count", 0),
                        "at_ratio": signals.get("at_ratio", 0.0),
                        "at_examples": signals.get("at_examples", []),
                        "at_blocked": signals.get("at_blocked", []),
                        "trigger_hits": signals.get("trigger_hits", {}),
                        "trigger_examples": signals.get("trigger_examples", {}),
                    },
                    "reconsidered": reconsidered,
                    "top_comments": signals.get("top_comments", []),
                }
                push("hit", **hit_payload)
                session_hits.append(hit_payload)

                # DFS 深挖：命中后立刻把它的推荐插到队首
                if req.dfs_on_hit and depth < req.max_depth:
                    push("log", level="ok", message=f"  ★ 命中，深挖其推荐 (depth={depth+1})")
                    related = await get_related(bvid, req.related_per_video)
                    inserted = 0
                    for r in related:
                        if r["bvid"] and r["bvid"] not in visited:
                            queue.insert(0, (r, depth + 1))  # 插队首
                            push("node", bvid=r["bvid"], title=r.get("title", ""),
                                 author=r.get("author", ""), parent=bvid, depth=depth + 1)
                            parentage.setdefault(r["bvid"], (bvid, None, depth + 1))
                            inserted += 1
                    push("log", level="debug", message=f"    插入队首 {inserted} 条")
                    await asyncio.sleep(0.5 + random.random() * 0.6)
                    continue  # 跳过下方的 BFS 推荐（已在 DFS 里加过）

            if depth < req.max_depth:
                related = await get_related(bvid, req.related_per_video)
                for r in related:
                    if r["bvid"] and r["bvid"] not in visited:
                        queue.append((r, depth + 1))
                        push("node", bvid=r["bvid"], title=r.get("title", ""),
                             author=r.get("author", ""), parent=bvid, depth=depth + 1)
                        parentage.setdefault(r["bvid"], (bvid, None, depth + 1))
            # 每视频末尾固定抖动 sleep，缓解风控
            await asyncio.sleep(0.5 + random.random() * 0.6)

        push("done", processed=processed, hits=hits)
    except Exception as e:
        logging.exception("扫描异常")
        push("error", message=f"{type(e).__name__}: {e}")
    finally:
        try:
            if req.skip_visited:
                save_visited(visited)
        except Exception:
            pass
        try:
            append_history(session_hits)
        except Exception as e:
            logging.warning(f"落盘历史失败: {e}")
        task["done"] = True


# ---------- FastAPI 应用 ----------

app = FastAPI()


class PermissiveCSPMiddleware(BaseHTTPMiddleware):
    """覆盖 jupyter-server-proxy 可能添加的严格 CSP。"""
    async def dispatch(self, request: Request, call_next):
        response = await call_next(request)
        response.headers["Content-Security-Policy"] = (
            "default-src * 'unsafe-inline' 'unsafe-eval' data: blob:; "
            "script-src * 'unsafe-inline' 'unsafe-eval' data: blob:; "
            "style-src * 'unsafe-inline'; "
            "img-src * data:; "
            "connect-src * data:"
        )
        # 禁缓存，避免旧 HTML/JS 卡住
        response.headers["Cache-Control"] = "no-store, no-cache, must-revalidate, max-age=0"
        return response


app.add_middleware(PermissiveCSPMiddleware)

# 静态资源
static_dir = Path(__file__).parent / "static"
if static_dir.exists():
    app.mount("/static", StaticFiles(directory=str(static_dir)), name="static")


@app.get("/", response_class=HTMLResponse)
async def root() -> Response:
    if INDEX_HTML.exists():
        return HTMLResponse(INDEX_HTML.read_text(encoding="utf-8"))
    return HTMLResponse("<h1>index.html 缺失</h1>")


@app.get("/api/config")
async def get_config():
    cfg = load_config()
    return JSONResponse(sanitize_config(cfg))


@app.post("/api/config")
async def update_config(payload: dict):
    """前端提交完整配置（或部分覆盖）。空字符串/占位符不覆盖原值。"""
    cur = load_config()
    # bilibili
    bb_in = payload.get("bilibili", {})
    cur.setdefault("bilibili", {})
    for k in ("SESSDATA", "bili_jct", "buvid3", "DedeUserID"):
        if k in bb_in:
            v = bb_in[k]
            if isinstance(v, str) and v and not v.startswith("***"):
                cur["bilibili"][k] = v
    # deepseek
    ds_in = payload.get("deepseek", {})
    cur.setdefault("deepseek", {})
    for k in ("api_key", "base_url", "model"):
        if k in ds_in:
            v = ds_in[k]
            if isinstance(v, str) and v and not v.startswith("***"):
                cur["deepseek"][k] = v
    # 直接覆盖的字段
    if "friends" in payload:
        cur["friends"] = payload["friends"]
    if "judge_prompt" in payload:
        cur["judge_prompt"] = payload["judge_prompt"]
    if "min_score_threshold" in payload:
        try:
            cur["min_score_threshold"] = float(payload["min_score_threshold"])
        except Exception:
            pass
    if "at_rescue_min_count" in payload:
        try:
            cur["at_rescue_min_count"] = int(payload["at_rescue_min_count"])
        except Exception:
            pass
    if "at_rescue_min_ratio" in payload:
        try:
            cur["at_rescue_min_ratio"] = float(payload["at_rescue_min_ratio"])
        except Exception:
            pass
    if "at_veto_max_ratio" in payload:
        try:
            cur["at_veto_max_ratio"] = float(payload["at_veto_max_ratio"])
        except Exception:
            pass
    if "at_veto_min_sample" in payload:
        try:
            cur["at_veto_min_sample"] = int(payload["at_veto_min_sample"])
        except Exception:
            pass
    save_config(cur)
    return JSONResponse({"ok": True, "config": sanitize_config(cur)})


@app.post("/api/scan")
async def scan(req: ScanRequest):
    """启动扫描任务，返回 task_id；前端用 GET /api/scan/{id}?since=N 轮询。"""
    cfg = load_config()
    if not cfg:
        raise HTTPException(400, "未配置")
    if not req.keywords and not req.seed_bvids:
        raise HTTPException(400, "keywords 或 seed_bvids 至少给一个")
    task_id = uuid.uuid4().hex[:12]
    TASKS[task_id] = {"events": [], "done": False, "cancel": False, "started_at": time.time()}
    # 清理超过 1 小时的旧任务
    cutoff = time.time() - 3600
    for tid in list(TASKS.keys()):
        if TASKS[tid].get("started_at", 0) < cutoff:
            TASKS.pop(tid, None)
    asyncio.create_task(run_scan(task_id, req, cfg))
    return {"task_id": task_id}


@app.get("/api/scan/{task_id}")
async def scan_status(task_id: str, since: int = 0):
    task = TASKS.get(task_id)
    if task is None:
        raise HTTPException(404, "task 不存在或已过期")
    events = task["events"][since:]
    return {
        "events": events,
        "next": since + len(events),
        "done": task["done"],
    }


@app.post("/api/scan/{task_id}/cancel")
async def scan_cancel(task_id: str):
    task = TASKS.get(task_id)
    if task is None:
        raise HTTPException(404, "task 不存在")
    task["cancel"] = True
    return {"ok": True}


@app.post("/api/state/reset")
async def state_reset():
    """清空已访问视频历史。"""
    before = len(load_visited())
    if STATE_PATH.exists():
        STATE_PATH.unlink()
    return {"ok": True, "cleared": before}


@app.get("/api/comments")
async def comments_get(bvid: str, n_hot: int = 20, n_latest: int = 25):
    """拉一份实时评论（hot + latest），给浮窗的『实时评论』section 用。"""
    cfg = load_config()
    if not cfg or not cfg.get("bilibili", {}).get("SESSDATA"):
        raise HTTPException(400, "未配置 B站 Cookie")
    credential = make_credential(cfg)
    v = video.Video(bvid=bvid, credential=credential)
    try:
        info = await v.get_info()
        aid = int(info.get("aid") or 0)
    except Exception as e:
        raise HTTPException(500, f"取视频信息失败: {e}")
    if not aid:
        raise HTTPException(404, "视频不存在或没有 aid")

    async def fetch_full(order, n):
        try:
            res = await bili_comment.get_comments(
                oid=aid, type_=CommentResourceType.VIDEO,
                page_index=1, order=order, credential=credential,
            )
        except Exception as e:
            logging.warning(f"取评论 {bvid} order={order} 失败: {e}")
            return []
        out = []
        for r in ((res or {}).get("replies") or [])[:n]:
            member = r.get("member") or {}
            content = r.get("content") or {}
            out.append({
                "text": (content.get("message") or "").strip(),
                "author": member.get("uname", ""),
                "mid": member.get("mid", ""),
                "likes": int(r.get("like", 0) or 0),
                "rpid": r.get("rpid", 0),
                "ctime": r.get("ctime", 0),
            })
        return [c for c in out if c["text"]]

    try:
        hot, latest = await asyncio.gather(
            fetch_full(OrderType.LIKE, n_hot),
            fetch_full(OrderType.TIME, n_latest),
        )
    except Exception as e:
        raise HTTPException(500, f"拉评论失败: {e}")
    return {"bvid": bvid, "hot": hot, "latest": latest}


@app.post("/api/comment/send")
async def comment_send(payload: dict):
    """向指定视频发一条评论。需要 B站 Cookie 已配置。"""
    bvid = (payload.get("bvid") or "").strip()
    text = (payload.get("text") or "").strip()
    if not bvid or not text:
        raise HTTPException(400, "bvid 和 text 都必填")
    if len(text) > 1000:
        raise HTTPException(400, "评论文本过长")
    cfg = load_config()
    if not cfg or not cfg.get("bilibili", {}).get("SESSDATA"):
        raise HTTPException(400, "未配置 B站 Cookie")
    credential = make_credential(cfg)
    try:
        v = video.Video(bvid=bvid, credential=credential)
        info = await v.get_info()
        aid = int(info.get("aid") or 0)
        if not aid:
            raise RuntimeError("视频无 aid")
        result = await bili_comment.send_comment(
            text=text,
            oid=aid,
            type_=CommentResourceType.VIDEO,
            credential=credential,
        )
        rpid = (result or {}).get("rpid") or (result or {}).get("rpid_str") or "?"
        logging.info(f"评论发送成功 bvid={bvid} rpid={rpid}")
        return {"ok": True, "rpid": rpid, "result": result}
    except HTTPException:
        raise
    except Exception as e:
        logging.exception(f"发送评论失败 bvid={bvid}")
        raise HTTPException(500, f"{type(e).__name__}: {e}")


@app.get("/api/history")
async def history_get():
    """返回保存下来的所有命中记录（猎奇树用）。"""
    return JSONResponse({"hits": load_history()})


@app.post("/api/history/clear")
async def history_clear():
    """清空命中历史（猎奇树）。"""
    before = len(load_history())
    if HISTORY_PATH.exists():
        HISTORY_PATH.unlink()
    return {"ok": True, "cleared": before}


# 评论功能已移除：本工具仅做分析，不调 B 站评论接口。
# 命中视频请用前端【复制评论】+【打开 B 站】手动操作。


# 配置项中加入"min_score_threshold" + "judge_prompt"已经在 saveConfig 支持
# 写入 cur 的逻辑要扩展



if __name__ == "__main__":
    import uvicorn
    import os
    host = os.environ.get("HOST", "0.0.0.0")
    port = int(os.environ.get("PORT", "8765"))
    print(f"\n  访问 http://localhost:{port} 或 http://<本机IP>:{port}\n")
    uvicorn.run(app, host=host, port=port, log_level="info")
