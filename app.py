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
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Any, AsyncGenerator

from fastapi import FastAPI, HTTPException
from fastapi.responses import HTMLResponse, JSONResponse
from pydantic import BaseModel
from sse_starlette.sse import EventSourceResponse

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
INDEX_HTML = Path(__file__).parent / "index.html"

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


async def search_seed(keyword: str, limit: int) -> list[dict]:
    try:
        res = await search.search_by_type(
            keyword=keyword,
            search_type=SearchObjectType.VIDEO,
            page_size=limit,
        )
    except Exception as e:
        logging.warning(f"搜索 '{keyword}' 失败: {e}")
        return []
    items = []
    for r in (res.get("result") or [])[:limit]:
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

    async def judge(self, title: str, author: str, summary: str) -> dict:
        user_text = f"标题: {title}\nUP主: {author}\nAI 总结:\n{summary or '(无总结)'}"
        try:
            resp = await self.client.chat.completions.create(
                model=self.model,
                messages=[
                    {"role": "system", "content": self.prompt},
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
    max_videos: int = 30
    max_depth: int = 2
    related_per_video: int = 6
    search_per_keyword: int = 8


async def stream_scan(req: ScanRequest, cfg: dict) -> AsyncGenerator[dict, None]:
    """SSE 事件生成器。事件类型：log / progress / hit / done / error"""

    def evt(typ: str, **kw) -> dict:
        return {"event": typ, "data": json.dumps({"type": typ, **kw}, ensure_ascii=False)}

    try:
        if not cfg.get("bilibili", {}).get("SESSDATA") or not cfg.get("deepseek", {}).get("api_key"):
            yield evt("error", message="未配置 B站 cookie 或 DeepSeek key，请先去【配置】填写")
            return

        credential = make_credential(cfg)
        judge = Judge(cfg)

        visited: set[str] = set()
        queue: list[tuple[dict, int]] = []

        for kw in req.keywords:
            yield evt("log", level="info", message=f"种子搜索: '{kw}'")
            items = await search_seed(kw, req.search_per_keyword)
            yield evt("log", level="info", message=f"  得到 {len(items)} 条")
            for v in items:
                if v["bvid"] not in visited:
                    queue.append((v, 0))
            await asyncio.sleep(0.5)

        processed = 0
        hits = 0
        while queue and processed < req.max_videos:
            v, depth = queue.pop(0)
            bvid = v["bvid"]
            if bvid in visited:
                continue
            visited.add(bvid)
            processed += 1

            yield evt("progress", processed=processed, queued=len(queue), hits=hits, total=req.max_videos)
            yield evt("log", level="info", message=f"[{processed}/{req.max_videos}] depth={depth} {bvid} 《{v['title']}》")

            summary = await get_summary(bvid, credential)
            if summary:
                yield evt("log", level="debug", message=f"  AI总结: {summary[:60]}…")

            verdict = await judge.judge(v["title"], v["author"], summary or v.get("desc", ""))
            is_match = bool(verdict.get("is_match"))
            score = verdict.get("score", 0)
            tag = verdict.get("tag", "?")
            reason = verdict.get("reason", "")
            yield evt("log", level="info", message=f"  → match={is_match} score={score} tag={tag} | {reason}")

            if is_match:
                hits += 1
                friends = cfg.get("friends", [])
                names = " ".join(f"@{f['name']}" for f in friends)
                yield evt("hit", **{
                    "bvid": bvid,
                    "url": f"https://www.bilibili.com/video/{bvid}",
                    "title": v["title"],
                    "author": v["author"],
                    "tag": tag,
                    "score": score,
                    "reason": reason,
                    "summary": summary[:200],
                    "suggested_comment": f"{names} 这玩意儿你们品品：{tag}",
                })

            if depth < req.max_depth:
                related = await get_related(bvid, req.related_per_video)
                for r in related:
                    if r["bvid"] and r["bvid"] not in visited:
                        queue.append((r, depth + 1))
                await asyncio.sleep(0.5)

        yield evt("done", processed=processed, hits=hits)
    except Exception as e:
        logging.exception("扫描异常")
        yield evt("error", message=f"{type(e).__name__}: {e}")


# ---------- FastAPI 应用 ----------

app = FastAPI()


@app.get("/", response_class=HTMLResponse)
async def root() -> str:
    if INDEX_HTML.exists():
        return INDEX_HTML.read_text(encoding="utf-8")
    return "<h1>index.html 缺失</h1>"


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
    save_config(cur)
    return JSONResponse({"ok": True, "config": sanitize_config(cur)})


@app.post("/api/scan")
async def scan(req: ScanRequest):
    cfg = load_config()
    if not cfg:
        raise HTTPException(400, "未配置")
    async def gen():
        async for e in stream_scan(req, cfg):
            yield e
    return EventSourceResponse(gen())


if __name__ == "__main__":
    import uvicorn
    print("\n  访问 http://localhost:8765 开始使用\n")
    uvicorn.run(app, host="127.0.0.1", port=8765, log_level="info")
