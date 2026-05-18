"use strict";

const $ = id => document.getElementById(id);
const SVG_NS = 'http://www.w3.org/2000/svg';

// ── tabs ────────────────────────────────────────────────────
function showTab(name) {
  document.querySelectorAll('.panel').forEach(p => p.classList.remove('active'));
  document.querySelectorAll('.tab-btn').forEach(b => b.classList.remove('active'));
  $('panel-' + name).classList.add('active');
  $('tab-' + name).classList.add('active');
  if (name === 'config')  loadConfig();
  if (name === 'history') loadHistory();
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
    addLog('ok', '> 拾屎装备已就位 / GEAR LOADED');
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
      status.textContent = '✓ 装备入屎库 · SAVED';
      status.style.color = 'var(--lime)';
      ['bili_SESSDATA','bili_jct','bili_buvid3','ds_api_key'].forEach(id => { $(id).value = ''; });
      loadConfig();
    }
  } catch (e) {
    status.textContent = '✗ 保存失败: ' + e.message;
    status.style.color = 'var(--orange)';
  }
}

// ── helpers ─────────────────────────────────────────────────
function escapeHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, c =>
    ({ '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;' })[c]);
}
function copyText(t) {
  navigator.clipboard.writeText(t).then(
    () => addLog('ok', '抄好了: ' + t.slice(0, 60) + (t.length > 60 ? '…' : '')),
    () => addLog('error', '抄不了（剪贴板权限？）')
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
  if (!LOG_STATE.drawerOpen) {
    LOG_STATE.unread++;
    if (level === 'error') { LOG_STATE.hasError = true; openLogDrawer(); return; }
    updateLogBadge();
  }
}
function clearLog() { $('log').innerHTML = ''; }
function updateLogBadge() {
  const badge = $('log-badge'), fab = $('log-fab');
  if (!badge || !fab) return;
  badge.textContent = LOG_STATE.unread > 99 ? '99+' : String(LOG_STATE.unread);
  badge.classList.toggle('zero', LOG_STATE.unread === 0);
  fab.classList.toggle('has-error', LOG_STATE.hasError);
  fab.classList.toggle('open', LOG_STATE.drawerOpen);
}
function openLogDrawer() {
  const drawer = $('log-drawer'); if (!drawer) return;
  drawer.classList.add('open');
  LOG_STATE.drawerOpen = true; LOG_STATE.unread = 0; LOG_STATE.hasError = false;
  updateLogBadge();
  const log = $('log'); if (log) log.scrollTop = log.scrollHeight;
}
function closeLogDrawer() {
  const d = $('log-drawer'); if (!d) return;
  d.classList.remove('open'); LOG_STATE.drawerOpen = false; updateLogBadge();
}
function toggleLogDrawer() { LOG_STATE.drawerOpen ? closeLogDrawer() : openLogDrawer(); }

// ── HITS (全局 payload 库，被多个图谱、播放器、浮窗共用)──────
const HITS = {};   // bvid → 完整 hit payload

// ── GRAPH 工厂 ──────────────────────────────────────────────
function makeGraph(wrapEl, metaEl, emptyText) {
  const s = {
    container: wrapEl,
    metaEl,
    emptyText: emptyText || '— 待扫描 ·  NO MATCHES YET —',
    canvas: null,
    edgeSvg: null,
    edgesGroup: null,
    nodes: {},      // bvid → { parent, parent_kw, depth, title, author }
    cards: {},      // bvid → { el, x, y, col, h }
    keywords: {},   // kw → { x, y, el }
    edges: [],
    // layout
    cardW: 200, cardH: 170, colGap: 250, rowGap: 198,
    padLeft: 220, padTop: 26, kwGap: 76,
    width: 1000, height: 520,
  };

  function setEmpty() {
    s.container.innerHTML = `<div class="hits-empty">${escapeHtml(s.emptyText)}</div>`;
    s.canvas = null; s.edgeSvg = null; s.edgesGroup = null;
  }

  function clear() {
    s.nodes = {}; s.cards = {}; s.keywords = {}; s.edges = [];
    s.width = 1000; s.height = 520;
    setEmpty();
    updateMeta();
  }

  function ensureCanvas() {
    if (s.canvas) return s.canvas;
    const empty = s.container.querySelector('.hits-empty');
    if (empty) empty.remove();
    const canvas = document.createElement('div');
    canvas.className = 'hits-canvas';
    canvas.style.width = s.width + 'px';
    canvas.style.height = s.height + 'px';
    const svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('class', 'hits-edges');
    svg.setAttribute('width', s.width); svg.setAttribute('height', s.height);
    s.edgesGroup = document.createElementNS(SVG_NS, 'g');
    svg.appendChild(s.edgesGroup);
    canvas.appendChild(svg);
    s.container.appendChild(canvas);
    s.canvas = canvas; s.edgeSvg = svg;
    return canvas;
  }

  function resizeCanvas() {
    if (!s.canvas) return;
    let mR = 0, mB = 0;
    for (const k in s.cards) {
      const c = s.cards[k];
      mR = Math.max(mR, c.x + s.cardW);
      mB = Math.max(mB, c.y + s.cardH);
    }
    for (const kw in s.keywords) mB = Math.max(mB, s.keywords[kw].y + 30);
    const w = Math.max(1000, mR + 60), h = Math.max(520, mB + 50);
    s.width = w; s.height = h;
    s.canvas.style.width = w + 'px'; s.canvas.style.height = h + 'px';
    s.edgeSvg.setAttribute('width', w); s.edgeSvg.setAttribute('height', h);
  }

  function updateMeta() {
    if (!s.metaEl) return;
    const nKw = Object.keys(s.keywords).length;
    const nHit = Object.keys(s.cards).length;
    s.metaEl.textContent = nHit ? `${nKw} 道屎脉 · ${nHit} 坨真屎` : '';
  }

  function recordNode(ev) {
    if (s.nodes[ev.bvid]) return;
    s.nodes[ev.bvid] = {
      bvid: ev.bvid,
      parent: ev.parent || null,
      parent_kw: ev.parent_kw || null,
      depth: ev.depth || 0,
      title: ev.title || '',
      author: ev.author || '',
    };
  }

  function findAncestor(bvid) {
    const start = s.nodes[bvid];
    if (!start) return null;
    if (start.parent && s.cards[start.parent]) return { type: 'hit', id: start.parent };
    let cur = start.parent ? s.nodes[start.parent] : null;
    while (cur) {
      if (s.cards[cur.bvid]) return { type: 'hit', id: cur.bvid };
      if (cur.parent_kw && !cur.parent) return { type: 'kw', id: cur.parent_kw };
      cur = cur.parent ? s.nodes[cur.parent] : null;
    }
    if (start.parent_kw) return { type: 'kw', id: start.parent_kw };
    return null;
  }

  function placeKeyword(kw) {
    if (s.keywords[kw]) return s.keywords[kw];
    ensureCanvas();
    const idx = Object.keys(s.keywords).length;
    const y = s.padTop + idx * s.kwGap;
    const el = document.createElement('div');
    el.className = 'hits-kw-label';
    el.textContent = kw;
    el.style.left = '20px'; el.style.top = y + 'px';
    s.canvas.appendChild(el);
    const k = { x: 200, y: y + 16, el, kw };
    s.keywords[kw] = k;
    resizeCanvas();
    return k;
  }

  function bezier(x1, y1, x2, y2) {
    const mx = (x1 + x2) / 2;
    return `M ${x1} ${y1} C ${mx} ${y1}, ${mx} ${y2}, ${x2} ${y2}`;
  }

  function findFreeY(col, preferredY) {
    const occupied = Object.values(s.cards).filter(c => c.col === col).map(c => c.y);
    const minGap = s.cardH + 16;
    let y = Math.max(s.padTop, preferredY);
    while (occupied.some(oy => Math.abs(oy - y) < minGap)) y += minGap;
    return y;
  }

  function addHit(h) {
    HITS[h.bvid] = h;
    ensureCanvas();
    if (s.cards[h.bvid]) return;

    const n = s.nodes[h.bvid];
    const depth = n ? n.depth : (h.depth || 0);
    const col = depth;
    const anc = findAncestor(h.bvid);
    let preferredY = s.padTop;
    if (anc) {
      if (anc.type === 'hit') {
        const pc = s.cards[anc.id]; if (pc) preferredY = pc.y;
      } else {
        const kw = placeKeyword(anc.id); preferredY = kw.y - s.cardH / 2 + 16;
      }
    }
    const y = findFreeY(col, preferredY);
    const x = s.padLeft + col * s.colGap;
    const tag = h.tag || '?';
    const card = document.createElement('div');
    card.className = 'hits-card';
    card.dataset.bvid = h.bvid;
    card.style.left = x + 'px'; card.style.top = y + 'px';
    const thumb = h.pic
      ? `<img class="hc-thumb" src="${escapeHtml(h.pic)}" referrerpolicy="no-referrer" alt="">`
      : `<div class="hc-thumb-fallback">NO·COVER</div>`;
    card.innerHTML = `
      ${thumb}
      <div class="hc-depth">D·${depth}</div>
      ${h.reconsidered ? '<div class="hc-rescue">⚖ 二验</div>' : ''}
      <div class="hc-stamp" data-tag="${escapeHtml(tag)}">${escapeHtml(tag)}</div>
      <div class="hc-score">${escapeHtml(String(h.score ?? '?'))}/10</div>
      <div class="hc-meta">
        <div class="hc-title">${escapeHtml(h.title)}</div>
        <div class="hc-author">@${escapeHtml(h.author)}</div>
      </div>`;
    card.addEventListener('mouseenter', e => showHitTooltip(h, e));
    card.addEventListener('mousemove',  e => moveTooltip(e));
    card.addEventListener('mouseleave', hideTooltip);
    card.addEventListener('click', e => {
      if (e.button !== 0) return;
      hideTooltip();
      openPanel(h.bvid);
    });
    card.addEventListener('contextmenu', e => {
      e.preventDefault();
      showCtxMenu(e, h);
    });
    s.canvas.appendChild(card);
    s.cards[h.bvid] = { el: card, x, y, col, h };

    let from = null;
    if (anc) {
      if (anc.type === 'hit') {
        const pc = s.cards[anc.id];
        if (pc) from = { x: pc.x + s.cardW, y: pc.y + s.cardH / 2 };
      } else {
        const kw = s.keywords[anc.id];
        if (kw) from = { x: 20 + kw.el.getBoundingClientRect().width, y: kw.y };
      }
    }
    if (from) {
      const to = { x: x, y: y + s.cardH / 2 };
      const path = document.createElementNS(SVG_NS, 'path');
      path.setAttribute('class', 'hits-edge');
      if (['猎奇','抽象','烂梗'].includes(tag)) path.setAttribute('data-tag', tag);
      path.setAttribute('d', bezier(from.x, from.y, to.x, to.y));
      s.edgesGroup.appendChild(path);
      s.edges.push({ from, to, el: path, tag });
    }
    resizeCanvas();
    updateMeta();
  }

  enablePan(s.container);
  setEmpty();
  return { state: s, clear, recordNode, addHit };
}

// ── 拖拽 pan ────────────────────────────────────────────────
function enablePan(container) {
  let dragging = false, sx, sy, sl, st;
  container.addEventListener('mousedown', e => {
    if (e.button !== 0) return;
    // 落在卡片/关键词标签/svg 边上则不平移（让原 click 生效）
    if (e.target.closest('.hits-card, .hits-kw-label, .hits-edges *')) return;
    dragging = true;
    sx = e.clientX; sy = e.clientY;
    sl = container.scrollLeft; st = container.scrollTop;
    container.classList.add('panning');
    hideTooltip();
    e.preventDefault();
  });
  window.addEventListener('mousemove', e => {
    if (!dragging) return;
    container.scrollLeft = sl - (e.clientX - sx);
    container.scrollTop  = st - (e.clientY - sy);
  });
  window.addEventListener('mouseup', () => {
    if (!dragging) return;
    dragging = false;
    container.classList.remove('panning');
  });
}

// ── 双图谱实例 ──────────────────────────────────────────────
let SCAN = null, HISTORY_GRAPH = null;

// ── tooltip (跨图谱共享) ────────────────────────────────────
function showHitTooltip(h, e) {
  const tip = $('graph-tooltip'); if (!tip) return;
  const sigs = h.signals || {}; const th = sigs.trigger_hits || {};
  const tag = h.tag || '?';
  const atEx = (sigs.at_examples || []).slice(0, 3);
  const hot = (h.top_comments || []).slice(0, 4);
  const ratio = sigs.at_ratio || 0;
  const ratioCls = ratio >= 0.3 ? 'hot' : '';
  const chips = `
    <span class="tt-chip">高赞 <strong>${sigs.n_hot || 0}</strong></span>
    <span class="tt-chip">新晋 <strong>${sigs.n_latest || 0}</strong></span>
    <span class="tt-chip ${ratioCls}">@召集率 <strong>${(ratio*100).toFixed(0)}%</strong></span>
    <span class="tt-chip ${ratioCls}">召集条 <strong>${sigs.at_uniq_count || 0}</strong></span>
    <span class="tt-chip">总@ <strong>${sigs.at_count || 0}</strong></span>
    <span class="tt-chip ${(th['猎奇']||0) >= 3 ? 'hot' : ''}">猎奇 <strong>${th['猎奇']||0}</strong></span>
    <span class="tt-chip ${(th['抽象']||0) >= 3 ? 'hot' : ''}">抽象 <strong>${th['抽象']||0}</strong></span>
    <span class="tt-chip ${(th['烂梗']||0) >= 3 ? 'hot' : ''}">烂梗 <strong>${th['烂梗']||0}</strong></span>`;
  const descSnippet = h.desc ? `
    <div class="tt-section-title">简介</div>
    <div class="tt-reason" style="font-size:11px">${escapeHtml(String(h.desc).slice(0, 140))}${h.desc.length > 140 ? '…' : ''}</div>` : '';
  const atSec = atEx.length ? `
    <div class="tt-section-title">召屎现场（已剔 bot/名人）</div>
    <div class="tt-comments">
      ${atEx.map(c => `<div class="tt-cm at">· ${escapeHtml(c.slice(0, 80))}${c.length > 80 ? '…' : ''}</div>`).join('')}
    </div>` : '';
  const blocked = sigs.at_blocked || [];
  const blockedSec = blocked.length ? `
    <div class="tt-section-title">黑名单 @ (bot · 名人)</div>
    <div class="tt-chips">
      ${blocked.slice(0, 6).map(b => `<span class="tt-chip">${escapeHtml(b.name)} ×${b.count}</span>`).join('')}
    </div>` : '';
  const hotSec = hot.length ? `
    <div class="tt-section-title">高赞围观预览</div>
    <div class="tt-comments">
      ${hot.map(c => `<div class="tt-cm">· ${escapeHtml(c.slice(0, 70))}${c.length > 70 ? '…' : ''}</div>`).join('')}
    </div>` : '';
  tip.innerHTML = `
    <div class="tt-title">${escapeHtml(h.title)}</div>
    <div class="tt-meta">
      <span class="author">@${escapeHtml(h.author)}</span> · <span class="bv">${escapeHtml(h.bvid)}</span>
      ${h.duration ? ' · ' + escapeHtml(h.duration) : ''}
      ${h.play ? ' · ▶ ' + formatNum(h.play) : ''}
      ${h.danmaku ? ' · 弹 ' + formatNum(h.danmaku) : ''}
    </div>
    <div class="tt-verdict" data-tag="${escapeHtml(tag)}">★ ${escapeHtml(tag)} · ${escapeHtml(String(h.score ?? '?'))}/10</div>
    ${h.reason ? `<div class="tt-section-title">验屎报告</div><div class="tt-reason">${escapeHtml(h.reason)}</div>` : ''}
    <div class="tt-section-title">围观信号</div>
    <div class="tt-chips">${chips}</div>
    ${atSec}${blockedSec}${hotSec}${descSnippet}
    <div class="tt-hint">点 → 上手把玩 · 右键 → 沿屎脉续拾</div>`;
  tip.style.display = 'block';
  if (e) moveTooltip(e);
}
function moveTooltip(e) {
  const tip = $('graph-tooltip');
  if (!tip || tip.style.display === 'none') return;
  const m = 14; let x = e.clientX + m, y = e.clientY + m;
  const tw = tip.offsetWidth, th = tip.offsetHeight;
  if (x + tw > window.innerWidth - 8)  x = e.clientX - tw - m;
  if (y + th > window.innerHeight - 8) y = e.clientY - th - m;
  tip.style.left = Math.max(8, x) + 'px';
  tip.style.top  = Math.max(8, y) + 'px';
}
function hideTooltip() {
  const tip = $('graph-tooltip'); if (tip) tip.style.display = 'none';
}

// ── 右键菜单 ────────────────────────────────────────────────
function showCtxMenu(e, h) {
  const menu = $('ctx-menu'); if (!menu) return;
  menu.innerHTML = `
    <div class="ctx-item" data-act="dig">⛏ 沿这坨屎续拾</div>
    <div class="ctx-item" data-act="panel">🔍 上手把玩</div>
    <div class="ctx-item" data-act="open">🔗 去 B 站本尊</div>
    <div class="ctx-item" data-act="copy">📋 抄个 BV 号</div>`;
  menu.style.left = Math.min(e.clientX, window.innerWidth - 220) + 'px';
  menu.style.top  = Math.min(e.clientY, window.innerHeight - 180) + 'px';
  menu.classList.add('open');
  menu.querySelectorAll('.ctx-item').forEach(it => {
    it.addEventListener('click', () => {
      const act = it.dataset.act;
      if (act === 'dig')   digFromBvid(h.bvid, h.title);
      if (act === 'panel') openPanel(h.bvid);
      if (act === 'open')  window.open(h.url, '_blank', 'noopener');
      if (act === 'copy')  copyText(h.bvid);
      menu.classList.remove('open');
    }, { once: true });
  });
}
document.addEventListener('click', () => $('ctx-menu')?.classList.remove('open'));
document.addEventListener('scroll', () => $('ctx-menu')?.classList.remove('open'), true);

// ── 从指定 BV 续挖 ──────────────────────────────────────────
async function digFromBvid(bvid, title) {
  if (!confirm(`沿这坨屎继续刨？\n\n${bvid}\n《${title || ''}》`)) return;
  const payload = {
    keywords: [],
    seed_bvids: [bvid],
    keyword_mode: 'or',
    search_order: $('search_order').value || 'totalrank',
    search_pages: 1,
    skip_visited: $('skip_visited').checked,
    dfs_on_hit:   $('dfs_on_hit') ? $('dfs_on_hit').checked : true,
    max_videos:        parseInt($('max_videos').value) || 30,
    max_depth:         parseInt($('max_depth').value) || 3,
    related_per_video: parseInt($('related_per_video').value) || 8,
    search_per_keyword: 1,
  };
  showTab('scan');
  clearScanState();
  $('btn-scan').disabled = true;
  addLog('info', `⛏ 沿屎史这坨 ${bvid} 续拾…`);
  openLogDrawer();
  try {
    const r = await fetch('api/scan', {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify(payload),
    });
    if (!r.ok) { addLog('error', '提交失败 HTTP ' + r.status); $('btn-scan').disabled = false; return; }
    const j = await r.json();
    currentTaskId = j.task_id; pollCursor = 0;
    pollScan();
  } catch (e) {
    addLog('error', '请求失败: ' + e.message);
    $('btn-scan').disabled = false;
  }
}

// ── FLOATING PANEL (跟之前一致) ──────────────────────────────
const PANELS = { open: {}, zSeq: 200, offsetSeq: 0 };

function openPanel(bvid) {
  const h = HITS[bvid]; if (!h) return;
  if (PANELS.open[bvid]) { focusPanel(bvid); return; }
  const root = $('panels-root');
  const tag = h.tag || '?';
  const sigs = h.signals || {}; const th = sigs.trigger_hits || {};
  const comments = h.top_comments || [];
  const p = document.createElement('div');
  p.className = 'float-panel';
  p.dataset.bvid = bvid;
  const i = PANELS.offsetSeq++ % 8;
  p.style.left = Math.max(20, window.innerWidth - 600 - i * 28) + 'px';
  p.style.top  = Math.max(20, 80 + i * 28) + 'px';
  p.style.zIndex = ++PANELS.zSeq;

  const renderCachedComments = () => comments.map((c, idx) => {
    const hasAt = /@\S+/.test(c);
    return `<div class="cm ${hasAt ? 'at-hot' : ''}"><span class="cm-i">${String(idx+1).padStart(2,'0')}</span>${escapeHtml(c)}</div>`;
  }).join('') || '<div class="cm" style="color:var(--muted)">（无评论样本）</div>';
  const renderTriggerChips = () => ['猎奇','抽象','烂梗'].map(cat => {
    const n = th[cat] || 0;
    return `<span class="fp-chip ${n >= 3 ? 'hot' : ''}">${cat} <strong>${n}</strong></span>`;
  }).join('');

  p.innerHTML = `
    <div class="fp-titlebar">
      <span class="fp-no">🪨 ${escapeHtml(bvid)}</span>
      <span class="fp-title">${escapeHtml(h.title)}</span>
      <button class="fp-btn fp-dig" type="button" title="沿这坨续拾">⛏</button>
      <button class="fp-btn fp-min" type="button" title="最小化">_</button>
      <button class="fp-btn fp-close" type="button" title="关闭">×</button>
    </div>
    <div class="fp-body">

      <!-- 1. 顶部播放器 -->
      <div class="fp-player-wrap">
        <iframe class="fp-iframe" referrerpolicy="no-referrer" allowfullscreen
                sandbox="allow-same-origin allow-scripts allow-popups allow-forms"></iframe>
        <div class="fp-cover-overlay">
          ${h.pic
            ? `<img src="${escapeHtml(h.pic)}" referrerpolicy="no-referrer" alt="">`
            : '<div style="color:var(--muted);font-family:var(--fs-mono);font-size:12px">NO·COVER</div>'}
          <div class="fp-play-btn">▶</div>
        </div>
      </div>
      <div class="fp-player-toolbar">
        <button class="action-btn play-all fp-play-all" type="button">▶ 沿屎脉连刷</button>
        <button class="action-btn fp-play-popout" type="button">↗ 大屏验屎</button>
        <a class="action-btn" href="${escapeHtml(h.url)}" target="_blank" rel="noopener" style="text-decoration:none">🔗 去 B 站本尊</a>
        <button class="action-btn fp-load-comments" type="button">↻ 翻新围观</button>
      </div>

      <!-- 2. 紧贴播放器的召屎框 -->
      <div class="fp-send-row">
        <textarea class="fp-comment-edit" rows="2">${escapeHtml(h.suggested_comment || '')}</textarea>
        <div class="fp-send-actions">
          <button class="action-btn fp-copy" type="button">📋 抄一份</button>
          <button class="action-btn send fp-send" type="button">🚀 直接出货</button>
          <span class="send-status"></span>
        </div>
      </div>

      <!-- 3. 标签戳 -->
      <div class="fp-stamps">
        <div class="fp-stamp" data-tag="${escapeHtml(tag)}">${escapeHtml(tag)}</div>
        <div class="fp-stamp score">${escapeHtml(String(h.score ?? '?'))} / 10</div>
      </div>

      <!-- 4. 户口本 -->
      <div class="fp-section">
        <div class="fp-section-title">户口本 META</div>
        <div class="fp-meta">
          <a class="bv" href="${escapeHtml(h.url)}" target="_blank" rel="noopener">${escapeHtml(bvid)}</a> ·
          <span class="author">@${escapeHtml(h.author)}</span>
          ${h.duration ? ' · ' + escapeHtml(h.duration) : ''}<br>
          ${h.play ? '▶ ' + formatNum(h.play) : ''} ${h.danmaku ? ' · 弹 ' + formatNum(h.danmaku) : ''}
        </div>
      </div>

      <!-- 5. 验屎报告 -->
      <div class="fp-section">
        <div class="fp-section-title">验屎报告 · DS</div>
        <div class="fp-reason">${escapeHtml(h.reason || '(无说明)')}</div>
      </div>

      <!-- 6. 围观信号 chips -->
      <div class="fp-section">
        <div class="fp-section-title">围观信号 ${h.reconsidered ? '· <span style="color:var(--cyan)">⚖ 复议放行</span>' : ''}</div>
        <div class="fp-chips">
          <span class="fp-chip">高赞围观 <strong>${sigs.n_hot || 0}</strong></span>
          <span class="fp-chip">新晋围观 <strong>${sigs.n_latest || 0}</strong></span>
          <span class="fp-chip ${(sigs.at_ratio||0) >= 0.3 ? 'hot' : ''}">@ 召集率 <strong>${((sigs.at_ratio||0)*100).toFixed(0)}%</strong></span>
          <span class="fp-chip ${(sigs.at_uniq_count||0) >= 5 ? 'hot' : ''}">@ 召集条 <strong>${sigs.at_uniq_count || 0}/${sigs.n_latest||0}</strong></span>
          <span class="fp-chip">@ 总召 <strong>${sigs.at_count || 0}</strong></span>
          ${renderTriggerChips()}
        </div>
      </div>

      ${(sigs.at_examples && sigs.at_examples.length) ? `
      <div class="fp-section">
        <div class="fp-section-title">召屎现场 · 真屎友 (新晋)</div>
        <div class="fp-comments">
          ${sigs.at_examples.map((c, i) => `<div class="cm at-hot"><span class="cm-i">${String(i+1).padStart(2,'0')}</span>${escapeHtml(c)}</div>`).join('')}
        </div>
      </div>` : ''}

      ${(sigs.at_blocked && sigs.at_blocked.length) ? `
      <div class="fp-section">
        <div class="fp-section-title">黑名单 @ (bot · 名人 不算屎友)</div>
        <div class="fp-chips">
          ${sigs.at_blocked.map(b => `<span class="fp-chip">${escapeHtml(b.name)} <strong>×${b.count}</strong></span>`).join('')}
        </div>
      </div>` : ''}

      <!-- 7. 现场围观（按需加载） -->
      <div class="fp-section fp-live-section">
        <div class="fp-section-title">现场围观 LIVE</div>
        <div class="fp-live-tabs">
          <button data-tab="hot" class="active" type="button">🔥 高赞</button>
          <button data-tab="latest" type="button">⏱ 新晋</button>
        </div>
        <div class="fp-live-list">
          <div class="empty">点上头『↻ 翻新围观』才显形</div>
        </div>
      </div>

      <!-- 8. 拾屎时的围观快照 -->
      <div class="fp-section">
        <div class="fp-section-title">拾屎当时的围观 · ${comments.length}</div>
        <div class="fp-comments">${renderCachedComments()}</div>
      </div>
    </div>`;

  root.appendChild(p);
  PANELS.open[bvid] = { el: p, h, liveData: null, liveTab: 'hot' };
  makePanelDraggable(p);
  p.addEventListener('mousedown', () => focusPanel(bvid));

  // 控件绑定
  p.querySelector('.fp-close').addEventListener('click', e => { e.stopPropagation(); closePanel(bvid); });
  p.querySelector('.fp-min').addEventListener('click', e => { e.stopPropagation(); minimizePanel(bvid); });
  p.querySelector('.fp-dig').addEventListener('click', e => { e.stopPropagation(); digFromBvid(bvid, h.title); });

  // 播放器：cover 点击 → 加载 iframe
  const iframe = p.querySelector('.fp-iframe');
  const overlay = p.querySelector('.fp-cover-overlay');
  overlay.addEventListener('click', () => {
    iframe.src = `//player.bilibili.com/player.html?bvid=${encodeURIComponent(bvid)}&page=1&high_quality=1&danmaku=1&autoplay=1`;
    overlay.style.display = 'none';
  });

  // 工具栏
  p.querySelector('.fp-play-all').addEventListener('click', () => playFromHere(bvid));
  p.querySelector('.fp-play-popout').addEventListener('click', () => playerOpen([bvid], 0));
  p.querySelector('.fp-load-comments').addEventListener('click', () => fetchLiveComments(bvid));

  // 发评论
  const ta = p.querySelector('.fp-comment-edit');
  const status = p.querySelector('.send-status');
  p.querySelector('.fp-copy').addEventListener('click', () => {
    copyText(ta.value);
    status.textContent = '✓ 已复制'; status.style.color = 'var(--lime)';
  });
  p.querySelector('.fp-send').addEventListener('click', () => sendComment(bvid, ta.value, status));

  // 实时评论 tab 切换
  p.querySelectorAll('.fp-live-tabs button').forEach(btn => {
    btn.addEventListener('click', () => {
      const tab = btn.dataset.tab;
      PANELS.open[bvid].liveTab = tab;
      p.querySelectorAll('.fp-live-tabs button').forEach(b => b.classList.toggle('active', b === btn));
      renderLiveComments(bvid);
    });
  });
}

// ── 实时评论加载 ────────────────────────────────────────────
async function fetchLiveComments(bvid) {
  const pState = PANELS.open[bvid]; if (!pState) return;
  const list = pState.el.querySelector('.fp-live-list');
  list.innerHTML = '<div class="empty">掏围观中…</div>';
  try {
    const r = await fetch(`api/comments?bvid=${encodeURIComponent(bvid)}`);
    if (!r.ok) {
      list.innerHTML = `<div class="empty">掏不动 HTTP ${r.status}</div>`;
      return;
    }
    pState.liveData = await r.json();
    renderLiveComments(bvid);
  } catch (e) {
    list.innerHTML = `<div class="empty">掏崩了: ${escapeHtml(e.message)}</div>`;
  }
}
function renderLiveComments(bvid) {
  const pState = PANELS.open[bvid]; if (!pState || !pState.liveData) return;
  const list = pState.el.querySelector('.fp-live-list');
  const data = pState.liveData;
  const items = data[pState.liveTab] || [];
  if (!items.length) {
    list.innerHTML = '<div class="empty">空</div>'; return;
  }
  list.innerHTML = items.map(c => {
    const hasAt = /@\S+/.test(c.text);
    return `<div class="lc ${hasAt ? 'has-at' : ''}">
      <div class="lc-head">
        <span class="lc-author">@${escapeHtml(c.author)}</span>
        <span class="lc-likes">▲ ${formatNum(c.likes || 0)}</span>
      </div>
      <div class="lc-text">${escapeHtml(c.text)}</div>
    </div>`;
  }).join('');
  list.scrollTop = 0;
}

// ── 发送评论 ────────────────────────────────────────────────
async function sendComment(bvid, text, statusEl) {
  text = (text || '').trim();
  if (!text) {
    statusEl.textContent = '✗ 文本为空'; statusEl.style.color = 'var(--orange)';
    return;
  }
  if (!confirm(`往这坨 ${bvid} 直接出货？\n\n${text}`)) return;
  statusEl.textContent = '⏳ 出货中…'; statusEl.style.color = 'var(--bone-dim)';
  try {
    const r = await fetch('api/comment/send', {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({bvid, text}),
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) {
      statusEl.textContent = `✗ ${j.detail || ('HTTP ' + r.status)}`;
      statusEl.style.color = 'var(--orange)';
      addLog('error', `出货失败 ${bvid}: ${j.detail || r.status}`);
      return;
    }
    statusEl.textContent = `✓ 出货成功 rpid=${j.rpid || '?'}`;
    statusEl.style.color = 'var(--lime)';
    addLog('ok', `✓ 已出货到 ${bvid} (rpid=${j.rpid || '?'})`);
  } catch (e) {
    statusEl.textContent = '✗ ' + e.message;
    statusEl.style.color = 'var(--orange)';
    addLog('error', '出货崩了: ' + e.message);
  }
}

// ── 全播：从当前 BV 在 DFS order 里的位置开始 ────────────────
function playFromHere(bvid) {
  let graph = null;
  if (SCAN && SCAN.state.cards[bvid]) graph = SCAN;
  else if (HISTORY_GRAPH && HISTORY_GRAPH.state.cards[bvid]) graph = HISTORY_GRAPH;
  if (!graph) {
    // 不在任何图谱里（例如刚续挖出来的孤立卡），单播
    playerOpen([bvid], 0);
    return;
  }
  const order = computeDFSOrder(graph);
  const idx = Math.max(0, order.indexOf(bvid));
  playerOpen(order, idx);
}
function focusPanel(bvid) {
  const p = PANELS.open[bvid]; if (!p) return;
  p.el.style.zIndex = ++PANELS.zSeq;
  if (p.el.classList.contains('min')) p.el.classList.remove('min');
  removeDockItem(bvid);
}
function closePanel(bvid) {
  const p = PANELS.open[bvid]; if (!p) return;
  p.el.remove(); delete PANELS.open[bvid]; removeDockItem(bvid);
}
function minimizePanel(bvid) {
  const p = PANELS.open[bvid]; if (!p) return;
  p.el.classList.add('min'); addDockItem(bvid, p.h.title);
}
function addDockItem(bvid, title) {
  const dock = $('panels-dock'); if (!dock) return;
  if (dock.querySelector(`[data-bvid="${bvid}"]`)) return;
  const item = document.createElement('div');
  item.className = 'dock-item';
  item.dataset.bvid = bvid;
  item.textContent = title; item.title = title;
  item.addEventListener('click', () => focusPanel(bvid));
  dock.appendChild(item);
}
function removeDockItem(bvid) {
  const item = $('panels-dock')?.querySelector(`[data-bvid="${bvid}"]`);
  if (item) item.remove();
}
function makePanelDraggable(panel) {
  const bar = panel.querySelector('.fp-titlebar');
  let sx, sy, ol, ot, dragging = false;
  function down(e) {
    if (e.target.classList.contains('fp-btn')) return;
    e.preventDefault(); dragging = true;
    panel.classList.add('dragging'); bar.classList.add('dragging');
    const r = panel.getBoundingClientRect();
    ol = r.left; ot = r.top; sx = e.clientX; sy = e.clientY;
    document.addEventListener('mousemove', move);
    document.addEventListener('mouseup', up);
  }
  function move(e) {
    if (!dragging) return;
    const nl = Math.max(-100, Math.min(window.innerWidth - 60,  ol + (e.clientX - sx)));
    const nt = Math.max(0,    Math.min(window.innerHeight - 40, ot + (e.clientY - sy)));
    panel.style.left = nl + 'px'; panel.style.top = nt + 'px';
  }
  function up() {
    dragging = false;
    panel.classList.remove('dragging'); bar.classList.remove('dragging');
    document.removeEventListener('mousemove', move); document.removeEventListener('mouseup', up);
  }
  bar.addEventListener('mousedown', down);
}

// ── PLAYER · 一键 DFS 播放 ──────────────────────────────────
const PLAYER = { queue: [], index: 0 };

function computeDFSOrder(graph) {
  const cards = graph.state.cards;
  const nodes = graph.state.nodes;
  if (!Object.keys(cards).length) return [];
  const childrenOf = {};
  const kwChildren = {};
  const orphans = [];
  function findAncOf(bvid) {
    const start = nodes[bvid]; if (!start) return null;
    if (start.parent && cards[start.parent]) return { type:'hit', id: start.parent };
    let cur = start.parent ? nodes[start.parent] : null;
    while (cur) {
      if (cards[cur.bvid]) return { type:'hit', id: cur.bvid };
      if (cur.parent_kw && !cur.parent) return { type:'kw', id: cur.parent_kw };
      cur = cur.parent ? nodes[cur.parent] : null;
    }
    if (start.parent_kw) return { type:'kw', id: start.parent_kw };
    return null;
  }
  for (const bvid in cards) {
    const a = findAncOf(bvid);
    if (a && a.type === 'hit') (childrenOf[a.id] = childrenOf[a.id] || []).push(bvid);
    else if (a && a.type === 'kw') (kwChildren[a.id] = kwChildren[a.id] || []).push(bvid);
    else orphans.push(bvid);
  }
  const order = []; const seen = new Set();
  function dfs(b) {
    if (seen.has(b)) return;
    seen.add(b); order.push(b);
    (childrenOf[b] || []).forEach(dfs);
  }
  for (const kw of Object.keys(graph.state.keywords)) (kwChildren[kw] || []).forEach(dfs);
  orphans.forEach(dfs);
  for (const b in cards) if (!seen.has(b)) dfs(b);
  return order;
}

function playerOpen(bvids, startIdx) {
  if (!bvids || !bvids.length) { alert('还没拾到屎呢，连刷个屁'); return; }
  PLAYER.queue = bvids;
  PLAYER.index = Math.max(0, Math.min(startIdx || 0, bvids.length - 1));
  $('player-panel').classList.add('open');
  makePlayerDraggable();
  playerRender();
}
function playerClose() {
  $('player-panel').classList.remove('open');
  $('pp-iframe').src = '';   // stop playback
}
function playerNext() {
  if (PLAYER.index < PLAYER.queue.length - 1) { PLAYER.index++; playerRender(); }
}
function playerPrev() {
  if (PLAYER.index > 0) { PLAYER.index--; playerRender(); }
}
function playerRender() {
  const bvid = PLAYER.queue[PLAYER.index]; if (!bvid) return;
  const h = HITS[bvid] || { title: bvid, author: '', url: `https://www.bilibili.com/video/${bvid}`, tag: '', score: '?' };
  $('pp-iframe').src = `//player.bilibili.com/player.html?bvid=${encodeURIComponent(bvid)}&page=1&high_quality=1&danmaku=1&autoplay=1`;
  $('pp-no').textContent = `🪨 这坨 · ${pad3(PLAYER.index + 1)}/${pad3(PLAYER.queue.length)}`;
  $('pp-title').textContent = h.title;
  $('pp-meta').textContent = `${bvid} · @${h.author} · ${h.tag || '?'} ${h.score || ''}/10`;
}
let _ppDragInited = false;
function makePlayerDraggable() {
  if (_ppDragInited) return;
  _ppDragInited = true;
  const panel = $('player-panel'); const bar = $('pp-head' in $ ? 'pp-head' : null) || panel.querySelector('.pp-head');
  let sx, sy, ol, ot, dragging = false;
  function down(e) {
    if (e.target.tagName === 'BUTTON' || e.target.tagName === 'INPUT' || e.target.tagName === 'LABEL') return;
    e.preventDefault(); dragging = true;
    bar.classList.add('dragging');
    const r = panel.getBoundingClientRect();
    ol = r.left; ot = r.top; sx = e.clientX; sy = e.clientY;
    document.addEventListener('mousemove', mv);
    document.addEventListener('mouseup', up);
  }
  function mv(e) {
    if (!dragging) return;
    panel.style.left  = Math.max(-100, Math.min(window.innerWidth-60, ol + (e.clientX - sx))) + 'px';
    panel.style.top   = Math.max(0, Math.min(window.innerHeight-40, ot + (e.clientY - sy))) + 'px';
    panel.style.right = 'auto'; panel.style.bottom = 'auto';
  }
  function up() {
    dragging = false; bar.classList.remove('dragging');
    document.removeEventListener('mousemove', mv); document.removeEventListener('mouseup', up);
  }
  bar.addEventListener('mousedown', down);
}

// ── SCAN ────────────────────────────────────────────────────
let currentTaskId = null, pollTimer = null, pollCursor = 0;

function clearScanState() {
  SCAN.clear();
  setStat('s-processed', 0); setStat('s-queued', 0); setStat('s-hits', 0);
  setStat('s-total', '—');
  for (const bvid of Object.keys(PANELS.open)) closePanel(bvid);
}

async function startScan() {
  const keywords = $('keywords').value.split('\n').map(s => s.trim()).filter(Boolean);
  if (keywords.length === 0) { alert('先告诉我刷哪坨屎啊'); return; }
  const payload = {
    keywords,
    seed_bvids: [],
    keyword_mode: $('keyword_mode').value || 'and',
    search_order: $('search_order').value || 'totalrank',
    search_pages: parseInt($('search_pages').value) || 1,
    skip_visited: $('skip_visited').checked,
    dfs_on_hit:   $('dfs_on_hit') ? $('dfs_on_hit').checked : true,
    max_videos:        parseInt($('max_videos').value) || 30,
    max_depth:         parseInt($('max_depth').value) || 3,
    related_per_video: parseInt($('related_per_video').value) || 8,
    search_per_keyword:parseInt($('search_per_keyword').value) || 10,
  };
  clearLog(); clearScanState();
  setStat('s-total', payload.max_videos);
  $('btn-scan').disabled = true;
  addLog('info', '> 矿镐挥起 / SEEK…');
  try {
    const r = await fetch('api/scan', {
      method: 'POST', headers: {'Content-Type': 'application/json'},
      body: JSON.stringify(payload),
    });
    if (!r.ok) { addLog('error', '下井失败 HTTP ' + r.status); $('btn-scan').disabled = false; return; }
    const j = await r.json();
    currentTaskId = j.task_id; pollCursor = 0;
    addLog('ok', '> 下井任务 task=' + currentTaskId + ' · 在听消息了');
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
    if (j.done) { addLog('ok', '> 收工上岸 / DONE'); stopPolling(); }
    else pollTimer = setTimeout(pollScan, 800);
  } catch (e) { addLog('error', '听消息异常: ' + e.message); stopPolling(); }
}
function stopPolling() {
  if (pollTimer) { clearTimeout(pollTimer); pollTimer = null; }
  currentTaskId = null; pollCursor = 0;
  $('btn-scan').disabled = false;
}
function handleEvent(d) {
  if (d.type === 'log')        addLog(d.level || 'info', d.message);
  else if (d.type === 'progress') {
    setStat('s-processed', d.processed); setStat('s-queued', d.queued); setStat('s-hits', d.hits);
  }
  else if (d.type === 'node')        SCAN.recordNode(d);
  else if (d.type === 'processing')  { /* noop */ }
  else if (d.type === 'verdict')     { /* noop */ }
  else if (d.type === 'hit')         {
    SCAN.addHit(d);
    const cur = parseInt(String($('s-hits').textContent).replace(/^0+/, '') || '0', 10) || 0;
    setStat('s-hits', cur + 1);
  }
  else if (d.type === 'done')   addLog('ok', `✓ 收工 · 嗅了 ${d.processed} 坨 / 拾到真屎 ${d.hits} 坨`);
  else if (d.type === 'error')  addLog('error', d.message);
}
async function stopScan() {
  if (!currentTaskId) { addLog('info', '又没在拾呢，收什么锹'); return; }
  if (!confirm('这就上岸？')) return;
  try { await fetch(`api/scan/${currentTaskId}/cancel`, { method: 'POST' });
        addLog('info', '> 已通知收锹'); }
  catch (e) { addLog('error', '通知失败: ' + e.message); }
}

// ── HISTORY 加载 ────────────────────────────────────────────
let historyLoaded = false;
async function loadHistory(force) {
  if (historyLoaded && !force) return;
  try {
    const r = await fetch('api/history');
    const j = await r.json();
    const hits = j.hits || [];
    HISTORY_GRAPH.clear();
    if (!hits.length) {
      historyLoaded = true;
      addLog('info', '> 屎史空空');
      return;
    }
    // 按 discovered_at 排序回放，保证父子关系按时序出现
    hits.sort((a, b) => (a.discovered_at || 0) - (b.discovered_at || 0));
    // 先把所有 parent 关系灌进 nodes
    for (const h of hits) {
      HISTORY_GRAPH.recordNode({
        bvid: h.bvid,
        parent: h.parent || null,
        parent_kw: h.parent_kw || null,
        depth: h.depth || 0,
        title: h.title,
        author: h.author,
      });
    }
    // 再依次加 hit 卡（addHit 会找 ancestor 接边）
    for (const h of hits) HISTORY_GRAPH.addHit(h);
    historyLoaded = true;
    addLog('ok', `> 翻出屎家底 ${hits.length} 坨`);
  } catch (e) {
    addLog('error', '翻箱失败: ' + e.message);
  }
}

async function clearHistory() {
  if (!confirm('把屎家底全砸了？再也找不回来咯')) return;
  try {
    const r = await fetch('api/history/clear', { method: 'POST' });
    const j = await r.json();
    HISTORY_GRAPH.clear();
    historyLoaded = false;
    addLog('ok', `> 屎家底砸了 ${j.cleared || 0} 坨`);
  } catch (e) { addLog('error', '砸不动: ' + e.message); }
}

// ── 预设 ────────────────────────────────────────────────────
const KEYWORD_PRESETS = {
  lieqi: ["猎奇","诡异","都市怪谈","深夜恐怖","禁忌","细思极恐","灵异事件","未解之谜","民间怪事","奇葩","重口味"],
  chouxiang: ["抽象","giao","奥利给","刘华强","老八秘制小汉堡","药水哥","原批","典中典","鬼畜","电棍","抽象老哥","孝子","急了急了"],
  langeng: ["栓Q","退退退","芭比Q了","yyds","绝绝子","你这背景太假了","尊嘟假嘟","原来你也玩原神","芜湖起飞","那咋了","我真的会谢","破防了","孩子已经长大了"],
};
function applyPreset(preset) {
  const ta = $('keywords');
  if (preset === 'clear') { ta.value = ''; return; }
  let words = [];
  if (preset === 'all') words = [...KEYWORD_PRESETS.lieqi, ...KEYWORD_PRESETS.chouxiang, ...KEYWORD_PRESETS.langeng];
  else if (KEYWORD_PRESETS[preset]) words = KEYWORD_PRESETS[preset];
  const existing = ta.value.split('\n').map(s => s.trim()).filter(Boolean);
  ta.value = Array.from(new Set([...existing, ...words])).join('\n');
}

// ── 绑定 ────────────────────────────────────────────────────
document.addEventListener('DOMContentLoaded', () => {
  // 实例化两个图谱
  SCAN = makeGraph($('hits-wrap'), $('graph-meta'), '— 待扫描 · NO MATCHES YET —');
  HISTORY_GRAPH = makeGraph($('history-wrap'), $('history-meta'), '— 暂无历史 · NO HISTORY YET —');

  $('tab-scan').addEventListener('click',    () => showTab('scan'));
  $('tab-history').addEventListener('click', () => showTab('history'));
  $('tab-config').addEventListener('click',  () => showTab('config'));
  $('btn-scan').addEventListener('click', startScan);
  $('btn-stop').addEventListener('click', stopScan);
  $('btn-clear-hits').addEventListener('click', () => clearScanState());
  $('btn-save-config').addEventListener('click', saveConfig);
  $('btn-play-all').addEventListener('click', () => playerOpen(computeDFSOrder(SCAN), 0));
  $('btn-history-reload').addEventListener('click', () => loadHistory(true));
  $('btn-history-play').addEventListener('click',   () => playerOpen(computeDFSOrder(HISTORY_GRAPH), 0));
  $('btn-history-clear').addEventListener('click',  clearHistory);

  // 侧栏折叠
  const sideToggle = $('sidebar-toggle');
  if (sideToggle) sideToggle.addEventListener('click', () => $('sidebar').classList.toggle('collapsed'));

  // 日志抽屉
  $('log-fab')?.addEventListener('click', toggleLogDrawer);
  $('log-drawer-close')?.addEventListener('click', closeLogDrawer);
  $('log-drawer-clear')?.addEventListener('click', () => {
    clearLog(); LOG_STATE.unread = 0; updateLogBadge();
  });

  // 播放器
  $('pp-prev')?.addEventListener('click', playerPrev);
  $('pp-next')?.addEventListener('click', playerNext);
  $('pp-open')?.addEventListener('click', () => {
    const bvid = PLAYER.queue[PLAYER.index];
    if (bvid) window.open(`https://www.bilibili.com/video/${bvid}`, '_blank', 'noopener');
  });
  $('pp-close')?.addEventListener('click', playerClose);

  document.querySelectorAll('[data-preset]').forEach(btn => {
    btn.addEventListener('click', () => applyPreset(btn.getAttribute('data-preset')));
  });
  const btnReset = $('btn-reset-visited');
  if (btnReset) btnReset.addEventListener('click', async () => {
    if (!confirm('把拾迹全抹了？下次从头拾')) return;
    try {
      const r = await fetch('api/state/reset', { method: 'POST' });
      const j = await r.json();
      addLog('ok', '> 拾迹抹了 ' + (j.cleared || 0) + ' 条');
    } catch (e) { addLog('error', '抹不动: ' + e.message); }
  });

  setStat('s-processed', 0); setStat('s-queued', 0); setStat('s-hits', 0);
  console.log('[ShitSeeker v5] UI loaded', new Date().toISOString());
});
