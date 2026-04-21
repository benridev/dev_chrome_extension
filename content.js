(() => {
  'use strict';

  const EDITOR_IDS = ['issue_description', 'issue_notes'];
  const DEFAULT_LABEL = 'Details...';
  const DEFAULT_DOMAINS = 'redmine.stansup.co.jp';

  // ── Settings ─────────────────────────────────────────────────────────────
  let settings = { collapseLabel: DEFAULT_LABEL, redmineDomains: DEFAULT_DOMAINS };
  let activeDomains = parseDomains(DEFAULT_DOMAINS);

  function parseDomains(raw) {
    return (raw || '')
      .split(/[\s,;\n]+/)
      .map(s => s.trim().toLowerCase())
      .filter(Boolean)
      .map(s => s.replace(/^https?:\/\//, '').replace(/\/.*$/, ''));
  }

  function hostMatches() {
    const host = location.hostname.toLowerCase();
    return activeDomains.some(d => host === d || host.endsWith('.' + d));
  }

  chrome.storage.sync.get(
    { collapseLabel: DEFAULT_LABEL, redmineDomains: DEFAULT_DOMAINS },
    d => {
      settings = d;
      activeDomains = parseDomains(d.redmineDomains);
      tick();
    }
  );
  chrome.storage.onChanged.addListener(c => {
    if (c.collapseLabel) settings.collapseLabel = c.collapseLabel.newValue;
    if (c.redmineDomains) {
      settings.redmineDomains = c.redmineDomains.newValue;
      activeDomains = parseDomains(c.redmineDomains.newValue);
      tick();
    }
  });

  // ── Helpers ───────────────────────────────────────────────────────────────
  const IMAGE_EXTS = /\.(png|jpe?g|gif|webp|bmp|svg|tiff?)$/i;

  function getAttachments() {
    return [...document.querySelectorAll('.attachments table tbody tr')].flatMap(row => {
      const link = row.querySelector('a.icon-attachment');
      const size = row.querySelector('.size');
      if (!link) return [];
      const name = link.textContent.trim();
      return [{ name, href: link.getAttribute('href'), size: size ? size.textContent.trim() : '', isImage: IMAGE_EXTS.test(name) }];
    });
  }

  function findEditors() {
    return EDITOR_IDS.map(id => document.getElementById(id)).filter(Boolean);
  }

  // Returns true when the #update section is visible (notes edit mode active)
  function isEditModeActive() {
    const updateDiv = document.getElementById('update');
    if (!updateDiv) return false;
    return updateDiv.style.display !== 'none' && updateDiv.offsetParent !== null;
  }

  // Returns true when #issue_description_and_toolbar is visible (description edit mode active)
  function isDescriptionEditorVisible() {
    const toolbar = document.getElementById('issue_description_and_toolbar');
    if (!toolbar) return false;
    return toolbar.style.display !== 'none' && toolbar.offsetParent !== null;
  }

  // Check if a specific editor element is currently insertable
  function isEditorInsertable(editorEl) {
    if (editorEl.id === 'issue_description') return isDescriptionEditorVisible();
    if (editorEl.id === 'issue_notes') return isEditModeActive();
    return false;
  }

  function prependCollapse(textarea, collapseText) {
    const existing = textarea.value;
    textarea.value = existing.length
      ? collapseText + '\n' + existing
      : collapseText;
    textarea.dispatchEvent(new Event('input', { bubbles: true }));
    textarea.dispatchEvent(new Event('change', { bubbles: true }));
    textarea.focus();
    textarea.setSelectionRange(0, 0);
    textarea.scrollTop = 0;
  }

  function buildCollapse(label, bodyLines) {
    const lbl = (label || '').trim() || settings.collapseLabel;
    return `{{collapse(${lbl})\n${bodyLines}\n}}`;
  }

  // ── Floating Button ───────────────────────────────────────────────────────
  function ensureFloatingBtn() {
    if (document.getElementById('rci-fab')) return;
    const btn = document.createElement('button');
    btn.id = 'rci-fab';
    btn.title = 'Insert Collapse Section';
    btn.innerHTML = `
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
        <polyline points="9 18 15 12 9 6"/>
      </svg>
      <span>Collapse</span>`;
    btn.addEventListener('click', () => openModal());
    document.body.appendChild(btn);
  }

  // ── Subtask URL Button ────────────────────────────────────────────────────
  const ISSUE_DETAIL_RE = /\/issues\/\d+(?:[/?#]|$)/;

  function isIssueDetailPage() {
    return ISSUE_DETAIL_RE.test(location.pathname);
  }

  // Read depth from `idnt idnt-N` class on the row (Redmine convention).
  function getRowDepth(row) {
    const m = row.className.match(/\bidnt-(\d+)\b/);
    return m ? parseInt(m[1], 10) : 0;
  }

  // Full subject text like "開発 #1707: Line受信処理" (link text + trailing ": subject").
  function getRowSubject(row) {
    const cell = row.querySelector('td.subject');
    if (!cell) return '';
    return cell.textContent.replace(/\s+/g, ' ').trim();
  }

  function getSubtaskNodes() {
    const rows = document.querySelectorAll('#issue_tree table tr.issue');
    const nodes = [];
    const seen = new Set();
    rows.forEach(row => {
      const link = row.querySelector('td.subject a, a.issue, td a[href*="/issues/"]');
      if (!link) return;
      const href = link.getAttribute('href');
      if (!href) return;
      const url = new URL(href, location.origin).href;
      if (seen.has(url)) return;
      seen.add(url);
      nodes.push({
        url,
        subject: getRowSubject(row),
        depth: getRowDepth(row),
      });
    });
    return nodes;
  }

  // Given a flat list in document order with depth 0..N, produce a plain-text tree
  // using box-drawing characters. Sibling-at-each-level tracking uses a lookahead.
  function renderTree(nodes) {
    if (!nodes.length) return '';
    const lines = [];
    // pipeOpen[d] = true means "still more siblings to come at depth d" (draw │ in that column)
    const pipeOpen = [];
    for (let i = 0; i < nodes.length; i++) {
      const node = nodes[i];
      const depth = node.depth;

      // Determine if this is the last sibling at its depth: scan forward until we see
      // a row with depth < current (parent boundary) or another row at the same depth.
      let isLast = true;
      for (let j = i + 1; j < nodes.length; j++) {
        if (nodes[j].depth < depth) break;
        if (nodes[j].depth === depth) { isLast = false; break; }
      }

      let prefix = '';
      for (let d = 0; d < depth; d++) {
        prefix += pipeOpen[d] ? '│   ' : '    ';
      }
      if (depth > 0) prefix += isLast ? '└── ' : '├── ';

      lines.push(`${prefix}${node.url}  ${node.subject}`);
      pipeOpen[depth] = !isLast;
      // Clear deeper levels that no longer apply.
      pipeOpen.length = depth + 1;
    }
    return lines.join('\n');
  }

  function getSubtaskUrlsPlain(nodes) {
    return nodes.map(n => n.url).join('\n');
  }

  function ensureSubtaskBtn() {
    if (!isIssueDetailPage()) {
      document.getElementById('rci-sub-fab')?.remove();
      return;
    }
    if (document.getElementById('rci-sub-fab')) return;
    const btn = document.createElement('button');
    btn.id = 'rci-sub-fab';
    btn.title = 'Show Subtask URLs';
    btn.innerHTML = `
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
        <path d="M9 6h11M9 12h11M9 18h11"/>
        <circle cx="4" cy="6" r="1.5"/>
        <circle cx="4" cy="12" r="1.5"/>
        <circle cx="4" cy="18" r="1.5"/>
      </svg>
      <span>Subtasks</span>`;
    btn.addEventListener('click', () => openSubtaskModal());
    document.body.appendChild(btn);
  }

  function openSubtaskModal() {
    document.getElementById('rci-sub-overlay')?.remove();

    const nodes = getSubtaskNodes();
    const count = nodes.length;
    const treeText = renderTree(nodes);
    const urlsText = getSubtaskUrlsPlain(nodes);

    const overlay = document.createElement('div');
    overlay.id = 'rci-sub-overlay';
    overlay.className = 'rci-overlay-base';
    overlay.innerHTML = `
      <div class="rci-modal-base">
        <div class="rci-header-base">
          <span>Subtasks (${count})</span>
          <button class="rci-close-base" title="Close">✕</button>
        </div>
        <div class="rci-body-base">
          ${count === 0 ? `<div class="rci-warn">⚠️ No subtasks found on this issue.</div>` : ''}
          <div class="rci-tabs">
            <button class="rci-tab active" data-view="tree">🌳 Tree</button>
            <button class="rci-tab" data-view="urls">🔗 URLs only</button>
          </div>
          <textarea id="rci-sub-text" rows="14" readonly></textarea>
        </div>
        <div class="rci-footer-base">
          <button id="rci-sub-cancel">Close</button>
          <button id="rci-sub-copy" ${count === 0 ? 'disabled' : ''}>Copy</button>
        </div>
      </div>`;

    document.body.appendChild(overlay);

    const ta = overlay.querySelector('#rci-sub-text');
    let currentView = 'tree';
    const setView = v => {
      currentView = v;
      ta.value = v === 'tree' ? treeText : urlsText;
    };
    setView('tree');

    overlay.querySelectorAll('.rci-tab').forEach(t => {
      t.addEventListener('click', () => {
        overlay.querySelectorAll('.rci-tab').forEach(x => x.classList.remove('active'));
        t.classList.add('active');
        setView(t.dataset.view);
      });
    });

    const close = () => overlay.remove();
    overlay.querySelector('.rci-close-base').addEventListener('click', close);
    overlay.querySelector('#rci-sub-cancel').addEventListener('click', close);
    overlay.addEventListener('click', e => { if (e.target === overlay) close(); });

    ta.addEventListener('focus', () => ta.select());

    overlay.querySelector('#rci-sub-copy').addEventListener('click', async () => {
      const btn = overlay.querySelector('#rci-sub-copy');
      const text = currentView === 'tree' ? treeText : urlsText;
      try {
        await navigator.clipboard.writeText(text);
        btn.textContent = 'Copied!';
      } catch {
        ta.select();
        document.execCommand('copy');
        btn.textContent = 'Copied!';
      }
      setTimeout(() => { btn.textContent = 'Copy'; }, 1200);
    });
  }

  // ── Related Issues Button ─────────────────────────────────────────────────
  function getRelatedIssues() {
    const rows = document.querySelectorAll('#relations table tr');
    const items = [];
    const seen = new Set();
    rows.forEach(row => {
      const link = row.querySelector('td a[href*="/issues/"]');
      if (!link) return;
      const href = link.getAttribute('href');
      if (!href) return;
      const url = new URL(href, location.origin).href;
      if (seen.has(url)) return;
      seen.add(url);

      // Relation type: the cell before the one containing the link (e.g. "blocks", "related to").
      const linkCell = link.closest('td');
      let relation = '';
      if (linkCell && linkCell.previousElementSibling) {
        relation = linkCell.previousElementSibling.textContent.replace(/\s+/g, ' ').trim();
      }

      const linkText = link.textContent.replace(/\s+/g, ' ').trim();
      const title = link.getAttribute('title') || '';
      // Prefer link text (usually "#123 Title"); fall back to title attribute.
      const label = linkText || title;

      items.push({ url, relation, label });
    });
    return items;
  }

  function renderRelatedGrouped(items) {
    if (!items.length) return '';
    const groups = new Map();
    items.forEach(it => {
      const key = it.relation || 'related to';
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(it);
    });
    const out = [];
    for (const [relation, list] of groups) {
      out.push(`${relation}:`);
      list.forEach(it => {
        out.push(`  - ${it.url}  ${it.label}`);
      });
      out.push('');
    }
    return out.join('\n').trimEnd();
  }

  function ensureRelatedBtn() {
    if (!isIssueDetailPage()) {
      document.getElementById('rci-rel-fab')?.remove();
      return;
    }
    if (document.getElementById('rci-rel-fab')) return;
    const btn = document.createElement('button');
    btn.id = 'rci-rel-fab';
    btn.title = 'Show Related Issue URLs';
    btn.innerHTML = `
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
        <path d="M10 13a5 5 0 0 0 7.07 0l3-3a5 5 0 0 0-7.07-7.07l-1.5 1.5"/>
        <path d="M14 11a5 5 0 0 0-7.07 0l-3 3a5 5 0 0 0 7.07 7.07l1.5-1.5"/>
      </svg>
      <span>Related</span>`;
    btn.addEventListener('click', () => openRelatedModal());
    document.body.appendChild(btn);
  }

  function openRelatedModal() {
    document.getElementById('rci-rel-overlay')?.remove();

    const items = getRelatedIssues();
    const count = items.length;
    const groupedText = renderRelatedGrouped(items);
    const urlsText = items.map(i => i.url).join('\n');

    const overlay = document.createElement('div');
    overlay.id = 'rci-rel-overlay';
    overlay.className = 'rci-overlay-base rci-rel-theme';
    overlay.innerHTML = `
      <div class="rci-modal-base">
        <div class="rci-header-base">
          <span>Related Issues (${count})</span>
          <button class="rci-close-base" title="Close">✕</button>
        </div>
        <div class="rci-body-base">
          ${count === 0 ? `<div class="rci-warn">⚠️ No related issues found on this issue.</div>` : ''}
          <div class="rci-tabs">
            <button class="rci-tab active" data-view="grouped">🗂️ Grouped</button>
            <button class="rci-tab" data-view="urls">🔗 URLs only</button>
          </div>
          <textarea id="rci-rel-text" rows="14" readonly></textarea>
        </div>
        <div class="rci-footer-base">
          <button id="rci-rel-cancel">Close</button>
          <button id="rci-rel-copy" ${count === 0 ? 'disabled' : ''}>Copy</button>
        </div>
      </div>`;

    document.body.appendChild(overlay);

    const ta = overlay.querySelector('#rci-rel-text');
    let currentView = 'grouped';
    const setView = v => {
      currentView = v;
      ta.value = v === 'grouped' ? groupedText : urlsText;
    };
    setView('grouped');

    overlay.querySelectorAll('.rci-tab').forEach(t => {
      t.addEventListener('click', () => {
        overlay.querySelectorAll('.rci-tab').forEach(x => x.classList.remove('active'));
        t.classList.add('active');
        setView(t.dataset.view);
      });
    });

    const close = () => overlay.remove();
    overlay.querySelector('.rci-close-base').addEventListener('click', close);
    overlay.querySelector('#rci-rel-cancel').addEventListener('click', close);
    overlay.addEventListener('click', e => { if (e.target === overlay) close(); });

    ta.addEventListener('focus', () => ta.select());

    overlay.querySelector('#rci-rel-copy').addEventListener('click', async () => {
      const btn = overlay.querySelector('#rci-rel-copy');
      const text = currentView === 'grouped' ? groupedText : urlsText;
      try {
        await navigator.clipboard.writeText(text);
        btn.textContent = 'Copied!';
      } catch {
        ta.select();
        document.execCommand('copy');
        btn.textContent = 'Copied!';
      }
      setTimeout(() => { btn.textContent = 'Copy'; }, 1200);
    });
  }

  // ── Modal ─────────────────────────────────────────────────────────────────
  function openModal() {
    document.getElementById('rci-overlay')?.remove();

    const editors  = findEditors();
    const attachments = getAttachments();
    const hasFiles = attachments.length > 0;
    const multiEditor = editors.length > 1;

    // Per-editor insertability
    const insertable = editors.map(e => isEditorInsertable(e));
    const anyInsertable = insertable.some(Boolean);

    // Default selected editor = first insertable one (or 0)
    const defaultEditorIndex = insertable.findIndex(Boolean) >= 0 ? insertable.findIndex(Boolean) : 0;

    // Warning message
    let warnMsg = '';
    if (editors.length === 0) {
      warnMsg = '⚠️ No editor found on this page.';
    } else if (!anyInsertable) {
      warnMsg = '⚠️ No editor is currently in edit mode. Click Edit on the issue first.';
    }

    const overlay = document.createElement('div');
    overlay.id = 'rci-overlay';
    overlay.innerHTML = `
      <div id="rci-modal">
        <div id="rci-header">
          <span>Insert Collapse Section</span>
          <button id="rci-close" title="Close">✕</button>
        </div>

        <div id="rci-body">

          ${multiEditor ? `
          <div class="rci-field">
            <label>Target Editor</label>
            <div class="rci-radio-group">
              ${editors.map((e, i) => `
                <label class="rci-radio${!insertable[i] ? ' rci-radio-disabled' : ''}">
                  <input type="radio" name="editor" value="${i}" ${i === defaultEditorIndex ? 'checked' : ''} ${!insertable[i] ? 'disabled' : ''}>
                  <span>${e.id === 'issue_description' ? '📝 Description' : '💬 Notes'}${!insertable[i] ? ' <em>(not in edit mode)</em>' : ''}</span>
                </label>`).join('')}
            </div>
          </div>` : ''}

          <div class="rci-field">
            <label>Collapse Label</label>
            <input id="rci-label" type="text" placeholder="${settings.collapseLabel}" value="${settings.collapseLabel}">
          </div>

          <div class="rci-field">
            <label>What to collapse</label>
            <div class="rci-tabs">
              <button class="rci-tab active" data-tab="text">✏️ Text</button>
              ${hasFiles ? `<button class="rci-tab" data-tab="files">📎 Attachments</button>` : ''}
            </div>
          </div>

          <!-- TEXT TAB -->
          <div class="rci-pane" id="pane-text">
            <textarea id="rci-text" rows="5" placeholder="Enter the text to put inside the collapse block..."></textarea>
          </div>

          <!-- FILES TAB -->
          ${hasFiles ? `
          <div class="rci-pane rci-hidden" id="pane-files">
            <div class="rci-file-actions">
              <button class="rci-link-btn" id="rci-all">All</button>
              <button class="rci-link-btn" id="rci-none">None</button>
            </div>
            <div id="rci-files">
              ${attachments.map((a, i) => `
                <label class="rci-file-row">
                  <input type="checkbox" class="rci-chk" data-i="${i}">
                  <span class="rci-ftype">${a.isImage ? '🖼️' : '📄'}</span>
                  <span class="rci-fname">${a.name}</span>
                  <span class="rci-fsize">${a.size}</span>
                </label>`).join('')}
            </div>
            <textarea id="rci-file-note" rows="2" placeholder="Optional: extra text to add above the file list..."></textarea>
          </div>` : ''}

          ${warnMsg ? `<div class="rci-warn">${warnMsg}</div>` : ''}
        </div>

        <div id="rci-footer">
          <button id="rci-cancel">Cancel</button>
          <button id="rci-insert" ${!anyInsertable ? 'disabled' : ''}>Insert</button>
        </div>
      </div>`;

    document.body.appendChild(overlay);

    // ── tab switching
    let activeTab = 'text';
    overlay.querySelectorAll('.rci-tab').forEach(tab => {
      tab.addEventListener('click', () => {
        overlay.querySelectorAll('.rci-tab').forEach(t => t.classList.remove('active'));
        overlay.querySelectorAll('.rci-pane').forEach(p => p.classList.add('rci-hidden'));
        tab.classList.add('active');
        activeTab = tab.dataset.tab;
        overlay.querySelector(`#pane-${activeTab}`).classList.remove('rci-hidden');
      });
    });

    // ── select all/none
    overlay.querySelector('#rci-all')?.addEventListener('click', () =>
      overlay.querySelectorAll('.rci-chk').forEach(c => c.checked = true));
    overlay.querySelector('#rci-none')?.addEventListener('click', () =>
      overlay.querySelectorAll('.rci-chk').forEach(c => c.checked = false));

    // ── close
    const close = () => overlay.remove();
    overlay.querySelector('#rci-close').addEventListener('click', close);
    overlay.querySelector('#rci-cancel').addEventListener('click', close);
    overlay.addEventListener('click', e => { if (e.target === overlay) close(); });

    // ── insert
    overlay.querySelector('#rci-insert').addEventListener('click', () => {
      const label = overlay.querySelector('#rci-label').value;

      // pick editor
      let editorIndex = defaultEditorIndex;
      if (multiEditor) {
        const checked = overlay.querySelector('input[name="editor"]:checked');
        editorIndex = checked ? parseInt(checked.value) : defaultEditorIndex;
      }
      const editor = editors[editorIndex];

      let body = '';
      if (activeTab === 'text') {
        body = overlay.querySelector('#rci-text').value;
        if (!body.trim()) { alert('Please enter some text content.'); return; }

      } else {
        const checked = [...overlay.querySelectorAll('.rci-chk:checked')];
        if (!checked.length) { alert('Please select at least one file.'); return; }
        const note = overlay.querySelector('#rci-file-note').value.trim();
        const lines = checked.map(c => {
          const a = attachments[parseInt(c.dataset.i)];
          return a.isImage
            ? `!${a.name}!`
            : `* [[${a.href}|${a.name}]]${a.size ? ' ' + a.size : ''}`;
        }).join('\n');
        body = note ? `${note}\n\n${lines}` : lines;
      }

      prependCollapse(editor, buildCollapse(label, body));
      close();
    });
  }

  // ── Init: always show FAB when editors exist ─────────────────────────────
  function tick() {
    if (!hostMatches()) {
      document.getElementById('rci-fab')?.remove();
      document.getElementById('rci-sub-fab')?.remove();
      document.getElementById('rci-rel-fab')?.remove();
      document.getElementById('rci-overlay')?.remove();
      document.getElementById('rci-sub-overlay')?.remove();
      document.getElementById('rci-rel-overlay')?.remove();
      return;
    }
    if (findEditors().length > 0) {
      ensureFloatingBtn();
    } else {
      document.getElementById('rci-fab')?.remove();
    }
    ensureSubtaskBtn();
    ensureRelatedBtn();
  }

  new MutationObserver(tick).observe(document.body, { childList: true, subtree: true });
})();
