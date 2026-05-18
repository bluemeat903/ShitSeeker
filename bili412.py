"""
bilibili-api 412 风控自动绕过 monkey-patch.

B 站对疑似爬虫的请求会返回 HTTP 412，并在响应头 Set-Cookie 里发一个
JWT-like 的 `X-BILI-SEC-TOKEN`。Payload 段 base64 解码后含 {q, r}，
需要找到一个 0 <= i < 5_000_000 使 sha256(q + str(i)).hexdigest() == r，
然后 POST 到 security.bilibili.com 的校验端点拿一个新 token，
把新 token 作为 X-BILI-SEC-TOKEN cookie 注入到后续请求里即可放行。

参考: https://zone.ci/secarticles/wx/489980.html
（B站 412 背后藏了什么？一次逆向分析记录）

使用：
    import bili412
    bili412.install()   # 应用 monkey-patch
"""
from __future__ import annotations

import asyncio
import base64
import hashlib
import json
import logging
import time
from typing import Optional

import httpx

from bilibili_api.utils import network as _nw


CHECK_URL = "https://security.bilibili.com/th/captcha/cc/check"
POW_LIMIT = 0x4C4B40  # ≈ 5,000,000

# 全局额外 cookie，会被 monkey-patched _prepare_request 注入到每次请求
EXTRA_COOKIES: dict[str, str] = {}

# 防止多协程并发求解同一个 puzzle
_solve_lock = asyncio.Lock()
_last_solve_ts: float = 0.0

logger = logging.getLogger("bili412")
_installed = False


def install() -> None:
    """打补丁。重复调用幂等。"""
    global _installed
    if _installed:
        return
    _installed = True

    _orig_prepare = _nw.Api._prepare_request
    _orig_proc = _nw.Api._process_response
    _orig_request = _nw.Api._request

    async def patched_prepare(self):
        config = await _orig_prepare(self)
        if EXTRA_COOKIES:
            ck = dict(config.get("cookies") or {})
            ck.update(EXTRA_COOKIES)
            config["cookies"] = ck
        return config

    def patched_proc(self, resp, raw=False):
        # 不管成功失败，先把 response 存起来以便 412 时取 Set-Cookie
        self._last_response = resp
        return _orig_proc(self, resp=resp, raw=raw)

    async def patched_request(self, raw=False, byte=False):
        try:
            return await _orig_request(self, raw=raw, byte=byte)
        except _nw.NetworkException as e:
            if e.status != 412 or getattr(self, "_412_retried", False):
                raise
            resp = getattr(self, "_last_response", None)
            token = _extract_sec_token(resp) if resp else None
            if not token:
                logger.warning("412 但拿不到 X-BILI-SEC-TOKEN，无法绕过")
                raise
            new_token = await _solve_and_submit(token)
            if not new_token:
                logger.warning("412 puzzle 求解或提交失败")
                raise
            EXTRA_COOKIES["X-BILI-SEC-TOKEN"] = new_token
            logger.info("412 已绕过，注入新 X-BILI-SEC-TOKEN，重试原请求")
            self._412_retried = True
            try:
                return await _orig_request(self, raw=raw, byte=byte)
            finally:
                self._412_retried = False

    _nw.Api._prepare_request = patched_prepare
    _nw.Api._process_response = patched_proc
    _nw.Api._request = patched_request
    logger.info("bili412 绕过补丁已安装")


# ── helpers ───────────────────────────────────────────────────

def _extract_sec_token(resp) -> Optional[str]:
    """从 BiliAPIResponse 的响应头里抠出 X-BILI-SEC-TOKEN 的值。"""
    headers = getattr(resp, "headers", None)
    if not headers:
        return None
    candidates: list[str] = []
    # 1) httpx.Headers 风格：可能有多个同名 header
    try:
        if hasattr(headers, "get_list"):
            candidates.extend(headers.get_list("set-cookie"))
        elif hasattr(headers, "getall"):
            candidates.extend(headers.getall("Set-Cookie"))
    except Exception:
        pass
    # 2) 普通 dict / Mapping
    if not candidates:
        try:
            for k, v in headers.items():
                if k.lower() == "set-cookie":
                    if isinstance(v, str):
                        candidates.append(v)
                    else:
                        candidates.extend(v)
        except Exception:
            pass
    if not candidates:
        try:
            v = headers.get("Set-Cookie") or headers.get("set-cookie")
            if v:
                candidates.append(v) if isinstance(v, str) else candidates.extend(v)
        except Exception:
            pass

    # 在所有 Set-Cookie 串里找 X-BILI-SEC-TOKEN=...
    for sc in candidates:
        idx = sc.find("X-BILI-SEC-TOKEN=")
        if idx < 0:
            continue
        val = sc[idx + len("X-BILI-SEC-TOKEN="):]
        end = val.find(";")
        if end >= 0:
            val = val[:end]
        val = val.strip()
        if val:
            return val
    return None


def _decode_payload(token: str) -> Optional[tuple[str, str]]:
    """JWT-like 三段式，中段 base64url(JSON) → 取 q, r。"""
    try:
        parts = token.split(".")
        if len(parts) < 2:
            return None
        seg = parts[1]
        # base64 padding
        pad = "=" * ((4 - len(seg) % 4) % 4)
        raw = base64.urlsafe_b64decode((seg + pad).encode())
        obj = json.loads(raw.decode("utf-8"))
        q = obj.get("q")
        r = obj.get("r")
        if not isinstance(q, str) or not isinstance(r, str):
            return None
        return q, r.lower()
    except Exception as e:
        logger.warning(f"解码 412 token payload 失败: {e}")
        return None


def _pow_solve(q: str, r: str, limit: int = POW_LIMIT) -> Optional[int]:
    """暴力 sha256(q + str(i)) == r。可在 to_thread 里跑，主循环不阻塞。"""
    target = r.lower()
    q_bytes = q.encode()
    for i in range(limit):
        h = hashlib.sha256(q_bytes + str(i).encode()).hexdigest()
        if h == target:
            return i
    return None


async def _solve_and_submit(token: str) -> Optional[str]:
    """求解 puzzle、提交给校验端点、返回新 X-BILI-SEC-TOKEN。"""
    global _last_solve_ts
    async with _solve_lock:
        # 如果其它协程刚刚已经解过（5 秒内），直接复用现成的 cookie
        if (time.time() - _last_solve_ts) < 5 and EXTRA_COOKIES.get("X-BILI-SEC-TOKEN"):
            return EXTRA_COOKIES["X-BILI-SEC-TOKEN"]

        payload = _decode_payload(token)
        if not payload:
            return None
        q, r = payload
        logger.info(f"开始解 412 puzzle: q='{q[:8]}…' r='{r[:8]}…' limit={POW_LIMIT}")
        t0 = time.time()
        i = await asyncio.to_thread(_pow_solve, q, r)
        cost = time.time() - t0
        if i is None:
            logger.warning(f"412 puzzle 在 {POW_LIMIT} 步内未解出（耗时 {cost:.1f}s）")
            return None
        logger.info(f"✓ 412 puzzle 解出: i={i} 耗时 {cost:.2f}s ({i/cost/1e6:.2f} Mh/s)")

        try:
            async with httpx.AsyncClient(
                timeout=20.0,
                headers={
                    "User-Agent": (
                        "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 "
                        "(KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36"
                    ),
                    "Origin":  "https://www.bilibili.com",
                    "Referer": "https://www.bilibili.com/",
                },
            ) as client:
                resp = await client.post(
                    CHECK_URL,
                    json={"token": token, "result": i},
                )
        except Exception as e:
            logger.warning(f"提交 412 校验失败: {e}")
            return None

        if resp.status_code != 200:
            logger.warning(f"412 校验端点 HTTP {resp.status_code}: {resp.text[:200]}")
            return None
        try:
            data = resp.json()
        except Exception:
            logger.warning(f"412 校验端点返回非 JSON: {resp.text[:200]}")
            return None
        # 文档说 {"message": "<new-token>"}; 实际可能在 data.message
        new_token = (
            data.get("message")
            or (isinstance(data.get("data"), dict) and data["data"].get("message"))
            or data.get("token")
        )
        if not new_token or not isinstance(new_token, str):
            logger.warning(f"412 校验端点未返回新 token: {data}")
            return None
        _last_solve_ts = time.time()
        return new_token
