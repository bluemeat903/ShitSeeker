"use strict";

function $(id) { return document.getElementById(id); }

function showTab(name) {
  document.querySelectorAll('.panel').forEach(p => p.classList.remove('active'));
  document.querySelectorAll('.tabs button').forEach(b => b.classList.remove('active'));
  $('panel-' + name).classList.add('active');
  $('tab-' + name).classList.add('active');
  if (name === 'config') loadConfig();
}

async function loadConfig() {
  try {
    const r = await fetch('api/config');
    const c = await r.json();
    const bb = c.bilibili || {};
    $('bili_SESSDATA').placeholder = bb.SESSDATA || '未配置';
    $('bili_jct').placeholder = bb.bili_jct || '未配置';
    $('bili_buvid3').placeholder = bb.buvid3 || '未配置';
    $('bili_DedeUserID').value = bb.DedeUserID || '';
    const ds = c.deepseek || {};
    $('ds_api_key').placeholder = ds.api_key || '未配置';
    $('ds_base_url').value = ds.base_url || 'https://api.deepseek.com/v1';
    $('ds_model').value = ds.model || 'deepseek-chat';
    if (c.friends) $('friends').value = JSON.stringify(c.friends, null, 2);
    if (c.judge_prompt) $('judge_prompt').value = c.judge_prompt;
    if (c.min_score_threshold !== undefined) $('min_score_threshold').value = c.min_score_threshold;
    addLog('ok', '已加载配置');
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
    status.style.color = 'var(--err)';
    return;
  }
  const payload = {
    bilibili: {
      SESSDATA: $('bili_SESSDATA').value,
      bili_jct: $('bili_jct').value,
      buvid3: $('bili_buvid3').value,
      DedeUserID: $('bili_DedeUserID').value,
    },
    deepseek: {
      api_key: $('ds_api_key').value,
      base_url: $('ds_base_url').value,
      model: $('ds_model').value,
    },
    friends,
    judge_prompt: $('judge_prompt').value,
    min_score_threshold: parseFloat($('min_score_threshold').value) || 7,
  };
  try {
    const r = await fetch('api/config', {
      method: 'POST', headers: {'Content-Type': 'application/json'},
      body: JSON.stringify(payload),
    });
    const result = await r.json();
    if (result.ok) {
      status.textContent = '✓ 已保存';
      status.style.color = 'var(--ok)';
      ['bili_SESSDATA', 'bili_jct', 'bili_buvid3', 'ds_api_key'].forEach(id => { $(id).value = ''; });
      loadConfig();
    }
  } catch (e) {
    status.textContent = '✗ 保存失败: ' + e.message;
    status.style.color = 'var(--err)';
  }
}

function addLog(level, msg) {
  const log = $('log');
  const div = document.createElement('div');
  div.className = level;
  div.textContent = `[${new Date().toLocaleTimeString()}] ${msg}`;
  log.appendChild(div);
  log.scrollTop = log.scrollHeight;
}

function clearLog() { $('log').innerHTML = ''; }

function clearHits() {
  $('hits-wrap').innerHTML = '<div class="empty">还没有命中结果</div>';
  $('s-hits').textContent = '0';
}

function ensureHitsTable() {
  const wrap = $('hits-wrap');
  if (!wrap.querySelector('table')) {
    wrap.innerHTML = `<table class="hits-table">
      <thead><tr>
        <th>BV</th><th>标题</th><th>UP</th><th>tag</th><th>分</th><th>理由 + 建议评论</th>
      </tr></thead><tbody id="hits-tbody"></tbody></table>`;
  }
  return $('hits-tbody');
}

function escapeHtml(s) {
  return String(s || '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c]);
}

function copyText(t) {
  navigator.clipboard.writeText(t).then(() => addLog('ok', '已复制: ' + t));
}

function addHit(h) {
  const tbody = ensureHitsTable();
  const tr = document.createElement('tr');
  const cover = h.pic ? `<img src="${escapeHtml(h.pic)}" referrerpolicy="no-referrer" style="width:120px;height:75px;object-fit:cover;border-radius:4px;background:#222">` : '';
  const statBar = `<div style="display:flex;gap:10px;color:var(--muted);font-size:11px;margin-top:4px">
    ${h.play ? '▶ '+formatNum(h.play) : ''}
    ${h.danmaku ? ' · 弹 '+formatNum(h.danmaku) : ''}
    ${h.duration ? ' · '+h.duration : ''}
  </div>`;
  tr.innerHTML = `
    <td>${cover}<div style="margin-top:4px"><a href="${h.url}" target="_blank" rel="noopener" style="font-size:11px">${escapeHtml(h.bvid)}</a></div></td>
    <td>
      <div style="font-weight:500">${escapeHtml(h.title)}</div>
      <div style="color:var(--muted);font-size:12px;margin-top:2px">@${escapeHtml(h.author)}</div>
      ${statBar}
    </td>
    <td><span class="tag">${escapeHtml(h.tag)}</span><div style="margin-top:6px;font-size:18px;font-weight:600;color:var(--accent)">${h.score}</div></td>
    <td>
      <div style="color:var(--muted);font-size:12px">${escapeHtml(h.reason)}</div>
      <textarea class="comment-edit" rows="2" style="margin-top:6px;font-family:monospace;font-size:12px;width:100%">${escapeHtml(h.suggested_comment)}</textarea>
      <div style="margin-top:4px;display:flex;gap:6px;align-items:center">
        <button class="copy-btn">📋 复制评论</button>
        <a href="${h.url}" target="_blank" rel="noopener" class="copy-btn" style="text-decoration:none">🔗 打开 B站</a>
        <span class="send-status" style="font-size:11px;color:var(--muted)"></span>
      </div>
    </td>`;
  const ta = tr.querySelector('.comment-edit');
  tr.querySelector('.copy-btn').addEventListener('click', () => {
    copyText(ta.value);
    tr.querySelector('.send-status').textContent = '✓ 已复制到剪贴板';
    tr.querySelector('.send-status').style.color = 'var(--ok)';
  });
  tbody.appendChild(tr);
}

function formatNum(n) {
  if (n >= 10000) return (n/10000).toFixed(1) + '万';
  if (n >= 1000) return (n/1000).toFixed(1) + 'k';
  return String(n);
}

let currentTaskId = null;
let pollTimer = null;

async function startScan() {
  const keywords = $('keywords').value.split('\n').map(s => s.trim()).filter(Boolean);
  if (keywords.length === 0) {
    alert('请填写至少一个种子关键词');
    return;
  }
  const payload = {
    keywords,
    keyword_mode: $('keyword_mode').value || 'and',
    search_order: $('search_order').value || 'totalrank',
    search_pages: parseInt($('search_pages').value) || 1,
    skip_visited: $('skip_visited').checked,
    dfs_on_hit: $('dfs_on_hit') ? $('dfs_on_hit').checked : true,
    max_videos: parseInt($('max_videos').value) || 30,
    max_depth: parseInt($('max_depth').value) || 3,
    related_per_video: parseInt($('related_per_video').value) || 8,
    search_per_keyword: parseInt($('search_per_keyword').value) || 10,
  };
  clearLog();
  clearHits();
  $('s-total').textContent = payload.max_videos;
  $('btn-scan').disabled = true;
  addLog('info', '提交扫描任务...');

  try {
    const r = await fetch('api/scan', {
      method: 'POST', headers: {'Content-Type': 'application/json'},
      body: JSON.stringify(payload),
    });
    if (!r.ok) {
      addLog('error', '提交失败: HTTP ' + r.status);
      $('btn-scan').disabled = false;
      return;
    }
    const j = await r.json();
    currentTaskId = j.task_id;
    addLog('ok', '任务已启动 task_id=' + currentTaskId + '，开始轮询…');
    pollScan();
  } catch (e) {
    addLog('error', '请求失败: ' + e.message);
    $('btn-scan').disabled = false;
  }
}

let pollCursor = 0;

async function pollScan() {
  if (!currentTaskId) return;
  try {
    const r = await fetch(`api/scan/${currentTaskId}?since=${pollCursor}`);
    if (!r.ok) {
      addLog('error', '轮询失败 HTTP ' + r.status);
      stopPolling(); return;
    }
    const j = await r.json();
    for (const e of j.events) handleEvent(e);
    pollCursor = j.next;
    if (j.done) {
      addLog('ok', '任务完成');
      stopPolling();
    } else {
      pollTimer = setTimeout(pollScan, 800);
    }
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
  if (d.type === 'log') addLog(d.level || 'info', d.message);
  else if (d.type === 'progress') {
    $('s-processed').textContent = d.processed;
    $('s-queued').textContent = d.queued;
    $('s-hits').textContent = d.hits;
  } else if (d.type === 'hit') {
    addHit(d);
    $('s-hits').textContent = (parseInt($('s-hits').textContent) || 0) + 1;
  } else if (d.type === 'done') addLog('ok', `✓ 完成：处理 ${d.processed}，命中 ${d.hits}`);
  else if (d.type === 'error') addLog('error', d.message);
}

async function stopScan() {
  if (!currentTaskId) { addLog('info', '当前没有运行中的任务'); return; }
  if (!confirm('停止当前扫描？')) return;
  try {
    await fetch(`api/scan/${currentTaskId}/cancel`, {method: 'POST'});
    addLog('info', '已发送取消请求');
  } catch (e) {
    addLog('error', '取消失败: ' + e.message);
  }
}

// ---- 预置关键词库 ----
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
  const merged = Array.from(new Set([...existing, ...words]));
  ta.value = merged.join('\n');
}

// ---- 事件绑定（DOMContentLoaded 时）----
document.addEventListener('DOMContentLoaded', () => {
  $('tab-scan').addEventListener('click', () => showTab('scan'));
  $('tab-config').addEventListener('click', () => showTab('config'));
  $('btn-scan').addEventListener('click', startScan);
  $('btn-stop').addEventListener('click', stopScan);
  $('btn-clear-hits').addEventListener('click', clearHits);
  $('btn-save-config').addEventListener('click', saveConfig);
  document.querySelectorAll('[data-preset]').forEach(btn => {
    btn.addEventListener('click', () => applyPreset(btn.getAttribute('data-preset')));
  });
  const btnReset = $('btn-reset-visited');
  if (btnReset) btnReset.addEventListener('click', async () => {
    if (!confirm('确定清空已访问历史？下次会从头开始爬。')) return;
    try {
      const r = await fetch('api/state/reset', {method: 'POST'});
      const j = await r.json();
      addLog('ok', '已清空 ' + (j.cleared || 0) + ' 条历史');
    } catch (e) { addLog('error', '清空失败: ' + e.message); }
  });
  // 启动时打个标记便于排查
  console.log('[ShitSeeker] app.js loaded at', new Date().toISOString());
});
