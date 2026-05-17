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
  tr.innerHTML = `
    <td><a href="${h.url}" target="_blank" rel="noopener">${escapeHtml(h.bvid)}</a></td>
    <td>${escapeHtml(h.title)}</td>
    <td>${escapeHtml(h.author)}</td>
    <td><span class="tag">${escapeHtml(h.tag)}</span></td>
    <td>${h.score}</td>
    <td>
      <div style="color:var(--muted);font-size:12px">${escapeHtml(h.reason)}</div>
      <textarea class="comment-edit" rows="2" style="margin-top:6px;font-family:monospace;font-size:12px;width:100%">${escapeHtml(h.suggested_comment)}</textarea>
      <div style="margin-top:4px;display:flex;gap:6px">
        <button class="copy-btn">📋 复制</button>
        <button class="send-btn primary" style="padding:3px 10px;font-size:11px">📤 一键评论</button>
        <span class="send-status" style="font-size:11px;color:var(--muted)"></span>
      </div>
    </td>`;
  const ta = tr.querySelector('.comment-edit');
  tr.querySelector('.copy-btn').addEventListener('click', () => copyText(ta.value));
  tr.querySelector('.send-btn').addEventListener('click', async (e) => {
    const status = tr.querySelector('.send-status');
    if (!confirm(`确定给视频 ${h.bvid}\n《${h.title}》\n发评论：\n\n${ta.value}\n\n点确定提交。`)) return;
    e.target.disabled = true;
    status.textContent = '提交中…';
    status.style.color = 'var(--muted)';
    try {
      const r = await fetch('api/comment', {
        method: 'POST', headers: {'Content-Type':'application/json'},
        body: JSON.stringify({bvid: h.bvid, text: ta.value}),
      });
      const j = await r.json();
      if (r.ok && j.ok) {
        status.textContent = `✓ 已发，rpid=${j.rpid}`;
        status.style.color = 'var(--ok)';
        e.target.textContent = '✓ 已发';
      } else {
        status.textContent = '✗ ' + (j.detail || JSON.stringify(j));
        status.style.color = 'var(--err)';
        e.target.disabled = false;
      }
    } catch (err) {
      status.textContent = '✗ ' + err.message;
      status.style.color = 'var(--err)';
      e.target.disabled = false;
    }
  });
  tbody.appendChild(tr);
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

// ---- 事件绑定（DOMContentLoaded 时）----
document.addEventListener('DOMContentLoaded', () => {
  $('tab-scan').addEventListener('click', () => showTab('scan'));
  $('tab-config').addEventListener('click', () => showTab('config'));
  $('btn-scan').addEventListener('click', startScan);
  $('btn-stop').addEventListener('click', stopScan);
  $('btn-clear-hits').addEventListener('click', clearHits);
  $('btn-save-config').addEventListener('click', saveConfig);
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
