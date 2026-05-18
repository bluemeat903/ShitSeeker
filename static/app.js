"use strict";

const $ = id => document.getElementById(id);

// ── tabs ────────────────────────────────────────────────────
function showTab(name) {
  document.querySelectorAll('.panel').forEach(p => p.classList.remove('active'));
  document.querySelectorAll('.tab-btn').forEach(b => b.classList.remove('active'));
  $('panel-' + name).classList.add('active');
  $('tab-' + name).classList.add('active');
  if (name === 'config') loadConfig();
}

// ── config ──────────────────────────────────────────────────
async function loadConfig() {
  try {
    const r = await fetch('api/config');
    const c = await r.json();
    const bb = c.bilibili || {};
    $('bili_SESSDATA').placeholder = bb.SESSDATA || '留空 = 不修改';
    $('bili_jct').placeholder = bb.bili_jct || '留空 = 不修改';
    $('bili_buvid3').placeholder = bb.buvid3 || '留空 = 不修改';
    $('bili_DedeUserID').value = bb.DedeUserID || '';
    const ds = c.deepseek || {};
    $('ds_api_key').placeholder = ds.api_key || '留空 = 不修改';
    $('ds_base_url').value = ds.base_url || 'https://api.deepseek.com/v1';
    $('ds_model').value = ds.model || 'deepseek-chat';
    if (c.friends) $('friends').value = JSON.stringify(c.friends, null, 2);
    if (c.judge_prompt) $('judge_prompt').value = c.judge_prompt;
    if (c.min_score_threshold !== undefined) $('min_score_threshold').value = c.min_score_threshold;
    if (c.at_rescue_min_count !== undefined) $('at_rescue_min_count').value = c.at_rescue_min_count;
    if (c.at_rescue_min_ratio !== undefined) $('at_rescue_min_ratio').value = c.at_rescue_min_ratio;
    if (c.at_veto_max_ratio !== undefined) $('at_veto_max_ratio').value = c.at_veto_max_ratio;
    if (c.at_veto_min_sample !== undefined) $('at_veto_min_sample').value = c.at_veto_min_sample;
    addLog('ok', '> 配置已载入 / CONFIG LOADED');
  } catch (e) {
    addLog('error', 'loadConfig 失败: ' + e.message);
  }
}

async function saveConfig() {
  const status = $('cfg-status');
  let friends;
  try {
    friends = JSON.parse($('friends').value);
  } catch (e) {
    status.textContent = '✗ friends 不是合法 JSON';
    status.style.color = 'var(--orange)';
    return;
  }
  const payload = {
    bilibili: {
      SESSDATA: $('bili_SESSDATA').value,
      bili_jct: $('bili_jct').value,
      buvid3:   $('bili_buvid3').value,
      DedeUserID: $('bili_DedeUserID').value,
    },
    deepseek: {
      api_key:  $('ds_api_key').value,
      base_url: $('ds_base_url').value,
      model:    $('ds_model').value,
    },
    friends,
    judge_prompt: $('judge_prompt').value,
    min_score_threshold: parseFloat($('min_score_threshold').value) || 7,
    at_rescue_min_count: parseInt($('at_rescue_min_count').value) || 5,
    at_rescue_min_ratio: parseFloat($('at_rescue_min_ratio').value) || 0.3,
    at_veto_max_ratio:   parseFloat($('at_veto_max_ratio').value)   || 0.05,
    at_veto_min_sample:  parseInt($('at_veto_min_sample').value)    || 10,
  };
  try {
    const r = await fetch('api/config', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const result = await r.json();
    if (result.ok) {
      status.textContent = '✓ 已落盘 · COMMITTED';
      status.style.color = 'var(--lime)';
      ['bili_SESSDATA','bili_jct','bili_buvid3','ds_api_key'].forEach(id => { $(id).value = ''; });
      loadConfig();
    }
  } catch (e) {
    status.textContent = '✗ 保存失败: ' + e.message;
    status.style.color = 'var(--orange)';
  }
}

// ── log feed + drawer ───────────────────────────────────────
const LOG_STATE = { drawerOpen: false, unread: 0, hasError: false };

function addLog(level, msg) {
  const log = $('log');
  if (!log) return;
  const div = document.createElement('div');
  div.className = level;
  const ts = new Date().toLocaleTimeString('zh-CN', { hour12: false });
  div.textContent = `[${ts}] ${msg}`;
  log.appendChild(div);
  log.scrollTop = log.scrollHeight;
  if (log.children.length > 500) log.removeChild(log.firstChild);
  // badge: count when drawer closed
  if (!LOG_STATE.drawerOpen) {
    LOG_STATE.unread++;
    if (level === 'error') {
      LOG_STATE.hasError = true;
      // auto-pop drawer on first error
      openLogDrawer();
      return;
    }
    updateLogBadge();
  }
}
function clearLog() { $('log').innerHTML = ''; }

function updateLogBadge() {
  const badge = $('log-badge');
  const fab = $('log-fab');
  if (!badge || !fab) return;
  badge.textContent = LOG_STATE.unread > 99 ? '99+' : String(LOG_STATE.unread);
  badge.classList.toggle('zero', LOG_STATE.unread === 0);
  fab.classList.toggle('has-error', LOG_STATE.hasError);
  fab.classList.toggle('open', LOG_STATE.drawerOpen);
}

function openLogDrawer() {
  const drawer = $('log-drawer');
  if (!drawer) return;
  drawer.classList.add('open');
  LOG_STATE.drawerOpen = true;
  LOG_STATE.unread = 0;
  LOG_STATE.hasError = false;
  updateLogBadge();
  // scroll log to bottom
  const log = $('log');
  if (log) log.scrollTop = log.scrollHeight;
}
function closeLogDrawer() {
  const drawer = $('log-drawer');
  if (!drawer) return;
  drawer.classList.remove('open');
  LOG_STATE.drawerOpen = false;
  updateLogBadge();
}
function toggleLogDrawer() {
  LOG_STATE.drawerOpen ? closeLogDrawer() : openLogDrawer();
}

// ── helpers ─────────────────────────────────────────────────
function escapeHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, c =>
    ({ '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;' })[c]);
}
function copyText(t) {
  navigator.clipboard.writeText(t).then(
    () => addLog('ok', '已复制: ' + t.slice(0, 60) + (t.length > 60 ? '…' : '')),
    () => addLog('error', '复制失败（剪贴板权限？）')
  );
}
function formatNum(n) {
  if (n >= 10000) return (n / 10000).toFixed(1) + '万';
  if (n >= 1000)  return (n / 1000).toFixed(1)  + 'k';
  return String(n);
}
function pad3(n) {
  const s = String(n);
  return s.length >= 3 ? s : s.padStart(3, '0');
}
function setStat(id, val) {
  const el = $(id);
  if (!el) return;
  const next = (typeof val === 'number') ? pad3(val) : String(val);
  if (el.textContent === next) return;
  el.textContent = next;
  const box = el.closest('.hud-box');
  if (box) {
    box.classList.remove('tick');
    void box.offsetWidth;
    box.classList.add('tick');
  }
}

// ── NODES · parentage map (track ALL videos, render NOTHING) ─
// Used to resolve "this hit's nearest hit-ancestor" when drawing edges.
const NODES = {};
function recordNode(ev) {
  if (NODES[ev.bvid]) return;
  NODES[ev.bvid] = {
    bvid: ev.bvid,
    parent: ev.parent || null,
    parent_kw: ev.parent_kw || null,
    depth: ev.depth || 0,
    title: ev.title || '',
    author: ev.author || '',
  };
}
function findHitOrKwAncestor(bvid) {
  // walk up through (possibly miss) ancestors until we hit a HIT or land on a keyword root
  const start = NODES[bvid];
  if (!start) return null;
  if (start.parent && HITS[start.parent]) return { type: 'hit', id: start.parent };
  let cur = start.parent ? NODES[start.parent] : null;
  while (cur) {
    if (HITS[cur.bvid]) return { type: 'hit', id: cur.bvid };
    if (cur.parent_kw && !cur.parent) return { type: 'kw', id: cur.parent_kw };
    cur = cur.parent ? NODES[cur.parent] : null;
  }
  if (start.parent_kw) return { type: 'kw', id: start.parent_kw };
  return null;
}

// ── HITS_GRAPH · card-based tree/network of hits ────────────
const SVG_NS = 'http://www.w3.org/2000/svg';
const HITS = {};                 // bvid → full hit payload (for panel)
const HG = {
  container: null,
  canvas: null,
  edgeSvg: null,
  edgesGroup: null,
  cards: {},                     // bvid → { el, x, y, col, h }
  keywords: {},                  // kw   → { x, y, el }
  edges: [],                     // { fromKey, toBvid, el, tag }
  cardW: 200,
  cardH: 170,
  colGap: 250,
  rowGap: 198,
  padLeft: 220,
  padTop: 26,
  kwGap: 76,
  width: 1000,
  height: 520,
};

function clearHits() {
  for (const k of Object.keys(NODES)) delete NODES[k];
  for (const k of Object.keys(HITS)) delete HITS[k];
  HG.cards = {};
  HG.keywords = {};
  HG.edges = [];
  HG.canvas = null;
  HG.edgeSvg = null;
  HG.edgesGroup = null;
  HG.width = 1000;
  HG.height = 520;

  const wrap = $('hits-wrap');
  wrap.innerHTML = '<div class="hits-empty">— 待扫描 · NO MATCHES YET —</div>';
  HG.container = wrap;
  updateGraphMeta();
  hideTooltip();
  setStat('s-hits', 0);
}

function ensureCanvas() {
  if (HG.canvas) return HG.canvas;
  const wrap = $('hits-wrap');
  const empty = wrap.querySelector('.hits-empty');
  if (empty) empty.remove();

  const canvas = document.createElement('div');
  canvas.className = 'hits-canvas';
  canvas.style.width = HG.width + 'px';
  canvas.style.height = HG.height + 'px';

  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('class', 'hits-edges');
  svg.setAttribute('width', HG.width);
  svg.setAttribute('height', HG.height);
  HG.edgesGroup = document.createElementNS(SVG_NS, 'g');
  svg.appendChild(HG.edgesGroup);
  canvas.appendChild(svg);

  wrap.appendChild(canvas);
  HG.container = wrap;
  HG.canvas = canvas;
  HG.edgeSvg = svg;
  return canvas;
}

function resizeCanvas() {
  if (!HG.canvas) return;
  let maxRight = 0, maxBottom = 0;
  for (const k in HG.cards) {
    const c = HG.cards[k];
    maxRight  = Math.max(maxRight,  c.x + HG.cardW);
    maxBottom = Math.max(maxBottom, c.y + HG.cardH);
  }
  for (const kw in HG.keywords) {
    const k = HG.keywords[kw];
    maxBottom = Math.max(maxBottom, k.y + 30);
  }
  const w = Math.max(1000, maxRight + 60);
  const h = Math.max(520,  maxBottom + 50);
  HG.width = w; HG.height = h;
  HG.canvas.style.width = w + 'px';
  HG.canvas.style.height = h + 'px';
  HG.edgeSvg.setAttribute('width', w);
  HG.edgeSvg.setAttribute('height', h);
}

function updateGraphMeta() {
  const el = $('graph-meta');
  if (!el) return;
  const nKw = Object.keys(HG.keywords).length;
  const nHit = Object.keys(HG.cards).length;
  el.textContent = nHit ? `${nKw} 词 · ${nHit} 命中` : '';
}

function placeKeyword(kw) {
  if (HG.keywords[kw]) return HG.keywords[kw];
  ensureCanvas();
  const idx = Object.keys(HG.keywords).length;
  const y = HG.padTop + idx * HG.kwGap;
  const el = document.createElement('div');
  el.className = 'hits-kw-label';
  el.textContent = kw;
  el.style.left = '20px';
  el.style.top = y + 'px';
  HG.canvas.appendChild(el);
  const k = { x: 200, y: y + 16, el, kw };
  HG.keywords[kw] = k;
  resizeCanvas();
  return k;
}

function bezierPath(x1, y1, x2, y2) {
  const mx = (x1 + x2) / 2;
  return `M ${x1} ${y1} C ${mx} ${y1}, ${mx} ${y2}, ${x2} ${y2}`;
}

// Pick a y in column `col` that does NOT collide with already-placed cards,
// preferring a y near `preferredY` (parent's y).
function findFreeY(col, preferredY) {
  const occupied = Object.values(HG.cards)
    .filter(c => c.col === col)
    .map(c => c.y)
    .sort((a, b) => a - b);
  const minGap = HG.cardH + 16;
  let y = Math.max(HG.padTop, preferredY);
  // try preferred first; if collides, step DOWN
  const collides = ty => occupied.some(oy => Math.abs(oy - ty) < minGap);
  while (collides(y)) y += minGap;
  return y;
}

function addHit(h) {
  HITS[h.bvid] = h;
  ensureCanvas();
  if (HG.cards[h.bvid]) return;

  const n = NODES[h.bvid];
  const depth = n ? n.depth : 0;
  const col = depth;

  // resolve graph parent (nearest hit ancestor or keyword)
  const parentRef = findHitOrKwAncestor(h.bvid);
  let preferredY = HG.padTop;
  if (parentRef) {
    if (parentRef.type === 'hit') {
      const pc = HG.cards[parentRef.id];
      if (pc) preferredY = pc.y;
    } else {
      const kw = placeKeyword(parentRef.id);
      preferredY = kw.y - HG.cardH / 2 + 16;
    }
  }
  const y = findFreeY(col, preferredY);
  const x = HG.padLeft + col * HG.colGap;

  const tag = h.tag || '?';
  const card = document.createElement('div');
  card.className = 'hits-card';
  card.dataset.bvid = h.bvid;
  card.style.left = x + 'px';
  card.style.top  = y + 'px';

  const thumb = h.pic
    ? `<img class="hc-thumb" src="${escapeHtml(h.pic)}" referrerpolicy="no-referrer" alt="">`
    : `<div class="hc-thumb-fallback">NO·COVER</div>`;

  card.innerHTML = `
    ${thumb}
    <div class="hc-depth">D·${depth}</div>
    ${h.reconsidered ? '<div class="hc-rescue">⚖ 复议</div>' : ''}
    <div class="hc-stamp" data-tag="${escapeHtml(tag)}">${escapeHtml(tag)}</div>
    <div class="hc-score">${escapeHtml(String(h.score ?? '?'))}/10</div>
    <div class="hc-meta">
      <div class="hc-title">${escapeHtml(h.title)}</div>
      <div class="hc-author">@${escapeHtml(h.author)}</div>
    </div>`;

  card.addEventListener('mouseenter', e => showHitTooltip(h, e));
  card.addEventListener('mousemove',  e => moveTooltip(e));
  card.addEventListener('mouseleave', hideTooltip);
  card.addEventListener('click', () => { hideTooltip(); openPanel(h.bvid); });

  HG.canvas.appendChild(card);
  HG.cards[h.bvid] = { el: card, x, y, col, h };

  // edge
  let fromPt = null;
  if (parentRef) {
    if (parentRef.type === 'hit') {
      const pc = HG.cards[parentRef.id];
      if (pc) fromPt = { x: pc.x + HG.cardW, y: pc.y + HG.cardH / 2 };
    } else {
      const kw = HG.keywords[parentRef.id];
      if (kw) {
        const kwRect = kw.el.getBoundingClientRect();
        fromPt = { x: 20 + kwRect.width, y: kw.y };
      }
    }
  }
  if (fromPt) {
    const toPt = { x: x, y: y + HG.cardH / 2 };
    const path = document.createElementNS(SVG_NS, 'path');
    path.setAttribute('class', 'hits-edge');
    if (['猎奇','抽象','烂梗'].includes(tag)) path.setAttribute('data-tag', tag);
    path.setAttribute('d', bezierPath(fromPt.x, fromPt.y, toPt.x, toPt.y));
    HG.edgesGroup.appendChild(path);
    HG.edges.push({ from: fromPt, to: toPt, el: path, tag });
  }

  resizeCanvas();
  updateGraphMeta();
}

// ── tooltip ─────────────────────────────────────────────────
function showHitTooltip(h, e) {
  const tip = $('graph-tooltip');
  if (!tip) return;
  const sigs = h.signals || {};
  const th = sigs.trigger_hits || {};
  const tag = h.tag || '?';
  const atEx = (sigs.at_examples || []).slice(0, 3);
  const hot = (h.top_comments || []).slice(0, 4);

  const ratio = sigs.at_ratio || 0;
  const atUniq = sigs.at_uniq_count || 0;
  const ratioCls = ratio >= 0.3 ? 'hot' : '';
  const renderChips = `
    <span class="tt-chip">热评 <strong>${sigs.n_hot || 0}</strong></span>
    <span class="tt-chip">最新 <strong>${sigs.n_latest || 0}</strong></span>
    <span class="tt-chip ${ratioCls}">@ 比例 <strong>${(ratio*100).toFixed(0)}%</strong></span>
    <span class="tt-chip ${ratioCls}">@ 条数 <strong>${atUniq}</strong></span>
    <span class="tt-chip">@ 总数 <strong>${sigs.at_count || 0}</strong></span>
    <span class="tt-chip ${(th['猎奇']||0) >= 3 ? 'hot' : ''}">猎奇 <strong>${th['猎奇']||0}</strong></span>
    <span class="tt-chip ${(th['抽象']||0) >= 3 ? 'hot' : ''}">抽象 <strong>${th['抽象']||0}</strong></span>
    <span class="tt-chip ${(th['烂梗']||0) >= 3 ? 'hot' : ''}">烂梗 <strong>${th['烂梗']||0}</strong></span>`;

  const descSnippet = h.desc ? `
    <div class="tt-section-title">简介</div>
    <div class="tt-reason" style="font-size:11px">${escapeHtml(String(h.desc).slice(0, 140))}${h.desc.length > 140 ? '…' : ''}</div>` : '';

  const atSec = atEx.length ? `
    <div class="tt-section-title">最新 @ 示例（已过滤 bot/名人）</div>
    <div class="tt-comments">
      ${atEx.map(c => `<div class="tt-cm at">· ${escapeHtml(c.slice(0, 80))}${c.length > 80 ? '…' : ''}</div>`).join('')}
    </div>` : '';
  const blocked = sigs.at_blocked || [];
  const blockedSec = blocked.length ? `
    <div class="tt-section-title">已过滤 @ 名单</div>
    <div class="tt-chips">
      ${blocked.slice(0, 6).map(b =>
        `<span class="tt-chip" title="${escapeHtml(b.kind)}">${escapeHtml(b.name)} ×${b.count}</span>`
      ).join('')}
    </div>` : '';

  const hotSec = hot.length ? `
    <div class="tt-section-title">热评预览</div>
    <div class="tt-comments">
      ${hot.map(c => `<div class="tt-cm">· ${escapeHtml(c.slice(0, 70))}${c.length > 70 ? '…' : ''}</div>`).join('')}
    </div>` : '';

  tip.innerHTML = `
    <div class="tt-title">${escapeHtml(h.title)}</div>
    <div class="tt-meta">
      <span class="author">@${escapeHtml(h.author)}</span> ·
      <span class="bv">${escapeHtml(h.bvid)}</span>
      ${h.duration ? ' · ' + escapeHtml(h.duration) : ''}
      ${h.play    ? ' · ▶ ' + formatNum(h.play) : ''}
      ${h.danmaku ? ' · 弹 ' + formatNum(h.danmaku) : ''}
    </div>
    <div class="tt-verdict" data-tag="${escapeHtml(tag)}">★ ${escapeHtml(tag)} · ${escapeHtml(String(h.score ?? '?'))}/10</div>
    ${h.reason ? `<div class="tt-section-title">判定理由</div><div class="tt-reason">${escapeHtml(h.reason)}</div>` : ''}
    <div class="tt-section-title">评论信号</div>
    <div class="tt-chips">${renderChips}</div>
    ${atSec}
    ${blockedSec}
    ${hotSec}
    ${descSnippet}
    <div class="tt-hint">点击 → 打开浮动面板</div>`;
  tip.style.display = 'block';
  if (e) moveTooltip(e);
}

function moveTooltip(e) {
  const tip = $('graph-tooltip');
  if (!tip || tip.style.display === 'none') return;
  const margin = 14;
  let x = e.clientX + margin;
  let y = e.clientY + margin;
  const tw = tip.offsetWidth, th = tip.offsetHeight;
  if (x + tw > window.innerWidth  - 8) x = e.clientX - tw - margin;
  if (y + th > window.innerHeight - 8) y = e.clientY - th - margin;
  tip.style.left = Math.max(8, x) + 'px';
  tip.style.top  = Math.max(8, y) + 'px';
}
function hideTooltip() {
  const tip = $('graph-tooltip');
  if (tip) tip.style.display = 'none';
}

// ── FLOATING PANEL / 可拖拽详情窗 ───────────────────────────
const PANELS = { open: {}, zSeq: 200, offsetSeq: 0 };

function openPanel(bvid) {
  const h = HITS[bvid];
  if (!h) return;
  if (PANELS.open[bvid]) { focusPanel(bvid); return; }

  const root = $('panels-root');
  const tag = h.tag || '?';
  const sigs = h.signals || {};
  const th = sigs.trigger_hits || {};
  const comments = h.top_comments || [];

  const p = document.createElement('div');
  p.className = 'float-panel';
  p.dataset.bvid = bvid;

  // initial offset cascade
  const i = PANELS.offsetSeq++ % 8;
  const left = Math.max(20, window.innerWidth  - 540 - i * 28);
  const top  = Math.max(20, 80 + i * 28);
  p.style.left = left + 'px';
  p.style.top  = top + 'px';
  p.style.zIndex = ++PANELS.zSeq;

  // render comments with @ highlight
  const renderComments = () => comments.map((c, idx) => {
    const hasAt = /@\S+/.test(c);
    return `<div class="cm ${hasAt ? 'at-hot' : ''}"><span class="cm-i">${String(idx+1).padStart(2,'0')}</span>${escapeHtml(c)}</div>`;
  }).join('') || '<div class="cm" style="color:var(--muted)">（无评论样本）</div>';

  const renderTriggerChips = () => {
    const cats = ['猎奇', '抽象', '烂梗'];
    return cats.map(cat => {
      const n = th[cat] || 0;
      return `<span class="fp-chip ${n >= 3 ? 'hot' : ''}">${cat} <strong>${n}</strong></span>`;
    }).join('');
  };

  p.innerHTML = `
    <div class="fp-titlebar">
      <span class="fp-no">CASE·${escapeHtml(bvid)}</span>
      <span class="fp-title">${escapeHtml(h.title)}</span>
      <button class="fp-btn fp-min" type="button" title="最小化">_</button>
      <button class="fp-btn fp-close" type="button" title="关闭">×</button>
    </div>
    <div class="fp-body">
      ${h.pic ? `<img class="fp-cover" src="${escapeHtml(h.pic)}" referrerpolicy="no-referrer" alt="">` : ''}

      <div class="fp-stamps">
        <div class="fp-stamp" data-tag="${escapeHtml(tag)}">${escapeHtml(tag)}</div>
        <div class="fp-stamp score">${escapeHtml(String(h.score ?? '?'))} / 10</div>
      </div>

      <div class="fp-section">
        <div class="fp-section-title">元信息 META</div>
        <div class="fp-meta">
          <a class="bv" href="${escapeHtml(h.url)}" target="_blank" rel="noopener">${escapeHtml(bvid)}</a> ·
          <span class="author">@${escapeHtml(h.author)}</span>
          ${h.duration ? ' · ' + escapeHtml(h.duration) : ''}
          <br>
          ${h.play ? '▶ ' + formatNum(h.play) : ''}
          ${h.danmaku ? ' · 弹 ' + formatNum(h.danmaku) : ''}
        </div>
      </div>

      <div class="fp-section">
        <div class="fp-section-title">DeepSeek 判定</div>
        <div class="fp-reason">${escapeHtml(h.reason || '(无说明)')}</div>
      </div>

      <div class="fp-section">
        <div class="fp-section-title">评论信号 ${h.reconsidered ? '· <span style="color:var(--cyan)">⚖ 复议通过</span>' : ''}</div>
        <div class="fp-chips">
          <span class="fp-chip">热评 <strong>${sigs.n_hot || 0}</strong></span>
          <span class="fp-chip">最新 <strong>${sigs.n_latest || 0}</strong></span>
          <span class="fp-chip ${(sigs.at_ratio||0) >= 0.3 ? 'hot' : ''}">@ 比例 <strong>${((sigs.at_ratio||0)*100).toFixed(0)}%</strong></span>
          <span class="fp-chip ${(sigs.at_uniq_count||0) >= 5 ? 'hot' : ''}">@ 条数 <strong>${sigs.at_uniq_count || 0}/${sigs.n_latest||0}</strong></span>
          <span class="fp-chip">@ 总数 <strong>${sigs.at_count || 0}</strong></span>
          ${renderTriggerChips()}
        </div>
      </div>

      ${(sigs.at_examples && sigs.at_examples.length) ? `
      <div class="fp-section">
        <div class="fp-section-title">最新 @ 示例 · 真朋友 (按时间)</div>
        <div class="fp-comments">
          ${sigs.at_examples.map((c, i) => `<div class="cm at-hot"><span class="cm-i">${String(i+1).padStart(2,'0')}</span>${escapeHtml(c)}</div>`).join('')}
        </div>
      </div>` : ''}

      ${(sigs.at_blocked && sigs.at_blocked.length) ? `
      <div class="fp-section">
        <div class="fp-section-title">已过滤 @ 名单 (bot · 名人)</div>
        <div class="fp-chips">
          ${sigs.at_blocked.map(b =>
            `<span class="fp-chip" title="${escapeHtml(b.kind)}">${escapeHtml(b.name)} <strong>×${b.count}</strong></span>`
          ).join('')}
        </div>
      </div>` : ''}

      <div class="fp-section">
        <div class="fp-section-title">热评 TOP COMMENTS · 按点赞 (${comments.length})</div>
        <div class="fp-comments">${renderComments()}</div>
      </div>

      <div class="fp-section">
        <div class="fp-section-title">建议评论 (可编辑)</div>
        <textarea class="fp-comment-edit" rows="2">${escapeHtml(h.suggested_comment || '')}</textarea>
        <div class="fp-actions">
          <button class="action-btn fp-copy" type="button">📋 复制评论</button>
          <a class="action-btn" href="${escapeHtml(h.url)}" target="_blank" rel="noopener" style="text-decoration:none">🔗 打开 B站</a>
          <span class="fp-copy-status"></span>
        </div>
      </div>
    </div>`;

  root.appendChild(p);
  PANELS.open[bvid] = { el: p, h };

  // events
  makePanelDraggable(p);
  p.addEventListener('mousedown', () => focusPanel(bvid));
  p.querySelector('.fp-close').addEventListener('click', e => {
    e.stopPropagation(); closePanel(bvid);
  });
  p.querySelector('.fp-min').addEventListener('click', e => {
    e.stopPropagation(); minimizePanel(bvid);
  });
  const ta = p.querySelector('.fp-comment-edit');
  p.querySelector('.fp-copy').addEventListener('click', () => {
    copyText(ta.value);
    const st = p.querySelector('.fp-copy-status');
    st.textContent = '✓ 已复制';
    st.style.color = 'var(--lime)';
  });
}

function focusPanel(bvid) {
  const p = PANELS.open[bvid];
  if (!p) return;
  p.el.style.zIndex = ++PANELS.zSeq;
  if (p.el.classList.contains('min')) p.el.classList.remove('min');
  removeDockItem(bvid);
}

function closePanel(bvid) {
  const p = PANELS.open[bvid];
  if (!p) return;
  p.el.remove();
  delete PANELS.open[bvid];
  removeDockItem(bvid);
}

function minimizePanel(bvid) {
  const p = PANELS.open[bvid];
  if (!p) return;
  p.el.classList.add('min');
  addDockItem(bvid, p.h.title);
}

function addDockItem(bvid, title) {
  const dock = $('panels-dock');
  if (!dock) return;
  if (dock.querySelector(`[data-bvid="${bvid}"]`)) return;
  const item = document.createElement('div');
  item.className = 'dock-item';
  item.dataset.bvid = bvid;
  item.textContent = title;
  item.title = title;
  item.addEventListener('click', () => focusPanel(bvid));
  dock.appendChild(item);
}

function removeDockItem(bvid) {
  const dock = $('panels-dock');
  if (!dock) return;
  const item = dock.querySelector(`[data-bvid="${bvid}"]`);
  if (item) item.remove();
}

function makePanelDraggable(panel) {
  const bar = panel.querySelector('.fp-titlebar');
  let sx, sy, ol, ot, dragging = false;
  function down(e) {
    if (e.target.classList.contains('fp-btn')) return;
    e.preventDefault();
    dragging = true;
    panel.classList.add('dragging');
    bar.classList.add('dragging');
    const r = panel.getBoundingClientRect();
    ol = r.left; ot = r.top;
    sx = e.clientX; sy = e.clientY;
    document.addEventListener('mousemove', move);
    document.addEventListener('mouseup', up);
  }
  function move(e) {
    if (!dragging) return;
    const dx = e.clientX - sx;
    const dy = e.clientY - sy;
    const nl = Math.max(-100, Math.min(window.innerWidth - 60,  ol + dx));
    const nt = Math.max(0,    Math.min(window.innerHeight - 40, ot + dy));
    panel.style.left = nl + 'px';
    panel.style.top  = nt + 'px';
  }
  function up() {
    dragging = false;
    panel.classList.remove('dragging');
    bar.classList.remove('dragging');
    document.removeEventListener('mousemove', move);
    document.removeEventListener('mouseup', up);
  }
  bar.addEventListener('mousedown', down);
}

// ── scan task ───────────────────────────────────────────────
let currentTaskId = null;
let pollTimer = null;
let pollCursor = 0;

async function startScan() {
  const keywords = $('keywords').value.split('\n').map(s => s.trim()).filter(Boolean);
  if (keywords.length === 0) { alert('请填写至少一个种子关键词'); return; }
  const payload = {
    keywords,
    keyword_mode:      $('keyword_mode').value || 'and',
    search_order:      $('search_order').value || 'totalrank',
    search_pages:      parseInt($('search_pages').value) || 1,
    skip_visited:      $('skip_visited').checked,
    dfs_on_hit:        $('dfs_on_hit') ? $('dfs_on_hit').checked : true,
    max_videos:        parseInt($('max_videos').value) || 30,
    max_depth:         parseInt($('max_depth').value) || 3,
    related_per_video: parseInt($('related_per_video').value) || 8,
    search_per_keyword:parseInt($('search_per_keyword').value) || 10,
  };
  clearLog();
  clearHits();
  for (const bvid of Object.keys(PANELS.open)) closePanel(bvid);
  setStat('s-processed', 0);
  setStat('s-queued', 0);
  setStat('s-hits', 0);
  setStat('s-total', payload.max_videos);
  $('btn-scan').disabled = true;
  addLog('info', '> 提交扫描任务 / SUBMITTING…');

  try {
    const r = await fetch('api/scan', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    if (!r.ok) {
      addLog('error', '提交失败 HTTP ' + r.status);
      $('btn-scan').disabled = false; return;
    }
    const j = await r.json();
    currentTaskId = j.task_id;
    addLog('ok', '> 任务启动 task=' + currentTaskId + ' · POLLING');
    pollScan();
  } catch (e) {
    addLog('error', '请求失败: ' + e.message);
    $('btn-scan').disabled = false;
  }
}

async function pollScan() {
  if (!currentTaskId) return;
  try {
    const r = await fetch(`api/scan/${currentTaskId}?since=${pollCursor}`);
    if (!r.ok) { addLog('error', '轮询失败 HTTP ' + r.status); stopPolling(); return; }
    const j = await r.json();
    for (const e of j.events) handleEvent(e);
    pollCursor = j.next;
    if (j.done) { addLog('ok', '> 任务完成 / DONE'); stopPolling(); }
    else pollTimer = setTimeout(pollScan, 800);
  } catch (e) {
    addLog('error', '轮询异常: ' + e.message);
    stopPolling();
  }
}

function stopPolling() {
  if (pollTimer) { clearTimeout(pollTimer); pollTimer = null; }
  currentTaskId = null;
  pollCursor = 0;
  $('btn-scan').disabled = false;
}

function handleEvent(d) {
  if (d.type === 'log') {
    addLog(d.level || 'info', d.message);
  } else if (d.type === 'progress') {
    setStat('s-processed', d.processed);
    setStat('s-queued', d.queued);
    setStat('s-hits', d.hits);
  } else if (d.type === 'node') {
    recordNode(d);
  } else if (d.type === 'processing') {
    // no-op (parentage already tracked via 'node')
  } else if (d.type === 'verdict') {
    // no-op for misses; hits are rendered when 'hit' event arrives
  } else if (d.type === 'hit') {
    addHit(d);
    const cur = parseInt(String($('s-hits').textContent).replace(/^0+/, '') || '0', 10) || 0;
    setStat('s-hits', cur + 1);
  } else if (d.type === 'done') {
    addLog('ok', `✓ 完成 · 处理 ${d.processed} / 命中 ${d.hits}`);
  } else if (d.type === 'error') {
    addLog('error', d.message);
  }
}

async function stopScan() {
  if (!currentTaskId) { addLog('info', '当前没有运行中的任务'); return; }
  if (!confirm('停止当前扫描？')) return;
  try {
    await fetch(`api/scan/${currentTaskId}/cancel`, { method: 'POST' });
    addLog('info', '> 取消请求已发送');
  } catch (e) {
    addLog('error', '取消失败: ' + e.message);
  }
}

// ── presets ─────────────────────────────────────────────────
const KEYWORD_PRESETS = {
  lieqi: [
    "猎奇", "诡异", "都市怪谈", "深夜恐怖", "禁忌", "细思极恐",
    "灵异事件", "未解之谜", "民间怪事", "奇葩", "重口味"
  ],
  chouxiang: [
    "抽象", "giao", "奥利给", "刘华强", "老八秘制小汉堡", "药水哥",
    "原批", "典中典", "鬼畜", "电棍", "抽象老哥", "孝子", "急了急了"
  ],
  langeng: [
    "栓Q", "退退退", "芭比Q了", "yyds", "绝绝子", "你这背景太假了",
    "尊嘟假嘟", "原来你也玩原神", "芜湖起飞", "那咋了",
    "我真的会谢", "破防了", "孩子已经长大了"
  ],
};

function applyPreset(preset) {
  const ta = $('keywords');
  if (preset === 'clear') { ta.value = ''; return; }
  let words = [];
  if (preset === 'all') {
    words = [...KEYWORD_PRESETS.lieqi, ...KEYWORD_PRESETS.chouxiang, ...KEYWORD_PRESETS.langeng];
  } else if (KEYWORD_PRESETS[preset]) {
    words = KEYWORD_PRESETS[preset];
  }
  const existing = ta.value.split('\n').map(s => s.trim()).filter(Boolean);
  ta.value = Array.from(new Set([...existing, ...words])).join('\n');
}

// ── bindings ────────────────────────────────────────────────
document.addEventListener('DOMContentLoaded', () => {
  $('tab-scan').addEventListener('click', () => showTab('scan'));
  $('tab-config').addEventListener('click', () => showTab('config'));
  $('btn-scan').addEventListener('click', startScan);
  $('btn-stop').addEventListener('click', stopScan);
  $('btn-clear-hits').addEventListener('click', clearHits);
  $('btn-save-config').addEventListener('click', saveConfig);

  // sidebar toggle
  const sideToggle = $('sidebar-toggle');
  if (sideToggle) sideToggle.addEventListener('click', () => {
    $('sidebar').classList.toggle('collapsed');
  });

  // log drawer
  const fab = $('log-fab');
  if (fab) fab.addEventListener('click', toggleLogDrawer);
  const logClose = $('log-drawer-close');
  if (logClose) logClose.addEventListener('click', closeLogDrawer);
  const logClear = $('log-drawer-clear');
  if (logClear) logClear.addEventListener('click', () => {
    clearLog();
    LOG_STATE.unread = 0;
    updateLogBadge();
  });
  document.querySelectorAll('[data-preset]').forEach(btn => {
    btn.addEventListener('click', () => applyPreset(btn.getAttribute('data-preset')));
  });
  const btnReset = $('btn-reset-visited');
  if (btnReset) btnReset.addEventListener('click', async () => {
    if (!confirm('确定清空已访问历史？下次会从头开始爬。')) return;
    try {
      const r = await fetch('api/state/reset', { method: 'POST' });
      const j = await r.json();
      addLog('ok', '> 已清空 ' + (j.cleared || 0) + ' 条历史');
    } catch (e) { addLog('error', '清空失败: ' + e.message); }
  });
  setStat('s-processed', 0);
  setStat('s-queued', 0);
  setStat('s-hits', 0);
  console.log('[ShitSeeker v3.1] UI loaded', new Date().toISOString());
});
