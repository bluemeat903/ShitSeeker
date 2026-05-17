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
    from bilibili_api import Credential, search, video
    from bilibili_api.search import SearchObjectType
except ImportError:
    raise SystemExit("缺少依赖: pip install bilibili-api-python")

try:
    from openai import AsyncOpenAI
except ImportError:
    raise SystemExit("缺少依赖: pip install openai")


CONFIG_PATH = Path("config.json")
STATE_PATH = Path("state.json")
INDEX_HTML = Path(__file__).parent / "index.html"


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

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s", datefmt="%H:%M:%S")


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
    "totalrank": "totalrank", "click": "click", "pubdate": "pubdate",
    "dm": "dm", "stow": "stow", "scores": "scores",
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


async def get_summary(bvid: str, credential: Credential) -> str:
    v = video.Video(bvid=bvid, credential=credential)
    try:
        info = await v.get_info()
        cid = info["cid"]
        up_mid = info["owner"]["mid"]
        conclusion = await v.get_ai_conclusion(cid=cid, up_mid=up_mid)
    except Exception as e:
        logging.warning(f"取 {bvid} AI 总结失败: {e}")
        return ""
    mr = (conclusion or {}).get("model_result", {}) or {}
    summary = mr.get("summary", "") or ""
    outline = mr.get("outline") or []
    parts = [summary] if summary else []
    for sec in outline:
        title = sec.get("title", "")
        if title:
            parts.append(f"- {title}")
    return "\n".join(parts).strip()


class Judge:
    def __init__(self, cfg: dict):
        d = cfg["deepseek"]
        self.client = AsyncOpenAI(api_key=d["api_key"], base_url=d["base_url"])
        self.model = d["model"]
        self.prompt = cfg.get("judge_prompt", "")

    async def judge(self, title: str, author: str, summary: str,
                    required_tags: list[str] | None = None) -> dict:
        extra = ""
        if required_tags:
            extra = (
                f"\n\n【本次扫描必须同时满足的所有标签】{required_tags}\n"
                f"视频必须同时具备以上每一个标签的特征才能 is_match=true，"
                "缺任何一个都判 false。"
            )
        user_text = f"标题: {title}\nUP主: {author}\nAI 总结:\n{summary or '(无总结)'}"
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
    keywords: list[str]
    keyword_mode: str = "and"  # "and" 拼成一句搜，"or" 各搜各的
    search_order: str = "totalrank"
    search_pages: int = 1
    skip_visited: bool = True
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

        # 搜索阶段：始终对每个关键词分别搜（最大化种子覆盖）
        # AND 关系通过 DeepSeek 判定阶段 enforce
        required_tags = req.keywords if req.keyword_mode == "and" else None
        if required_tags:
            push("log", level="info",
                 message=f"AND 严判模式：DeepSeek 必须同时认定具备所有标签 {required_tags} 才命中")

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
                    new_count += 1
            push("log", level="info",
                 message=f"  共得 {len(items)} 条，加入队列 {new_count} 条新视频（去重历史后）")
            await asyncio.sleep(0.3)

        processed = 0
        hits = 0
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

            summary = await get_summary(bvid, credential)
            if summary:
                push("log", level="debug", message=f"  AI总结: {summary[:60]}…")

            verdict = await judge.judge(v["title"], v["author"], summary or v.get("desc", ""), required_tags)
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

            if is_match:
                hits += 1
                friends = cfg.get("friends", [])
                names = " ".join(f"@{f['name']}" for f in friends)
                push("hit", **{
                    "bvid": bvid,
                    "url": f"https://www.bilibili.com/video/{bvid}",
                    "title": v["title"],
                    "author": v["author"],
                    "tag": tag,
                    "score": score,
                    "reason": reason,
                    "summary": (summary or "")[:200],
                    "suggested_comment": f"{names} 这玩意儿你们品品：{tag}",
                })

            if depth < req.max_depth:
                related = await get_related(bvid, req.related_per_video)
                for r in related:
                    if r["bvid"] and r["bvid"] not in visited:
                        queue.append((r, depth + 1))
                await asyncio.sleep(0.3)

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
    save_config(cur)
    return JSONResponse({"ok": True, "config": sanitize_config(cur)})


@app.post("/api/scan")
async def scan(req: ScanRequest):
    """启动扫描任务，返回 task_id；前端用 GET /api/scan/{id}?since=N 轮询。"""
    cfg = load_config()
    if not cfg:
        raise HTTPException(400, "未配置")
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


class CommentRequest(BaseModel):
    bvid: str
    text: str


# 节流：避免短时间内对同个视频或全局太频繁
_LAST_COMMENT_TS: dict[str, float] = {"_global": 0.0}
_PER_VIDEO_COOLDOWN = 60.0
_GLOBAL_COOLDOWN = 8.0


@app.post("/api/comment")
async def post_one_comment(req: CommentRequest):
    """单次发送评论。由用户在前端为某条命中视频点【一键评论】触发。
    服务端节流：同视频 60s 一次，全局 8s 一次。"""
    cfg = load_config()
    if not cfg.get("bilibili", {}).get("SESSDATA"):
        raise HTTPException(400, "未配置 B站 cookie")

    now = time.time()
    last_global = _LAST_COMMENT_TS.get("_global", 0)
    if now - last_global < _GLOBAL_COOLDOWN:
        raise HTTPException(429, f"全局节流，请 {_GLOBAL_COOLDOWN - (now - last_global):.1f}s 后再点")
    last_vid = _LAST_COMMENT_TS.get(req.bvid, 0)
    if now - last_vid < _PER_VIDEO_COOLDOWN:
        raise HTTPException(429, f"该视频刚刚评论过，请 {_PER_VIDEO_COOLDOWN - (now - last_vid):.1f}s 后再试")

    try:
        from bilibili_api import comment as bili_comment
        from bilibili_api.comment import CommentResourceType
        v = video.Video(bvid=req.bvid)
        info = await v.get_info()
        aid = int(info["aid"])
        credential = make_credential(cfg)
        result = await bili_comment.send_comment(
            text=req.text,
            oid=aid,
            type_=CommentResourceType.VIDEO,
            credential=credential,
        )
    except Exception as e:
        logging.exception("发送评论失败")
        raise HTTPException(500, f"{type(e).__name__}: {e}")

    _LAST_COMMENT_TS["_global"] = now
    _LAST_COMMENT_TS[req.bvid] = now
    return {"ok": True, "rpid": (result or {}).get("rpid"), "result": result}


# 配置项中加入"min_score_threshold" + "judge_prompt"已经在 saveConfig 支持
# 写入 cur 的逻辑要扩展



if __name__ == "__main__":
    import uvicorn
    import os
    host = os.environ.get("HOST", "0.0.0.0")
    port = int(os.environ.get("PORT", "8765"))
    print(f"\n  访问 http://localhost:{port} 或 http://<本机IP>:{port}\n")
    uvicorn.run(app, host=host, port=port, log_level="info")
