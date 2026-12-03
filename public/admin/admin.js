/* Veyonix Technologies: admin panel */
(function () {
  'use strict';

  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));
  const HEADERS = { 'Content-Type': 'application/json', 'X-Requested-With': 'veyonix-admin' };

  let site = null;
  let messages = [];
  let dirty = false;

  /* ---------- helpers ---------- */

  function el(tag, attrs, children) {
    const node = document.createElement(tag);
    if (attrs) {
      for (const [k, v] of Object.entries(attrs)) {
        if (v === undefined || v === null || v === false) continue;
        if (k === 'text') node.textContent = v;
        else if (k === 'className') node.className = v;
        else if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
        else if (k === 'value') node.value = v;
        else node.setAttribute(k, v === true ? '' : v);
      }
    }
    (children || []).forEach((c) => c && node.appendChild(typeof c === 'string' ? document.createTextNode(c) : c));
    return node;
  }

  const ICONS = {
    up: 'M12 19V5M5 12l7-7 7 7',
    down: 'M12 5v14M19 12l-7 7-7-7',
    edit: 'M4 20h4L19 9l-4-4L4 16v4zM14 6l4 4',
    trash: 'M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13',
  };
  function icon(name) {
    const ns = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', '2');
    svg.setAttribute('stroke-linecap', 'round');
    svg.setAttribute('stroke-linejoin', 'round');
    const p = document.createElementNS(ns, 'path');
    p.setAttribute('d', ICONS[name]);
    svg.appendChild(p);
    return svg;
  }
  function iconBtn(name, label, onclick, disabled) {
    const b = el('button', { type: 'button', className: 'icon-btn', 'aria-label': label, title: label, onclick, disabled });
    b.appendChild(icon(name));
    return b;
  }

  async function api(method, url, body) {
    let res;
    try {
      res = await fetch(url, {
        method,
        headers: HEADERS,
        credentials: 'same-origin',
        body: body === undefined ? undefined : JSON.stringify(body),
      });
    } catch (_) {
      throw new Error('Could not reach the server. Check your connection and try again.');
    }
    let data = null;
    try { data = await res.json(); } catch (_) { /* no body */ }
    if (res.status === 401 && url !== '/api/auth/login') {
      showLogin();
      throw new Error('Your session has ended. Please sign in again.');
    }
    if (!res.ok) throw new Error((data && data.error) || `Request failed (${res.status}).`);
    return data;
  }

  let toastTimer;
  function toast(msg, isError) {
    const t = $('#toast');
    t.textContent = msg;
    t.className = 'toast' + (isError ? ' err' : '');
    t.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { t.hidden = true; }, isError ? 6000 : 2800);
  }

  async function withBusy(button, fn) {
    const label = button.textContent;
    button.disabled = true;
    button.textContent = 'Saving...';
    try { await fn(); } catch (err) { toast(err.message, true); } finally {
      button.disabled = false;
      button.textContent = label;
    }
  }

  function initials(name) {
    return String(name || '').split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join('') || '?';
  }

  function viewHead(title, text, action) {
    return el('div', { className: 'view-head' }, [
      el('div', null, [el('h1', { text: title }), text ? el('p', { text }) : null]),
      action || null,
    ]);
  }

  /* ---------- sign in / out ---------- */

  function showLogin() {
    $('#app-view').hidden = true;
    $('#login-view').hidden = false;
    $('#login-error').hidden = true;
    $('#login-user').focus();
  }

  $('#login-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const err = $('#login-error');
    err.hidden = true;
    const username = $('#login-user').value.trim();
    const password = $('#login-pass').value;
    if (!username || !password) {
      err.textContent = 'Enter your username and password.';
      err.hidden = false;
      return;
    }
    const btn = $('button[type="submit"]', e.target);
    btn.disabled = true;
    try {
      const data = await api('POST', '/api/auth/login', { username, password });
      $('#login-pass').value = '';
      await startApp(data.username);
    } catch (ex) {
      err.textContent = ex.message;
      err.hidden = false;
    } finally {
      btn.disabled = false;
    }
  });

  $('#logout-btn').addEventListener('click', async () => {
    if (dirty && !confirm('You have unsaved changes. Sign out anyway?')) return;
    try { await api('POST', '/api/auth/logout'); } catch (_) { /* ignore */ }
    dirty = false;
    site = null;
    $('#view').textContent = '';
    showLogin();
  });

  async function startApp(username) {
    $('#who').textContent = 'Signed in as ' + username;
    $('#login-view').hidden = true;
    $('#app-view').hidden = false;
    api('GET', '/api/auth/me').then((me) => {
      adminMeta = me || {};
      if (me.warning && !$('#storage-warning')) {
        const b = el('div', { className: 'toast err', text: me.warning });
        b.id = 'storage-warning';
        b.style.cssText = 'position:static;display:block;margin:0 0 12px;max-width:none';
        $('#app-view').prepend(b);
      }
      if (site) render();
    }).catch(() => {});
    await Promise.all([loadSite(), loadMessages()]);
    render();
  }

  async function loadSite() { site = await api('GET', '/api/admin/content'); }
  let adminMeta = {};
  let statuses = {};
  async function loadMessages() {
    const data = await api('GET', '/api/admin/messages');
    messages = data.messages || [];
    statuses = data.statuses || {};
    updateBadge();
  }
  function updateBadge() {
    const n = messages.filter((m) => !m.read).length;
    const b = $('#unread-badge');
    b.textContent = n;
    b.hidden = n === 0;
  }

  /* ---------- navigation ---------- */

  $$('#side-nav button').forEach((b) => b.addEventListener('click', () => {
    const view = b.getAttribute('data-view');
    if (view === currentView()) { document.body.classList.remove('side-open'); return; }
    if (dirty && !confirm('You have unsaved changes. Leave this section without saving?')) return;
    dirty = false;
    document.body.classList.remove('side-open');
    location.hash = view;
  }));

  $('#menu-btn').addEventListener('click', () => {
    const open = document.body.classList.toggle('side-open');
    $('#menu-btn').setAttribute('aria-expanded', String(open));
  });

  window.addEventListener('hashchange', () => { if (site) render(); });
  window.addEventListener('beforeunload', (e) => { if (dirty) { e.preventDefault(); e.returnValue = ''; } });

  function currentView() { return (location.hash.slice(1).split('?')[0]) || 'dashboard'; }

  function render() {
    const view = currentView();
    $$('#side-nav button').forEach((b) => b.classList.toggle('active', b.getAttribute('data-view') === view));
    const host = $('#view');
    host.textContent = '';
    dirty = false;
    window.scrollTo(0, 0);
    if (view === 'dashboard') return renderDashboard(host);
    if (view === 'homepage') return renderHomepage(host);
    if (view === 'about') return renderAbout(host);
    if (view === 'chatbot') return renderChatbot(host);
    if (COLLECTIONS[view] && view !== 'chatKnowledge') return renderCollection(view, host);
    if (view === 'tech') return renderTech(host);
    if (view === 'text') return renderText(host);
    if (view === 'internships') return renderSubmissions('internship', host);
    if (view === 'services') return renderSubmissions('booking', host);
    if (view === 'documents') return renderDocuments(host);
    if (view === 'exports') return renderExports(host);
    if (view === 'messages') return renderMessages(host);
    if (view === 'users') return renderUsers(host);
    if (view === 'settings') return renderSettings(host);
    if (view === 'account') return renderAccount(host);
    location.hash = 'dashboard';
  }

  /* Save company settings: always sends the full settings object with the changed values. */
  async function saveSettings(patch) {
    site.settings = await api('PUT', '/api/admin/settings', Object.assign({}, site.settings, patch));
    return site.settings;
  }

  const illustrationSrc = (p) => '/assets/img/projects/' + (p.illustration || (p.category === 'hardware' ? 'hardware' : 'software')) + '.svg';

  /* ---------- image upload fields ---------- */

  let uploading = 0;

  function readAsDataUrl(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(new Error('Could not read the image.'));
      reader.onload = () => resolve(reader.result);
      reader.readAsDataURL(file);
    });
  }

  /* Shrink large images before uploading: at most 1920 pixels on the longest side,
     saved as WebP (or JPEG where WebP is not supported). Small images are uploaded as they are. */
  const MAX_SIDE = 1920;
  async function compressImage(file) {
    const original = await readAsDataUrl(file);
    const img = await new Promise((resolve, reject) => {
      const i = new Image();
      i.onload = () => resolve(i);
      i.onerror = () => reject(new Error('"' + file.name + '" could not be opened as an image.'));
      i.src = original;
    });
    const big = Math.max(img.naturalWidth, img.naturalHeight) > MAX_SIDE;
    if (!big && file.size <= 600 * 1024) return original;
    const scale = Math.min(1, MAX_SIDE / Math.max(img.naturalWidth, img.naturalHeight));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(img.naturalWidth * scale);
    canvas.height = Math.round(img.naturalHeight * scale);
    canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
    let out = canvas.toDataURL('image/webp', 0.85);
    if (!out.startsWith('data:image/webp')) out = canvas.toDataURL('image/jpeg', 0.85);
    return out.length < original.length ? out : original;
  }

  async function readAndUpload(file) {
    if (!/^image\/(jpeg|png|webp)$/.test(file.type)) throw new Error('Please choose a JPG, PNG or WebP image.');
    if (file.size > 25 * 1024 * 1024) throw new Error('"' + file.name + '" is larger than 25 MB. Please choose a smaller image.');
    uploading += 1;
    try {
      const dataUrl = await compressImage(file);
      if (dataUrl.length * 0.75 > 3 * 1024 * 1024) throw new Error('"' + file.name + '" is still larger than 3 MB after compression. Please choose a smaller image.');
      return (await api('POST', '/api/admin/upload', { dataUrl })).url;
    } finally {
      uploading -= 1;
    }
  }

  /* One image with preview, upload and remove. */
  function imageField(id, value, onChange) {
    let current = value || '';
    const preview = el('div', { className: 'image-preview' });
    const file = el('input', { type: 'file', id, accept: 'image/jpeg,image/png,image/webp' });
    const removeBtn = el('button', { type: 'button', className: 'btn btn-secondary btn-sm', text: 'Remove image' });
    const draw = () => {
      preview.textContent = '';
      if (current) preview.appendChild(el('img', { src: current, alt: '' }));
      else preview.textContent = 'No image';
      removeBtn.hidden = !current;
    };
    removeBtn.addEventListener('click', () => { current = ''; file.value = ''; draw(); if (onChange) onChange(current); });
    file.addEventListener('change', async () => {
      const chosen = file.files && file.files[0];
      if (!chosen) return;
      preview.textContent = 'Uploading...';
      try { current = await readAndUpload(chosen); if (onChange) onChange(current); } catch (err) { toast(err.message, true); }
      file.value = '';
      draw();
    });
    draw();
    return { node: el('div', { className: 'image-field' }, [preview, file, removeBtn]), get: () => current };
  }

  /* Several images (screenshots) with upload, reorder and remove. */
  function galleryField(id, value, max, onChange) {
    let items = Array.isArray(value) ? value.slice() : [];
    const grid = el('div', { className: 'gallery-edit' });
    const file = el('input', { type: 'file', id, accept: 'image/jpeg,image/png,image/webp', multiple: true });
    const status = el('span', { className: 'hint' });
    const draw = () => {
      grid.textContent = '';
      items.forEach((src, i) => {
        grid.appendChild(el('div', { className: 'gallery-item' }, [
          el('img', { src, alt: 'Screenshot ' + (i + 1) }),
          el('div', { className: 'gallery-tools' }, [
            iconBtn('up', 'Move earlier', () => { [items[i - 1], items[i]] = [items[i], items[i - 1]]; draw(); onChange(); }, i === 0),
            iconBtn('trash', 'Remove screenshot', () => { items.splice(i, 1); draw(); onChange(); }),
          ]),
        ]));
      });
      status.textContent = items.length + ' of ' + max + ' screenshots';
      file.disabled = items.length >= max;
    };
    file.addEventListener('change', async () => {
      const files = Array.from(file.files || []).slice(0, max - items.length);
      file.value = '';
      for (const f of files) {
        status.textContent = 'Uploading ' + f.name + '...';
        try { items.push(await readAndUpload(f)); onChange(); } catch (err) { toast(err.message, true); }
      }
      draw();
    });
    draw();
    return { node: el('div', null, [grid, el('div', { className: 'image-field' }, [file, status])]), get: () => items.slice() };
  }

  /* ---------- dashboard ---------- */

  function mailNotice() {
    return el('div', { className: 'panel' }, [
      el('h2', { text: 'Email verification is off' }),
      el('p', { className: 'muted', text: 'No email service is set up on the server, so visitors can apply and book without verifying their email, and "Forgot password" is not available. To turn it on, set SMTP_HOST, SMTP_USER and SMTP_PASS (a Gmail App Password works) or RESEND_API_KEY in Vercel > Settings > Environment Variables and redeploy. See the README.' }),
    ]);
  }

  function googleNotice() {
    return el('div', { className: 'panel' }, [
      el('h2', { text: 'Google sign-in is off' }),
      el('p', { className: 'muted', text: 'To show "Continue with Google" on the website, create an OAuth client in Google Cloud and set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET in Vercel > Settings > Environment Variables, then redeploy. See the README.' }),
    ]);
  }

  function renderDashboard(host) {
    const projects = site.projects;
    const published = projects.filter((p) => p.published !== false);
    const unread = messages.filter((m) => !m.read).length;
    const internships = messages.filter((m) => m.type === 'internship');
    const services = messages.filter((m) => m.type === 'booking');
    const pending = messages.filter((m) => (m.type === 'internship' || m.type === 'booking') && (m.status || 'received') === 'received');
    const gs = adminMeta.sheets || {};
    const sheetsLabel = gs.connected ? (gs.needsReconnect ? 'Reconnect needed' : 'Connected') : 'Not connected';
    const storageLabel = adminMeta.storagePersistent ? ('Persistent (' + (adminMeta.storage || 'file') + ')') : 'Temporary';
    const tgLabel = adminMeta.telegramConfigured ? 'Active' : 'Not configured';

    host.appendChild(viewHead('Overview', 'Live overview of applications, service requests, Google Sheets sync, document storage and Telegram alerts.'));
    const tile = (num, label, view) => el('button', { type: 'button', className: 'tile', onclick: () => { location.hash = view; } }, [
      el('strong', { text: String(num) }), el('span', { text: label }),
    ]);
    host.appendChild(el('div', { className: 'tiles' }, [
      tile(internships.length, 'Internship applications', 'internships'),
      tile(services.length, 'Service requests', 'services'),
      tile(pending.length, 'Pending review', 'internships'),
      tile(unread, 'Unread messages', 'messages'),
      tile(sheetsLabel, 'Google Sheets status', 'exports'),
      tile(storageLabel, 'Document storage', 'documents'),
      tile(tgLabel, 'Telegram integration', 'exports'),
      tile(published.length + ' / ' + projects.length, 'Projects published', 'projects'),
    ]));

    const recent = messages.filter((m) => m.type === 'internship' || m.type === 'booking').slice(0, 6);
    const recentPanel = el('div', { className: 'panel' }, [
      el('div', { className: 'panel-head-row' }, [
        el('h2', { text: 'Recent submissions' }),
        el('div', { className: 'btn-row-inline' }, [
          el('a', { className: 'btn btn-secondary btn-sm', href: '#internships', text: 'Manage internships' }),
          el('a', { className: 'btn btn-secondary btn-sm', href: '#services', text: 'Manage services' }),
        ]),
      ]),
    ]);
    if (!recent.length) {
      recentPanel.appendChild(el('p', { className: 'muted', text: 'No internship applications or service requests received yet.' }));
    } else {
      const tbody = el('tbody');
      recent.forEach((m) => {
        const dt = new Date(m.createdAt).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' });
        const syncText = m.sheets === 'sent' ? 'Synced' : m.sheets === 'failed' ? 'Failed' : 'Pending';
        const syncCls = m.sheets === 'sent' ? 'pill ok' : m.sheets === 'failed' ? 'pill err' : 'pill';
        tbody.appendChild(el('tr', null, [
          el('td', null, [el('strong', { text: m.name }), el('div', { className: 'muted-xs', text: m.email })]),
          el('td', { text: m.type === 'internship' ? 'Internship' : 'Service Request' }),
          el('td', { text: m.type === 'internship' ? (m.fields.area || '-') : (m.fields.service || m.fields.category || '-') }),
          el('td', { text: dt + ' IST' }),
          el('td', { text: (statuses[m.type] && statuses[m.type][m.status || 'received']) || 'Received' }),
          el('td', null, [el('span', { className: syncCls, text: syncText })]),
        ]));
      });
      recentPanel.appendChild(el('div', { className: 'table-wrap' }, [
        el('table', { className: 'data-table' }, [
          el('thead', null, [el('tr', null, [
            el('th', { text: 'Applicant / Customer' }),
            el('th', { text: 'Type' }),
            el('th', { text: 'Track / Service' }),
            el('th', { text: 'Submitted' }),
            el('th', { text: 'Status' }),
            el('th', { text: 'Google Sheets' }),
          ])]),
          tbody,
        ]),
      ]));
    }
    host.appendChild(recentPanel);
    if (site.mailMode === 'off') host.appendChild(mailNotice());
    if (!site.googleEnabled) host.appendChild(googleNotice());
    host.appendChild(el('div', { className: 'panel' }, [
      el('h2', { text: 'Chatbot' }),
      el('p', { className: 'muted', text: site.aiEnabled
        ? 'AI answers are on. The assistant uses Claude with your knowledge base, projects and services.'
        : 'The assistant answers from your knowledge base, projects and services. AI answers are off (no ANTHROPIC_API_KEY on the server).' }),
      el('a', { className: 'btn btn-secondary btn-sm', href: '#chatbot', text: 'Manage chatbot knowledge' }),
    ]));
  }

  /* ---------- homepage ---------- */

  function renderHomepage(host) {
    host.appendChild(viewHead('Homepage', 'The homepage image, featured projects and homepage text. Project statistics are counted automatically from your published projects.'));

    // Image
    const imgPanel = el('div', { className: 'panel' }, [el('h2', { text: 'Homepage image' }),
      el('p', { className: 'muted', text: 'Optional. Replaces the code and circuit illustration next to the main heading. A landscape image around 1200 x 900 pixels works well.' })]);
    const hero = imageField('home-hero', site.settings.heroImage, async (url) => {
      try { await saveSettings({ heroImage: url }); toast(url ? 'Homepage image saved.' : 'Homepage image removed.'); } catch (err) { toast(err.message, true); }
    });
    imgPanel.appendChild(hero.node);
    host.appendChild(imgPanel);

    // Statistics
    const published = site.projects.filter((p) => p.published !== false);
    host.appendChild(el('div', { className: 'panel' }, [
      el('h2', { text: 'Project statistics' }),
      el('p', { className: 'muted', text: 'Shown in the "What we have built" section. To change them, add, remove, publish or unpublish projects. The fourth statistic is text you can edit below.' }),
      el('div', { className: 'tiles' }, [
        el('div', { className: 'tile' }, [el('strong', { text: String(published.length) }), el('span', { text: 'Total projects' })]),
        el('div', { className: 'tile' }, [el('strong', { text: String(published.filter((p) => p.category !== 'hardware').length) }), el('span', { text: 'Software projects' })]),
        el('div', { className: 'tile' }, [el('strong', { text: String(published.filter((p) => p.category !== 'software').length) }), el('span', { text: 'Hardware projects' })]),
      ]),
    ]));

    // Featured projects
    const featPanel = el('div', { className: 'panel' }, [el('h2', { text: 'Featured projects' }),
      el('p', { className: 'muted', text: 'Up to three featured projects are shown on the homepage. Only published projects appear.' })]);
    const list = el('div', { className: 'check-list' });
    site.projects.forEach((p) => {
      const box = el('input', { type: 'checkbox', id: 'feat-' + p.id });
      box.checked = !!p.featured;
      box.addEventListener('change', async () => {
        if (box.checked && site.projects.filter((x) => x.featured).length >= 3) {
          toast('Only three projects can be featured. Untick another project first.', true);
          box.checked = false;
          return;
        }
        box.disabled = true;
        try {
          const updated = await api('PUT', '/api/admin/c/projects/' + encodeURIComponent(p.id), Object.assign({}, p, { featured: box.checked }));
          site.projects = site.projects.map((x) => (x.id === p.id ? updated : x));
          Object.assign(p, updated);
          toast(box.checked ? 'Project featured on the homepage.' : 'Project removed from the homepage.');
        } catch (err) { box.checked = !box.checked; toast(err.message, true); } finally { box.disabled = false; }
      });
      list.appendChild(el('label', { for: 'feat-' + p.id, className: 'check-row' }, [box, el('span', { text: p.title }),
        p.published === false ? el('em', { text: 'Not published' }) : null]));
    });
    featPanel.appendChild(list);
    host.appendChild(featPanel);

    const textHost = el('div');
    host.appendChild(textHost);
    renderText(textHost, 'index', 'Homepage text', 'Headings, introduction, What we do descriptions and other homepage text.');
  }

  /* ---------- about us ---------- */

  function renderAbout(host) {
    const intro = el('div', { className: 'panel' }, [
      el('p', { className: 'muted', text: 'Company introduction, mission, vision and company facts. Team members are managed separately.' }),
      el('a', { className: 'btn btn-secondary btn-sm', href: '#team', text: 'Manage team members' }),
    ]);
    const textHost = el('div');
    host.appendChild(viewHead('About Us', null));
    host.appendChild(intro);
    host.appendChild(textHost);
    renderText(textHost, 'about', null, null);
  }

  /* ---------- chatbot ---------- */

  function renderChatbot(host) {
    const c = site.chatbot;
    host.appendChild(viewHead('Chatbot knowledge', 'Control what VEYONIX AI ASSISTANT says. Project, service and contact answers come automatically from those sections, so you only need to add other topics here.'));

    host.appendChild(el('div', { className: 'panel' }, [
      el('h2', { text: 'How the assistant answers' }),
      el('p', { className: 'muted', text: site.aiEnabled
        ? 'AI answers are ON. Claude writes each reply using only your knowledge base, projects, services and contact details. If the AI service is unavailable, the assistant falls back to matching answers.'
        : 'AI answers are OFF, so the assistant picks the best matching answer from your knowledge base, projects, services and contact details. To turn on AI answers, set ANTHROPIC_API_KEY on the server (see README).' }),
    ]));

    // Settings
    const form = el('form', { className: 'panel', novalidate: true });
    const name = el('input', { id: 'cb-name', type: 'text', value: c.name, maxlength: '60' });
    const welcome = el('textarea', { id: 'cb-welcome', value: c.welcome, rows: '3', maxlength: '600' });
    const suggestions = el('textarea', { id: 'cb-sugg', value: (c.suggestions || []).join('\n'), rows: '4' });
    const enabled = el('input', { id: 'cb-enabled', type: 'checkbox' });
    enabled.checked = c.enabled !== false;
    form.appendChild(el('h2', { text: 'Assistant settings' }));
    form.appendChild(el('div', { className: 'form-grid' }, [
      el('div', { className: 'f' }, [el('label', { for: 'cb-name', text: 'Assistant name' }), name]),
      el('div', { className: 'f check' }, [el('label', { for: 'cb-enabled' }, [enabled, ' Show the chat assistant on the website'])]),
      el('div', { className: 'f full' }, [el('label', { for: 'cb-welcome', text: 'Welcome message' }), welcome]),
      el('div', { className: 'f full' }, [el('label', { for: 'cb-sugg', text: 'Suggested questions' }), suggestions, el('div', { className: 'hint', text: 'One per line, up to six. Shown as buttons when the chat opens.' })]),
    ]));
    const save = el('button', { type: 'submit', className: 'btn btn-primary', text: 'Save settings' });
    form.appendChild(el('div', { className: 'form-actions' }, [save]));
    form.addEventListener('input', () => { dirty = true; });
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      withBusy(save, async () => {
        site.chatbot = await api('PUT', '/api/admin/chatbot', {
          name: name.value, welcome: welcome.value, enabled: enabled.checked,
          suggestions: suggestions.value.split('\n').map((s) => s.trim()).filter(Boolean),
        });
        dirty = false;
        toast('Chatbot settings saved.');
      });
    });
    host.appendChild(form);

    // Test
    const q = el('input', { id: 'cb-test', type: 'text', placeholder: 'Ask a question, for example: What is GHOST?' });
    const out = el('div', { className: 'chat-test-out' });
    const ask = el('button', { type: 'submit', className: 'btn btn-secondary', text: 'Ask' });
    const test = el('form', { className: 'panel' }, [
      el('h2', { text: 'Test the assistant' }),
      el('div', { className: 'chat-test' }, [q, ask]),
      out,
    ]);
    test.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (!q.value.trim()) return;
      ask.disabled = true;
      out.textContent = 'Thinking...';
      try {
        const res = await fetch('/api/chat', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ message: q.value, history: [] }) });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'No answer.');
        out.textContent = '';
        out.appendChild(el('p', { className: 'chat-test-reply', text: data.reply }));
        if (data.actions && data.actions.length) out.appendChild(el('p', { className: 'hint', text: 'Buttons: ' + data.actions.map((a) => a.label).join(', ') }));
        out.appendChild(el('p', { className: 'hint', text: data.mode === 'ai' ? 'Answered by AI.' : 'Answered from matching.' }));
      } catch (err) { out.textContent = err.message; } finally { ask.disabled = false; }
    });
    host.appendChild(test);

    const kbHost = el('div', { className: 'subsection' });
    host.appendChild(kbHost);
    renderCollection('chatKnowledge', kbHost);
  }

  /* ---------- collections ---------- */

  const CATEGORY = { software: 'Software', hardware: 'Hardware', both: 'Software and hardware' };
  const STATUS = { developed: 'Developed', 'in-development': 'In development', prototype: 'Prototype' };

  const COLLECTIONS = {
    projects: {
      title: 'Projects', singular: 'project',
      intro: 'All published projects appear on the Projects page in this order, and each has its own details page. Featured projects also appear on the homepage. Use the arrows to change the order.',
      fields: [
        { key: 'title', label: 'Project name', required: true, full: true },
        { key: 'published', label: 'Published (visible on the website)', type: 'checkbox', default: true },
        { key: 'featured', label: 'Featured on the homepage', type: 'checkbox' },
        { key: 'category', label: 'Category', type: 'select', options: [['software', 'Software'], ['hardware', 'Hardware'], ['both', 'Software and hardware']] },
        { key: 'status', label: 'Development status', type: 'select', options: [['developed', 'Developed'], ['in-development', 'In development'], ['prototype', 'Prototype']] },
        { key: 'summary', label: 'Short introduction', type: 'textarea', full: true, hint: 'One or two lines shown on the project card.' },
        { key: 'problem', label: 'Problem statement', type: 'textarea', full: true, hint: 'The problem this project solves. Leave empty to hide this section.' },
        { key: 'objectives', label: 'Objectives', type: 'list', full: true, hint: 'One objective per line. Leave empty to hide this section.' },
        { key: 'overview', label: 'Project description', type: 'textarea', full: true, rows: 7, hint: 'The full introduction shown on the project details page.' },
        { key: 'features', label: 'Features', type: 'list', full: true, hint: 'One feature per line.' },
        { key: 'techCategory', label: 'Technology category', full: true, hint: 'For example: IoT / Renewable Energy / Embedded Systems' },
        { key: 'tags', label: 'Technologies used (optional)', type: 'tags', full: true, hint: 'Separate with commas, for example: ESP32, Firebase, React. Only list what the project really uses.' },
        { key: 'image', label: 'Cover image (project preview)', type: 'image', full: true, hint: 'A real screenshot or photo. It replaces the illustration on the card and the details page. 16:10 works best.' },
        { key: 'illustration', label: 'Illustration (used when there is no cover image)', type: 'select', options: [['', 'Automatic (by category)'], ['roadside', 'Roadside assistance map'], ['agri', 'Farm to customer'], ['mill', 'Mill and employee records'], ['solar', 'Solar monitoring'], ['curtain', 'Weather and sunlight curtain'], ['curtain-basic', 'Motorised curtain'], ['mesh', 'Offline devices'], ['software', 'General software'], ['hardware', 'General hardware']] },
        { key: 'preview', label: 'Preview caption (optional)', full: true, hint: 'Short text shown under the preview image on the details page.' },
        { key: 'screenshots', label: 'Screenshots', type: 'gallery', max: 12, full: true, hint: 'Real screenshots or photos only, up to 12. Visitors can open them full size.' },
        { key: 'link', label: 'Demo or project link (optional)', type: 'url', full: true, hint: 'Only a real, working address starting with https://. A "View demo" button appears when this is filled in.' },
        { key: 'slug', label: 'Page address (optional)', full: true, hint: 'The end of the project page address, for example "form-linkx". Leave empty to create it from the name.' },
        { key: 'keywords', label: 'Chatbot keywords (optional)', type: 'tags', full: true, hint: 'Words visitors might use for this project, separated by commas. Helps the assistant recognise questions about it.' },
      ],
      rowTitle: (i) => i.title,
      rowMeta: (i) => [CATEGORY[i.category], STATUS[i.status] || '', i.published === false ? 'Not published' : 'Published', i.featured ? 'Featured' : ''].filter(Boolean).join(' | '),
      thumb: (i) => i.image || illustrationSrc(i),
    },
    chatKnowledge: {
      title: 'Knowledge base', singular: 'answer',
      intro: 'Questions the assistant can answer, such as company history, founder and CEO details, internships and common customer questions. The assistant matches visitor questions to the keywords.',
      fields: [
        { key: 'topic', label: 'Topic', required: true, full: true, hint: 'For example: Founder' },
        { key: 'keywords', label: 'Keywords', type: 'tags', required: true, full: true, hint: 'Words and phrases visitors might use, separated by commas. For example: founder, founded by, who started' },
        { key: 'answer', label: 'Answer', type: 'textarea', required: true, full: true, rows: 5, hint: 'Only facts you are happy to publish. Keep it short.' },
        { key: 'showContact', label: 'Show Email, WhatsApp and enquiry buttons with this answer', type: 'checkbox', full: true },
        { key: 'link', label: 'Link (optional)', full: true, hint: 'A page on this site such as /internship.html, or a full https:// address. Shown as a "Learn more" button.' },
      ],
      rowTitle: (i) => i.topic,
      rowMeta: (i) => i.answer,
    },
    team: {
      title: 'Team members', singular: 'team member',
      intro: 'Team members appear on the About Us page in the order shown here, and the chat assistant can answer questions about them. Use "Add team member" to add more people.',
      fields: [
        { key: 'name', label: 'Full name', required: true },
        { key: 'role', label: 'Role', hint: 'For example: Software Engineer' },
        { key: 'bio', label: 'Short bio', type: 'textarea', full: true, hint: 'Two or three sentences about their work and skills.' },
        { key: 'photo', label: 'Photo', type: 'image', full: true, hint: 'A square photo with the face near the centre looks best.' },
        { key: 'linkedin', label: 'LinkedIn profile (optional)', type: 'url', hint: 'For example: https://www.linkedin.com/in/username' },
        { key: 'instagram', label: 'Instagram profile (optional)', type: 'url', hint: 'For example: https://www.instagram.com/username' },
        { key: 'github', label: 'GitHub profile (optional)', type: 'url' },
      ],
      rowTitle: (i) => i.name,
      rowMeta: (i) => i.role || '',
      thumb: (i) => i.photo,
      round: true,
    },
    softwareServices: {
      title: 'Software services', singular: 'software service',
      intro: 'Shown on the Services page, in the list on the Home page and in the Book a Service form.',
      fields: [
        { key: 'title', label: 'Service name', required: true },
        { key: 'description', label: 'Description', type: 'textarea', full: true },
      ],
      rowTitle: (i) => i.title, rowMeta: (i) => i.description || '',
    },
    hardwareServices: {
      title: 'Hardware services', singular: 'hardware service',
      intro: 'Shown on the Services page, in the list on the Home page and in the Book a Service form.',
      fields: [
        { key: 'title', label: 'Service name', required: true },
        { key: 'description', label: 'Description', type: 'textarea', full: true },
      ],
      rowTitle: (i) => i.title, rowMeta: (i) => i.description || '',
    },
    faqs: {
      title: 'FAQs', singular: 'question',
      intro: 'Frequently asked questions shown on the Book a Service page. If the list is empty, the section is hidden.',
      fields: [
        { key: 'question', label: 'Question', required: true, full: true },
        { key: 'answer', label: 'Answer', type: 'textarea', required: true, full: true },
      ],
      rowTitle: (i) => i.question, rowMeta: (i) => i.answer,
    },
  };

  function renderCollection(name, host) {
    const cfg = COLLECTIONS[name];
    const formHost = el('div');
    const listHost = el('div', { className: 'list' });
    host.appendChild(viewHead(cfg.title, cfg.intro,
      el('button', { type: 'button', className: 'btn btn-primary', text: 'Add ' + cfg.singular, onclick: () => openForm(null) })));
    host.appendChild(formHost);
    host.appendChild(listHost);

    function drawList() {
      const items = site[name];
      listHost.textContent = '';
      if (!items.length) {
        listHost.appendChild(el('div', { className: 'empty-state', text: `No ${cfg.title.toLowerCase()} yet. Use "Add ${cfg.singular}" to add the first one.` }));
        return;
      }
      items.forEach((item, idx) => {
        let thumb = null;
        if (cfg.thumb) {
          thumb = el('div', { className: 'thumb' + (cfg.round ? ' round' : '') });
          const src = cfg.thumb(item);
          if (src) thumb.appendChild(el('img', { src, alt: '' }));
          else thumb.textContent = initials(cfg.rowTitle(item));
        }
        listHost.appendChild(el('div', { className: 'row' }, [
          thumb,
          el('div', { className: 'row-main' }, [
            el('div', { className: 'row-title', text: cfg.rowTitle(item) }),
            el('div', { className: 'row-meta', text: cfg.rowMeta(item) }),
          ]),
          el('div', { className: 'row-actions' }, [
            iconBtn('up', 'Move up', () => move(idx, -1), idx === 0),
            iconBtn('down', 'Move down', () => move(idx, 1), idx === items.length - 1),
            iconBtn('edit', 'Edit', () => openForm(item)),
            iconBtn('trash', 'Delete', () => remove(item)),
          ]),
        ]));
      });
    }

    async function move(idx, dir) {
      const ids = site[name].map((i) => i.id);
      const [moved] = ids.splice(idx, 1);
      ids.splice(idx + dir, 0, moved);
      try {
        site[name] = await api('PUT', `/api/admin/c/${name}/order`, { ids });
        drawList();
      } catch (err) { toast(err.message, true); }
    }

    async function remove(item) {
      if (!confirm(`Delete "${cfg.rowTitle(item)}"? This cannot be undone.`)) return;
      try {
        await api('DELETE', `/api/admin/c/${name}/${encodeURIComponent(item.id)}`);
        site[name] = site[name].filter((i) => i.id !== item.id);
        formHost.textContent = '';
        dirty = false;
        drawList();
        toast('Deleted.');
      } catch (err) { toast(err.message, true); }
    }

    function openForm(item) {
      if (dirty && !confirm('Discard the changes you have not saved?')) return;
      formHost.textContent = '';
      const form = el('form', { className: 'panel', novalidate: true });
      form.appendChild(el('h2', { text: item ? 'Edit ' + cfg.singular : 'Add ' + cfg.singular }));
      const grid = el('div', { className: 'form-grid' });
      const getters = {};

      cfg.fields.forEach((f) => {
        const id = 'f-' + name + '-' + f.key;
        const wrap = el('div', { className: 'f' + (f.full ? ' full' : '') });
        wrap.appendChild(el('label', { for: id }, [f.label, f.required ? el('span', { className: 'req', text: ' *' }) : null]));
        const value = item ? item[f.key] : (f.default !== undefined ? f.default : '');

        if (f.type === 'image') {
          const field = imageField(id, value, () => { dirty = true; });
          wrap.appendChild(field.node);
          getters[f.key] = field.get;
        } else if (f.type === 'gallery') {
          const field = galleryField(id, value, f.max || 12, () => { dirty = true; });
          wrap.appendChild(field.node);
          getters[f.key] = field.get;
        } else if (f.type === 'select') {
          const sel = el('select', { id }, f.options.map(([v, l]) => el('option', { value: v, text: l })));
          sel.value = value || f.options[0][0];
          wrap.appendChild(sel);
          getters[f.key] = () => sel.value;
        } else if (f.type === 'textarea' || f.type === 'list') {
          const text = f.type === 'list' ? (value || []).join('\n') : value || '';
          const ta = el('textarea', { id, value: text, rows: f.rows || (f.type === 'list' ? '8' : null) });
          wrap.appendChild(ta);
          getters[f.key] = () => (f.type === 'list' ? ta.value.split('\n').map((s) => s.trim()).filter(Boolean) : ta.value);
        } else if (f.type === 'checkbox') {
          wrap.textContent = '';
          wrap.classList.add('check');
          const box = el('input', { id, type: 'checkbox' });
          box.checked = value === true;
          wrap.appendChild(el('label', { for: id }, [box, ' ' + f.label]));
          getters[f.key] = () => box.checked;
        } else {
          const input = el('input', {
            id,
            type: f.type === 'url' ? 'url' : 'text',
            value: f.type === 'tags' ? (value || []).join(', ') : value || '',
            placeholder: f.type === 'url' ? 'https://' : null,
          });
          wrap.appendChild(input);
          getters[f.key] = () => (f.type === 'tags' ? input.value.split(',').map((s) => s.trim()).filter(Boolean) : input.value);
        }
        if (f.hint) wrap.appendChild(el('div', { className: 'hint', text: f.hint }));
        grid.appendChild(wrap);
      });

      form.appendChild(grid);
      const save = el('button', { type: 'submit', className: 'btn btn-primary', text: item ? 'Save changes' : 'Add ' + cfg.singular });
      const cancel = el('button', {
        type: 'button', className: 'btn btn-secondary', text: 'Cancel',
        onclick: () => {
          if (dirty && !confirm('Discard the changes you have not saved?')) return;
          dirty = false;
          formHost.textContent = '';
        },
      });
      form.appendChild(el('div', { className: 'form-actions' }, [save, cancel]));
      form.addEventListener('input', () => { dirty = true; });

      form.addEventListener('submit', (e) => {
        e.preventDefault();
        if (uploading) { toast('Please wait for the image to finish uploading.', true); return; }
        const body = {};
        for (const f of cfg.fields) body[f.key] = getters[f.key]();
        const missing = cfg.fields.find((f) => f.required && !String(body[f.key] || '').trim());
        if (missing) { toast(missing.label + ' is required.', true); return; }
        withBusy(save, async () => {
          if (item) {
            const updated = await api('PUT', `/api/admin/c/${name}/${encodeURIComponent(item.id)}`, body);
            site[name] = site[name].map((i) => (i.id === item.id ? updated : i));
          } else {
            const created = await api('POST', `/api/admin/c/${name}`, body);
            if (name === 'projects') site[name].unshift(created);
            else site[name].push(created);
          }
          dirty = false;
          formHost.textContent = '';
          drawList();
          toast('Saved. The website is updated.');
        });
      });

      formHost.appendChild(form);
      const first = $('input, textarea, select', form);
      if (first) first.focus();
      form.scrollIntoView({ block: 'start' });
    }

    drawList();
  }

  /* ---------- tools and technologies ---------- */

  function renderTech(host) {
    host.appendChild(viewHead('Tools and technologies', 'Shown in the "Tools and platforms we work with" section on the homepage. Write one item per line.'));
    const form = el('form', { className: 'panel' });
    const sw = el('textarea', { id: 't-sw', value: site.softwareTech.join('\n'), rows: '12' });
    const hw = el('textarea', { id: 't-hw', value: site.hardwareTech.join('\n'), rows: '12' });
    form.appendChild(el('div', { className: 'form-grid' }, [
      el('div', { className: 'f' }, [el('label', { for: 't-sw', text: 'Software' }), sw]),
      el('div', { className: 'f' }, [el('label', { for: 't-hw', text: 'Hardware' }), hw]),
    ]));
    const save = el('button', { type: 'submit', className: 'btn btn-primary', text: 'Save' });
    form.appendChild(el('div', { className: 'form-actions' }, [save]));
    form.addEventListener('input', () => { dirty = true; });
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const lines = (t) => t.value.split('\n').map((s) => s.trim()).filter(Boolean);
      withBusy(save, async () => {
        const res = await api('PUT', '/api/admin/lists', { softwareTech: lines(sw), hardwareTech: lines(hw) });
        site.softwareTech = res.softwareTech;
        site.hardwareTech = res.hardwareTech;
        dirty = false;
        toast('Saved. The website is updated.');
      });
    });
    host.appendChild(form);
  }

  /* ---------- page text ---------- */

  const PAGES = [
    ['index', 'Home'], ['about', 'About Us'], ['projects', 'Projects'], ['services', 'Services'],
    ['internship', 'Internship'], ['contact', 'Contact'], ['book', 'Book a Service'], ['privacy', 'Privacy Policy'], ['terms', 'Terms and Conditions'],
  ];

  /* Edit page text. With fixedPage set, edits just that page (used by Homepage and About Us). */
  function renderText(host, fixedPage, title, intro) {
    const select = el('select', { id: 'page-select' }, PAGES.map(([v, l]) => el('option', { value: v, text: l })));
    if (fixedPage) {
      select.value = fixedPage;
      if (title) host.appendChild(el('h2', { className: 'section-title', text: title }));
      if (intro) host.appendChild(el('p', { className: 'muted', text: intro + ' To go back to the original wording, empty a field and save.' }));
    } else {
      host.appendChild(viewHead('All page text', 'Edit the headings and paragraphs on every page. To go back to the original wording, empty the field and save.'));
      host.appendChild(el('div', { className: 'panel' }, [
        el('div', { className: 'f', style: 'max-width:320px' }, [el('label', { for: 'page-select', text: 'Page' }), select]),
      ]));
    }
    const formHost = el('div');
    host.appendChild(formHost);

    let lastPage = select.value;
    select.addEventListener('change', () => {
      if (dirty && !confirm('You have unsaved changes on this page. Switch anyway?')) { select.value = lastPage; return; }
      dirty = false;
      lastPage = select.value;
      load(select.value);
    });

    async function load(page) {
      formHost.textContent = '';
      formHost.appendChild(el('p', { className: 'muted', text: 'Loading...' }));
      let doc;
      try {
        const res = await fetch('/' + page + '.html', { cache: 'no-store' });
        if (!res.ok) throw new Error();
        doc = new DOMParser().parseFromString(await res.text(), 'text/html');
      } catch (_) {
        formHost.textContent = '';
        formHost.appendChild(el('p', { className: 'alert alert-err', text: 'Could not load this page. Please try again.' }));
        return;
      }
      const seen = new Set();
      const fields = [];
      $$('[data-text]', doc).forEach((node) => {
        const key = node.getAttribute('data-text');
        if (seen.has(key)) return;
        seen.add(key);
        fields.push({ key, label: node.getAttribute('data-label') || key, def: node.textContent.replace(/\s+/g, ' ').trim() });
      });

      const form = el('form', { className: 'panel' });
      const inputs = [];
      fields.forEach((f, i) => {
        const id = 'tx-' + i;
        const override = site.text[f.key];
        const value = override || f.def;
        const control = value.length > 80 ? el('textarea', { id, value }) : el('input', { id, type: 'text', value });
        const wrap = el('div', { className: 'f text-group' + (override ? ' changed' : '') }, [el('label', { for: id, text: f.label }), control]);
        if (f.key.startsWith('cta.') || f.key.startsWith('footer.') || f.key.startsWith('projects.')) {
          wrap.appendChild(el('div', { className: 'hint', text: 'This text appears on more than one page.' }));
        }
        inputs.push({ f, control });
        form.appendChild(wrap);
      });
      const save = el('button', { type: 'submit', className: 'btn btn-primary', text: 'Save page text' });
      form.appendChild(el('div', { className: 'form-actions' }, [save, el('a', { className: 'btn btn-secondary', href: '/' + (page === 'index' ? '' : page + '.html'), target: '_blank', rel: 'noopener', text: 'Open page' })]));
      form.addEventListener('input', () => { dirty = true; });
      form.addEventListener('submit', (e) => {
        e.preventDefault();
        const next = Object.assign({}, site.text);
        inputs.forEach(({ f, control }) => {
          const v = control.value.replace(/\s+/g, ' ').trim();
          if (!v || v === f.def) delete next[f.key];
          else next[f.key] = v;
        });
        withBusy(save, async () => {
          site.text = await api('PUT', '/api/admin/text', { text: next });
          dirty = false;
          toast('Saved. The website is updated.');
          load(page);
        });
      });
      formHost.textContent = '';
      formHost.appendChild(form);
    }

    load(select.value);
  }

  /* ---------- company details ---------- */

  function renderSettings(host) {
    host.appendChild(viewHead('Company information', 'Contact details, social links and logo. Used in the header, footer, Contact page and chatbot. Leave a field empty to hide it. The company introduction, mission and vision are edited in About Us.'));

    const logoPanel = el('div', { className: 'panel' }, [el('h2', { text: 'Company logo' }),
      el('p', { className: 'muted', text: 'Your official logo is used by default. Upload a different logo only if you want to replace it in the header, homepage and footer. A PNG with a dark or transparent background, about 3:1 in shape, works best. The browser tab icon is not changed.' })]);
    const logo = imageField('s-logo', site.settings.logo, async (url) => {
      try { await saveSettings({ logo: url }); toast(url ? 'Logo saved.' : 'Logo removed. The official logo is used again.'); } catch (err) { toast(err.message, true); }
    });
    logoPanel.appendChild(logo.node);
    host.appendChild(logoPanel);

    const fields = [
      ['email', 'Email address', 'email'], ['phone', 'Phone number', 'text'],
      ['whatsapp', 'WhatsApp number', 'text', 'Include the country code, for example +91 9597693310. Used for all WhatsApp buttons.'],
      ['instagram', 'Instagram', 'url'],
      ['address', 'Address', 'text'], ['hours', 'Working hours', 'text', 'For example: Monday to Saturday, 9:30 AM to 6:30 PM'],
      ['linkedin', 'LinkedIn page', 'url'], ['github', 'GitHub', 'url'],
      ['notifyEmail', 'Alert email (internship & booking notifications)', 'email', 'Where new internship applications and project bookings are emailed (defaults to your company email). Requires SMTP or Resend configured on the server.'],
      ['notifyWebhookUrl', 'Instant alert webhook URL (ntfy.sh / Discord / Slack)', 'url', 'Optional. Paste an ntfy.sh topic URL (e.g. https://ntfy.sh/veyonix-alerts), Discord webhook, or Slack webhook to get instant alerts on every booking or internship application.'],
      ['notifyWhatsappRecipients', 'CEO WhatsApp alert numbers (4 CEOs)', 'text', 'Comma-separated list for private WhatsApp alerts on internship/service submissions. For CallMeBot: 919597693310:APIKEY, ... For Meta Cloud API: 919597693310, ...'],
    ];
    const form = el('form', { className: 'panel', novalidate: true });
    const grid = el('div', { className: 'form-grid' });
    const inputs = {};
    fields.forEach(([key, label, type, hint]) => {
      const input = el('input', { id: 's-' + key, type, value: site.settings[key] || '', placeholder: type === 'url' ? 'https://' : null });
      inputs[key] = input;
      grid.appendChild(el('div', { className: 'f' + (key === 'address' || key === 'notifyWebhookUrl' || key === 'notifyWhatsappRecipients' ? ' full' : '') }, [
        el('label', { for: 's-' + key, text: label }), input, hint ? el('div', { className: 'hint', text: hint }) : null,
      ]));
    });
    form.appendChild(grid);
    const save = el('button', { type: 'submit', className: 'btn btn-primary', text: 'Save' });
    const testAlert = el('button', {
      type: 'button', className: 'btn btn-secondary', text: 'Send test alert',
      onclick: async () => {
        try {
          const out = await api('POST', '/api/admin/notify/test', {});
          const r = out.result || {};
          if (r.email === 'sent' || r.webhook === 'sent' || r.whatsapp === 'sent' || r.telegram === 'sent') {
            toast(`Test alert sent (email: ${r.email}, webhook: ${r.webhook}, whatsapp: ${r.whatsapp}, telegram: ${r.telegram}).`);
          } else if (r.email === 'failed' || r.webhook === 'failed' || r.whatsapp === 'failed' || r.telegram === 'failed' || out.telegramConfigured) {
            toast(`Test alert failed (email: ${r.email}, webhook: ${r.webhook}, whatsapp: ${r.whatsapp}, telegram: ${r.telegram}). Check server logs for details.`, true);
          } else {
            toast('No alert channel active yet. Configure SMTP/Resend, a webhook URL, WhatsApp numbers, or Telegram environment variables first.', true);
          }
        } catch (err) { toast(err.message, true); }
      },
    });
    form.appendChild(el('div', { className: 'form-actions' }, [save, testAlert]));
    form.addEventListener('input', () => { dirty = true; });
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const body = {};
      Object.entries(inputs).forEach(([k, i]) => { body[k] = i.value.trim(); });
      withBusy(save, async () => {
        await saveSettings(body);
        dirty = false;
        toast('Saved. The website is updated.');
      });
    });
    host.appendChild(form);
  }

  /* ---------- internships & service requests tables ---------- */

  function renderSubmissions(type, host) {
    const isIntern = type === 'internship';
    const title = isIntern ? 'Internship management' : 'Service requests';
    const intro = isIntern
      ? 'Review internship applications, update statuses, download resumes and export to Excel.'
      : 'Review customer service requests, update statuses, download briefs and export to Excel.';
    const excelHref = isIntern ? '/api/admin/export/internships.xlsx' : '/api/admin/export/services.xlsx';
    const excelLabel = isIntern ? 'DOWNLOAD INTERNSHIP EXCEL' : 'DOWNLOAD SERVICE EXCEL';

    let searchTerm = '';
    let statusFilter = 'all';

    const syncBtn = el('button', {
      type: 'button',
      className: 'btn btn-secondary',
      text: 'Sync failed to Google Sheets',
      onclick: async () => {
        await withBusy(syncBtn, async () => {
          const res = await api('POST', '/api/admin/sheets/retry', {});
          await loadMessages();
          draw();
          toast(`Google Sheets sync: ${res.synced} synced, ${res.failed} failed.`);
        });
      },
    });
    const refreshBtn = el('button', {
      type: 'button',
      className: 'btn btn-secondary',
      text: 'Refresh',
      onclick: async () => {
        try { await loadMessages(); draw(); toast('Records refreshed.'); } catch (err) { toast(err.message, true); }
      },
    });
    const actions = el('div', { className: 'btn-row-inline' }, [
      el('a', { className: 'btn btn-primary', href: excelHref, text: excelLabel }),
      syncBtn,
      refreshBtn,
    ]);
    host.appendChild(viewHead(title, intro, actions));

    const searchInput = el('input', {
      type: 'search',
      className: 'search-input',
      placeholder: isIntern ? 'Search by name, email, phone, track or college...' : 'Search by name, email, phone, service or organisation...',
      'aria-label': 'Search records',
    });
    const statusSel = el('select', { className: 'status-select', 'aria-label': 'Filter by status' }, [
      el('option', { value: 'all', text: 'All statuses' }),
      ...Object.entries(statuses[type] || {}).map(([v, l]) => el('option', { value: v, text: l })),
    ]);
    searchInput.addEventListener('input', () => { searchTerm = searchInput.value.trim().toLowerCase(); draw(); });
    statusSel.addEventListener('change', () => { statusFilter = statusSel.value; draw(); });

    host.appendChild(el('div', { className: 'toolbar-row' }, [searchInput, statusSel]));
    const box = el('div');
    host.appendChild(box);

    function syncBadge(m) {
      if (m.sheets === 'sent') return el('span', { className: 'pill ok', text: 'Synced' });
      if (m.sheets === 'failed') {
        const retryBtn = el('button', {
          type: 'button',
          className: 'btn btn-secondary btn-xs',
          text: 'Retry',
          onclick: async () => {
            await withBusy(retryBtn, async () => {
              const res = await api('POST', '/api/admin/sheets/retry', { id: m.id });
              await loadMessages();
              draw();
              toast(res.synced ? 'Synced to Google Sheets.' : 'Sync failed. Check Google Sheets connection.', !res.synced);
            });
          },
        });
        return el('div', { className: 'sync-cell' }, [
          el('span', { className: 'pill err', text: 'Failed', title: m.sheetsError || '' }),
          retryBtn,
        ]);
      }
      return el('span', { className: 'pill', text: m.sheets === 'disconnected' ? 'Not connected' : 'Pending' });
    }

    function draw() {
      box.textContent = '';
      const rows = messages.filter((m) => {
        if (m.type !== type) return false;
        if (statusFilter !== 'all' && (m.status || 'received') !== statusFilter) return false;
        if (searchTerm) {
          const hay = [m.name, m.email, m.phone, m.message, ...Object.values(m.fields || {})].join(' ').toLowerCase();
          if (!hay.includes(searchTerm)) return false;
        }
        return true;
      });
      if (!rows.length) {
        box.appendChild(el('div', { className: 'panel empty-state', text: isIntern ? 'No internship applications match this filter.' : 'No service requests match this filter.' }));
        return;
      }

      const tbody = el('tbody');
      rows.forEach((m) => {
        const f = m.fields || {};
        const dt = new Date(m.createdAt).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' });
        const sel = el('select', { className: 'status-select', 'aria-label': 'Status' },
          Object.entries(statuses[type] || {}).map(([v, l]) => el('option', { value: v, text: l })));
        sel.value = m.status || 'received';
        sel.addEventListener('change', async () => {
          sel.disabled = true;
          try {
            const updated = await api('PATCH', '/api/admin/messages/' + encodeURIComponent(m.id), { status: sel.value });
            messages = messages.map((x) => (x.id === m.id ? updated : x));
            updateBadge();
            toast('Status updated.');
          } catch (err) {
            sel.value = m.status || 'received';
            toast(err.message, true);
          } finally {
            sel.disabled = false;
          }
        });

        const docsEl = (m.attachments && m.attachments.length)
          ? el('div', { className: 'doc-links' }, m.attachments.map((a) => el('a', {
            href: '/api/admin/attachments/' + encodeURIComponent(a.id),
            download: a.name,
            className: 'doc-chip',
            text: a.name,
          })))
          : el('span', { className: 'muted-xs', text: 'None' });

        const detailsCell = isIntern
          ? el('td', null, [
            el('strong', { text: f.area || '-' }),
            el('div', { className: 'muted-xs', text: [f.college, f.course, f.year].filter(Boolean).join(' • ') }),
            el('div', { className: 'msg-snippet', text: m.message }),
          ])
          : el('td', null, [
            el('strong', { text: f.service || f.category || '-' }),
            el('div', { className: 'muted-xs', text: [f.category, f.timeline, f.date ? 'Call: ' + f.date : ''].filter(Boolean).join(' • ') }),
            el('div', { className: 'msg-snippet', text: m.message }),
          ]);

        const contactCell = el('td', null, [
          el('strong', { text: m.name }),
          el('div', { className: 'muted-xs' }, [el('a', { href: 'mailto:' + m.email, text: m.email })]),
          m.phone ? el('div', { className: 'muted-xs' }, [el('a', { href: 'tel:' + m.phone.replace(/[^\d+]/g, ''), text: m.phone })]) : null,
          !isIntern && f.organisation ? el('div', { className: 'muted-xs', text: f.organisation }) : null,
        ]);

        tbody.appendChild(el('tr', null, [
          contactCell,
          detailsCell,
          el('td', { text: dt + ' IST' }),
          el('td', null, [sel]),
          el('td', null, [docsEl]),
          el('td', null, [syncBadge(m)]),
        ]));
      });

      box.appendChild(el('div', { className: 'panel table-wrap' }, [
        el('table', { className: 'data-table' }, [
          el('thead', null, [el('tr', null, [
            el('th', { text: isIntern ? 'Applicant' : 'Customer' }),
            el('th', { text: isIntern ? 'Track & Education' : 'Service Details' }),
            el('th', { text: 'Submitted (IST)' }),
            el('th', { text: 'Status' }),
            el('th', { text: isIntern ? 'Resume / Docs' : 'Documents' }),
            el('th', { text: 'Google Sheets' }),
          ])]),
          tbody,
        ]),
      ]));
    }

    draw();
  }

  /* ---------- document management ---------- */

  function renderDocuments(host) {
    let docs = [];
    let storageInfo = '';
    let searchTerm = '';
    let typeFilter = 'all';

    const refreshBtn = el('button', { type: 'button', className: 'btn btn-secondary', text: 'Refresh', onclick: () => loadDocs() });
    host.appendChild(viewHead('Document management', 'All resumes and supporting files uploaded through internship and service forms. Files are protected and only downloadable by signed-in admins.', refreshBtn));

    const searchInput = el('input', {
      type: 'search',
      className: 'search-input',
      placeholder: 'Search by file name, applicant name or email...',
      'aria-label': 'Search documents',
    });
    const typeSel = el('select', { className: 'status-select', 'aria-label': 'Filter by submission type' }, [
      el('option', { value: 'all', text: 'All submissions' }),
      el('option', { value: 'internship', text: 'Internship applications' }),
      el('option', { value: 'booking', text: 'Service requests' }),
    ]);
    searchInput.addEventListener('input', () => { searchTerm = searchInput.value.trim().toLowerCase(); draw(); });
    typeSel.addEventListener('change', () => { typeFilter = typeSel.value; draw(); });

    const metaBanner = el('div', { className: 'panel', style: 'padding:14px 18px' });
    host.appendChild(metaBanner);
    host.appendChild(el('div', { className: 'toolbar-row' }, [searchInput, typeSel]));
    const box = el('div');
    host.appendChild(box);

    async function loadDocs() {
      box.textContent = '';
      box.appendChild(el('div', { className: 'panel empty-state', text: 'Loading documents...' }));
      try {
        const res = await api('GET', '/api/admin/attachments');
        docs = res.documents || [];
        storageInfo = res.persistent
          ? `Persistent storage active (${res.storage === 'redis' ? 'Upstash Redis cloud storage' : 'server data/attachments directory'}).`
          : 'Temporary memory storage: configure Redis for persistence across deploys.';
        metaBanner.textContent = storageInfo + ` Total stored documents: ${docs.length}.`;
        draw();
      } catch (err) {
        box.textContent = '';
        box.appendChild(el('div', { className: 'panel empty-state', text: err.message }));
      }
    }

    function fmtBytes(n) {
      return n < 1048576 ? Math.max(1, Math.round(n / 1024)) + ' KB' : (n / 1048576).toFixed(1) + ' MB';
    }

    function draw() {
      box.textContent = '';
      const filtered = docs.filter((d) => {
        if (typeFilter !== 'all' && d.submissionType !== typeFilter) return false;
        if (searchTerm) {
          const hay = [d.name, d.applicantName, d.applicantEmail, d.mime, d.messageId].join(' ').toLowerCase();
          if (!hay.includes(searchTerm)) return false;
        }
        return true;
      });
      if (!filtered.length) {
        box.appendChild(el('div', { className: 'panel empty-state', text: 'No documents found.' }));
        return;
      }
      const tbody = el('tbody');
      filtered.forEach((d) => {
        const dt = new Date(d.createdAt).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' });
        tbody.appendChild(el('tr', null, [
          el('td', null, [el('strong', { text: d.name }), el('div', { className: 'muted-xs', text: fmtBytes(d.size) })]),
          el('td', { text: d.mime }),
          el('td', { text: d.submissionType === 'internship' ? 'Internship' : d.submissionType === 'booking' ? 'Service Request' : d.submissionType }),
          el('td', null, [el('strong', { text: d.applicantName }), el('div', { className: 'muted-xs', text: d.applicantEmail })]),
          el('td', { text: dt + ' IST' }),
          el('td', null, [
            el('a', {
              className: 'btn btn-primary btn-sm',
              href: '/api/admin/attachments/' + encodeURIComponent(d.id),
              download: d.name,
              text: 'Download',
            }),
          ]),
        ]));
      });
      box.appendChild(el('div', { className: 'panel table-wrap' }, [
        el('table', { className: 'data-table' }, [
          el('thead', null, [el('tr', null, [
            el('th', { text: 'Document' }),
            el('th', { text: 'File type' }),
            el('th', { text: 'Category' }),
            el('th', { text: 'Applicant / Customer' }),
            el('th', { text: 'Uploaded (IST)' }),
            el('th', { text: 'Action' }),
          ])]),
          tbody,
        ]),
      ]));
    }

    loadDocs();
  }

  /* ---------- exports, Google Sheets & Telegram reports ---------- */

  function renderExports(host) {
    const queryStr = location.hash.split('?')[1] || '';
    const q = new URLSearchParams(queryStr);
    if (q.get('google') === 'connected') toast('Google account connected and spreadsheet created.');
    else if (q.get('google_error')) toast('Google connection error: ' + q.get('google_error'), true);

    host.appendChild(viewHead('Exports & Google Sheets', 'Connect your Google account for automatic spreadsheet sync, download Excel (.xlsx) reports, and manage 24-hour Telegram reports.'));

    // 1. Google Sheets Panel
    const gsPanel = el('div', { className: 'panel' }, [el('h2', { text: 'Google Sheets integration' })]);
    const gsBody = el('div');
    gsPanel.appendChild(gsBody);
    host.appendChild(gsPanel);

    async function drawGoogleStatus() {
      gsBody.textContent = 'Checking Google Sheets status...';
      try {
        const gs = await api('GET', '/api/admin/google/status');
        adminMeta.sheets = gs;
        gsBody.textContent = '';

        const internAll = messages.filter((m) => m.type === 'internship');
        const internSynced = internAll.filter((m) => m.sheets === 'sent').length;
        const internFailed = internAll.filter((m) => m.sheets === 'failed').length;
        const svcAll = messages.filter((m) => m.type === 'booking');
        const svcSynced = svcAll.filter((m) => m.sheets === 'sent').length;
        const svcFailed = svcAll.filter((m) => m.sheets === 'failed').length;

        const total = internAll.length + svcAll.length;
        const synced = internSynced + svcSynced;
        const failed = internFailed + svcFailed;

        const statusBadge = gs.connected
          ? (gs.needsReconnect ? el('span', { className: 'pill err', text: 'Reconnect required' }) : el('span', { className: 'pill ok', text: 'Connected' }))
          : el('span', { className: 'pill', text: 'Disconnected' });

        gsBody.appendChild(el('div', { className: 'status-row' }, [
          el('span', { text: 'Google account status: ' }),
          statusBadge,
          gs.email ? el('span', { className: 'muted', text: ` (${gs.email})` }) : null,
        ]));

        if (!gs.oauthConfigured) {
          gsBody.appendChild(el('p', {
            className: 'muted',
            text: 'Google OAuth credentials are not configured on the server. Set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET (or GOOGLE_SHEETS_CLIENT_ID and GOOGLE_SHEETS_CLIENT_SECRET) in your environment variables.',
          }));
        }

        if (gs.spreadsheetUrl) {
          gsBody.appendChild(el('p', { className: 'muted' }, [
            'Live Google Spreadsheet: ',
            el('a', { href: gs.spreadsheetUrl, target: '_blank', rel: 'noopener noreferrer', text: 'VEYONIX TECHNOLOGIES – FORM RESPONSES' }),
          ]));
        }

        if (gs.lastError) {
          gsBody.appendChild(el('p', { className: 'toast err', style: 'position:static;display:block;margin:10px 0;max-width:none', text: 'Last sync error: ' + gs.lastError }));
        }

        // Per-worksheet status table
        const wsStatusBadge = (count, syncedCount, failedCount) => {
          if (!gs.connected) return el('span', { className: 'pill', text: 'Waiting for Google connection' });
          if (failedCount > 0) return el('span', { className: 'pill err', text: `${failedCount} failed` });
          if (count === 0 || syncedCount === count) return el('span', { className: 'pill ok', text: 'Synced & Ready' });
          return el('span', { className: 'pill', text: `${count - syncedCount} pending` });
        };

        gsBody.appendChild(el('div', { className: 'table-wrap', style: 'margin:12px 0' }, [
          el('table', { className: 'data-table' }, [
            el('thead', null, [el('tr', null, [
              el('th', { text: 'Worksheet / Tab' }),
              el('th', { text: 'Records' }),
              el('th', { text: 'Synced' }),
              el('th', { text: 'Failed' }),
              el('th', { text: 'Worksheet Status' }),
            ])]),
            el('tbody', null, [
              el('tr', null, [
                el('td', null, [el('strong', { text: 'Internship Applications' })]),
                el('td', { text: String(internAll.length) }),
                el('td', { text: String(internSynced) }),
                el('td', { text: String(internFailed) }),
                el('td', null, [wsStatusBadge(internAll.length, internSynced, internFailed)]),
              ]),
              el('tr', null, [
                el('td', null, [el('strong', { text: 'Service Requests' })]),
                el('td', { text: String(svcAll.length) }),
                el('td', { text: String(svcSynced) }),
                el('td', { text: String(svcFailed) }),
                el('td', null, [wsStatusBadge(svcAll.length, svcSynced, svcFailed)]),
              ]),
            ]),
          ]),
        ]));

        gsBody.appendChild(el('p', { className: 'muted', text: `Overall sync summary: ${synced} of ${total} submissions synced, ${failed} failed.` }));

        const btnRow = el('div', { className: 'btn-row-inline', style: 'margin-top:14px' });
        if (gs.oauthConfigured) {
          btnRow.appendChild(el('a', {
            className: 'btn btn-primary',
            href: '/api/admin/google/start',
            text: gs.connected ? 'Reconnect Google Account' : 'Connect Google Account',
          }));
        }
        if (gs.connected) {
          const retryBtn = el('button', {
            type: 'button',
            className: 'btn btn-secondary',
            text: 'Sync / Retry Failed Records',
            onclick: async () => {
              await withBusy(retryBtn, async () => {
                const res = await api('POST', '/api/admin/sheets/retry', {});
                await loadMessages();
                await drawGoogleStatus();
                toast(`Google Sheets sync complete: ${res.synced} synced, ${res.failed} failed.`);
              });
            },
          });
          const discBtn = el('button', {
            type: 'button',
            className: 'btn btn-danger',
            text: 'Disconnect Google Account',
            onclick: async () => {
              if (!confirm('Disconnect Google Sheets? Existing database records will remain safe, and new submissions will queue until you reconnect.')) return;
              await withBusy(discBtn, async () => {
                await api('POST', '/api/admin/google/disconnect', {});
                await drawGoogleStatus();
                toast('Google account disconnected.');
              });
            },
          });
          btnRow.appendChild(retryBtn);
          btnRow.appendChild(discBtn);
        }
        gsBody.appendChild(btnRow);
      } catch (err) {
        gsBody.textContent = err.message;
      }
    }
    drawGoogleStatus();

    // 2. Excel Export Management Panel
    host.appendChild(el('div', { className: 'panel' }, [
      el('h2', { text: 'Excel (.xlsx) export management' }),
      el('p', { className: 'muted', text: 'Download formatted .xlsx Excel workbooks at any time with all latest submissions, column headings and statuses.' }),
      el('div', { className: 'btn-row-inline', style: 'margin-top:14px' }, [
        el('a', { className: 'btn btn-primary', href: '/api/admin/export/internships.xlsx', text: 'Download Internship Applications (.xlsx)' }),
        el('a', { className: 'btn btn-primary', href: '/api/admin/export/services.xlsx', text: 'Download Service Requests (.xlsx)' }),
        el('a', { className: 'btn btn-secondary', href: '/api/admin/export/all.xlsx', text: 'Download All Records (.xlsx)' }),
      ]),
    ]));

    // 3. Telegram 24-Hour Report Panel
    const dr = adminMeta.dailyReport || {};
    const tgPanel = el('div', { className: 'panel' }, [
      el('h2', { text: 'Telegram 24-hour automated report (IST)' }),
      el('p', { className: 'muted', text: adminMeta.telegramConfigured
        ? 'Telegram bot is active. Automated daily reports with both .xlsx Excel attachments are scheduled for 09:00 AM IST.'
        : 'Telegram bot is not configured (set TELEGRAM_BOT_TOKEN and TELEGRAM_GROUP_ID on the server).' }),
      dr.lastSentAt
        ? el('p', { className: 'muted', text: `Last automated report sent: ${new Date(dr.lastSentAt).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })} IST (${dr.lastDate})` })
        : null,
    ]);
    const sendNowBtn = el('button', {
      type: 'button',
      className: 'btn btn-primary',
      text: 'Send 24-Hour Report to Telegram Now',
      onclick: async () => {
        await withBusy(sendNowBtn, async () => {
          const res = await api('POST', '/api/admin/telegram/daily-report', { dryRun: false });
          toast(`24-hour report & ${res.attachments.length} Excel files sent to Telegram.`);
        });
      },
    });
    const dryRunBtn = el('button', {
      type: 'button',
      className: 'btn btn-secondary',
      text: 'Preview Report (Safe Dry-Run)',
      onclick: async () => {
        await withBusy(dryRunBtn, async () => {
          const res = await api('POST', '/api/admin/telegram/daily-report', { dryRun: true });
          preview.hidden = false;
          preview.textContent = res.summary + '\n\nAttachments:\n' + res.attachments.map((a) => `- ${a.filename} (${a.bytes} bytes)`).join('\n');
          toast('Dry-run report generated without sending to Telegram.');
        });
      },
    });
    const preview = el('pre', { className: 'report-preview', hidden: true });
    tgPanel.appendChild(el('div', { className: 'btn-row-inline', style: 'margin-top:14px' }, [sendNowBtn, dryRunBtn]));
    tgPanel.appendChild(preview);
    host.appendChild(tgPanel);
  }

  /* ---------- messages ---------- */

  const FIELD_LABELS = {
    category: 'Service type', service: 'Service', organisation: 'Organisation', budget: 'Budget',
    timeline: 'Timeline', date: 'Preferred date', topic: 'Topic', subject: 'Subject',
    area: 'Internship area', college: 'College', course: 'Course', year: 'Year of study', mode: 'Mode', resume: 'Portfolio link',
  };

  function renderMessages(host) {
    let filter = 'all';
    const refresh = el('button', {
      type: 'button', className: 'btn btn-secondary', text: 'Refresh',
      onclick: async () => {
        try { await loadMessages(); draw(); toast('Messages updated.'); } catch (err) { toast(err.message, true); }
      },
    });
    host.appendChild(viewHead('Messages', 'Internship applications, booking requests and contact messages. Set a status on applications and bookings: the applicant sees it in their account.', refresh));
    const seg = el('div', { className: 'seg', role: 'group', 'aria-label': 'Filter messages' });
    [['all', 'All'], ['unread', 'Unread'], ['booking', 'Bookings'], ['internship', 'Internships'], ['contact', 'Contact']].forEach(([v, l]) => {
      seg.appendChild(el('button', {
        type: 'button', text: l, 'aria-pressed': String(v === filter),
        onclick: (e) => {
          filter = v;
          $$('button', seg).forEach((b) => b.setAttribute('aria-pressed', 'false'));
          e.currentTarget.setAttribute('aria-pressed', 'true');
          draw();
        },
      }));
    });
    host.appendChild(el('div', { style: 'margin-bottom:16px' }, [seg]));
    const list = el('div');
    host.appendChild(list);

    function draw() {
      list.textContent = '';
      const shown = messages.filter((m) => filter === 'all' || (filter === 'unread' ? !m.read : m.type === filter));
      if (!shown.length) {
        list.appendChild(el('div', { className: 'list' }, [el('div', { className: 'empty-state', text: 'No messages here.' })]));
        return;
      }
      shown.forEach((m) => {
        const date = new Date(m.createdAt).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
        const subject = m.fields.subject ? 'Re: ' + m.fields.subject : 'Your enquiry to Veyonix Technologies';
        const fieldEls = Object.entries(m.fields).map(([k, v]) => el('span', null, [el('b', { text: (FIELD_LABELS[k] || k) + ': ' }),
          k === 'resume' && /^https?:\/\//.test(v) ? el('a', { href: v, target: '_blank', rel: 'noopener noreferrer', text: 'Open link' }) : v]));
        if (m.sheets) fieldEls.push(el('span', null, [el('b', { text: 'Google Sheets: ' }), m.sheets === 'sent' ? 'copied' : 'not copied (check server log)']));
        if (m.userId) fieldEls.push(el('span', null, [el('b', { text: 'Account: ' }), 'signed in as ' + m.email]));
        let statusCtl = null;
        if (statuses[m.type]) {
          const sel = el('select', { className: 'status-select', 'aria-label': 'Status' },
            Object.entries(statuses[m.type]).map(([v, l]) => el('option', { value: v, text: l })));
          sel.value = m.status || 'received';
          sel.addEventListener('change', () => setStatus(m, sel.value, sel));
          statusCtl = el('label', { className: 'status-ctl' }, [el('span', { text: 'Status' }), sel]);
        }
        list.appendChild(el('article', { className: 'msg' + (m.read ? '' : ' unread') }, [
          el('div', { className: 'msg-head' }, [
            el('div', null, [
              el('div', { className: 'msg-type', text: ({ booking: 'Booking request', internship: 'Internship application', contact: 'Contact message' })[m.type] || 'Message' }),
              el('h3', { text: m.name }),
            ]),
            el('span', { className: 'msg-date', text: date }),
          ]),
          el('div', { className: 'msg-contact' }, [
            el('a', { href: 'mailto:' + m.email, text: m.email }),
            m.phone ? el('a', { href: 'tel:' + m.phone.replace(/[^\d+]/g, ''), text: m.phone }) : null,
          ]),
          fieldEls.length ? el('div', { className: 'msg-fields' }, fieldEls) : null,
          el('p', { className: 'msg-body', text: m.message }),
          (m.attachments && m.attachments.length) ? el('div', { className: 'msg-files' }, [
            el('b', { text: 'Attached files' }),
            el('ul', null, m.attachments.map((a) => el('li', null, [
              el('a', { href: '/api/admin/attachments/' + encodeURIComponent(a.id), download: a.name, text: a.name }),
              el('span', { text: a.size < 1048576 ? Math.max(1, Math.round(a.size / 1024)) + ' KB' : (a.size / 1048576).toFixed(1) + ' MB' }),
            ]))),
          ]) : null,
          el('div', { className: 'msg-actions' }, [
            statusCtl,
            el('a', { className: 'btn btn-primary btn-sm', href: 'mailto:' + m.email + '?subject=' + encodeURIComponent(subject), text: 'Reply by email' }),
            el('button', { type: 'button', className: 'btn btn-secondary btn-sm', text: m.read ? 'Mark as unread' : 'Mark as read', onclick: () => setRead(m, !m.read) }),
            el('button', { type: 'button', className: 'btn btn-danger btn-sm', text: 'Delete', onclick: () => del(m) }),
          ]),
        ]));
      });
    }

    async function setRead(m, read) {
      try {
        const updated = await api('PATCH', '/api/admin/messages/' + encodeURIComponent(m.id), { read });
        messages = messages.map((x) => (x.id === m.id ? updated : x));
        updateBadge();
        draw();
      } catch (err) { toast(err.message, true); }
    }

    async function setStatus(m, status, sel) {
      sel.disabled = true;
      try {
        const updated = await api('PATCH', '/api/admin/messages/' + encodeURIComponent(m.id), { status });
        messages = messages.map((x) => (x.id === m.id ? updated : x));
        updateBadge();
        draw();
        toast('Status updated. The applicant can see it in their account.');
      } catch (err) { sel.value = m.status || 'received'; sel.disabled = false; toast(err.message, true); }
    }

    async function del(m) {
      if (!confirm(`Delete the message from ${m.name}? This cannot be undone.` + (m.type === 'internship' ? ' The applicant will be able to apply again.' : ''))) return;
      try {
        await api('DELETE', '/api/admin/messages/' + encodeURIComponent(m.id));
        messages = messages.filter((x) => x.id !== m.id);
        updateBadge();
        draw();
        toast('Message deleted.');
      } catch (err) { toast(err.message, true); }
    }

    draw();
  }

  /* ---------- visitor accounts ---------- */

  function renderUsers(host) {
    const refresh = el('button', { type: 'button', className: 'btn btn-secondary', text: 'Refresh', onclick: () => load(true) });
    host.appendChild(viewHead('Visitor accounts', 'People who created an account to apply for an internship or book a service. Visitors can reset a forgotten password themselves by email; you can also reset it here, or delete an account. Deleting an account keeps the messages it sent.', refresh));
    if (site.mailMode === 'off') host.appendChild(mailNotice());
    const search = el('input', { type: 'search', placeholder: 'Search by name, email or phone', 'aria-label': 'Search accounts', className: 'search-input' });
    host.appendChild(el('div', { style: 'margin-bottom:16px;max-width:420px' }, [search]));
    const list = el('div', { className: 'list' });
    host.appendChild(list);
    let users = [];

    function draw() {
      const q = search.value.trim().toLowerCase();
      const shown = users.filter((u) => !q || [u.name, u.email, u.phone].join(' ').toLowerCase().includes(q));
      list.textContent = '';
      if (!shown.length) {
        list.appendChild(el('div', { className: 'empty-state', text: users.length ? 'No accounts match your search.' : 'No visitor accounts yet.' }));
        return;
      }
      shown.forEach((u) => {
        const joined = new Date(u.createdAt).toLocaleDateString(undefined, { dateStyle: 'medium' });
        const meta = [u.email + (u.google ? ' (Google)' : u.emailVerified ? ' (verified)' : ' (not verified)'), u.phone || 'No phone yet', 'Joined ' + joined,
          u.internships ? 'Internship application sent' : '', u.bookings ? u.bookings + ' booking' + (u.bookings > 1 ? 's' : '') : ''].filter(Boolean).join(' | ');
        list.appendChild(el('div', { className: 'row' }, [
          el('div', { className: 'thumb round' }, [initials(u.name)]),
          el('div', { className: 'row-main' }, [el('div', { className: 'row-title', text: u.name }), el('div', { className: 'row-meta', text: meta })]),
          el('div', { className: 'row-actions' }, [
            u.emailVerified ? null : el('button', { type: 'button', className: 'btn btn-secondary btn-sm', text: 'Mark verified', onclick: () => markVerified(u) }),
            el('button', { type: 'button', className: 'btn btn-secondary btn-sm', text: 'Reset password', onclick: () => reset(u) }),
            iconBtn('trash', 'Delete account', () => remove(u)),
          ]),
        ]));
      });
    }

    async function load(announce) {
      try {
        users = await api('GET', '/api/admin/users');
        draw();
        if (announce) toast('Accounts updated.');
      } catch (err) { toast(err.message, true); }
    }

    async function markVerified(u) {
      if (!confirm(`Mark ${u.email} as verified? Only do this if you have confirmed the address belongs to ${u.name}.`)) return;
      try {
        await api('POST', '/api/admin/users/' + encodeURIComponent(u.id) + '/verify', {});
        u.emailVerified = true;
        draw();
        toast('Email marked as verified.');
      } catch (err) { toast(err.message, true); }
    }

    async function reset(u) {
      const pw = prompt(`Set a new temporary password for ${u.name} (at least 8 characters). Share it with them privately and ask them to change it from their account.`);
      if (pw === null) return;
      if (pw.length < 8) { toast('The password must be at least 8 characters.', true); return; }
      try {
        await api('POST', '/api/admin/users/' + encodeURIComponent(u.id) + '/password', { password: pw });
        toast('Password reset. They have been signed out on all devices.');
      } catch (err) { toast(err.message, true); }
    }

    async function remove(u) {
      if (!confirm(`Delete the account of ${u.name} (${u.email})? They will no longer be able to sign in. Their messages are kept. This cannot be undone.`)) return;
      try {
        await api('DELETE', '/api/admin/users/' + encodeURIComponent(u.id));
        users = users.filter((x) => x.id !== u.id);
        draw();
        toast('Account deleted.');
      } catch (err) { toast(err.message, true); }
    }

    search.addEventListener('input', draw);
    list.appendChild(el('div', { className: 'empty-state', text: 'Loading...' }));
    load(false);
  }

  /* ---------- account ---------- */

  function renderAccount(host) {
    host.appendChild(viewHead('Account', 'Change the admin password. Other signed-in sessions will be signed out.'));
    const mk = (id, label, ac) => {
      const input = el('input', { id, type: 'password', autocomplete: ac });
      return { input, wrap: el('div', { className: 'f full' }, [el('label', { for: id, text: label }), input]) };
    };
    const cur = mk('a-cur', 'Current password', 'current-password');
    const nw = mk('a-new', 'New password (at least 8 characters)', 'new-password');
    const cf = mk('a-cf', 'Repeat new password', 'new-password');
    const form = el('form', { className: 'panel', style: 'max-width:480px', novalidate: true }, [
      el('div', { className: 'form-grid' }, [cur.wrap, nw.wrap, cf.wrap]),
    ]);
    const save = el('button', { type: 'submit', className: 'btn btn-primary', text: 'Change password' });
    form.appendChild(el('div', { className: 'form-actions' }, [save]));
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      if (nw.input.value.length < 8) { toast('The new password must be at least 8 characters.', true); return; }
      if (nw.input.value !== cf.input.value) { toast('The new passwords do not match.', true); return; }
      withBusy(save, async () => {
        await api('POST', '/api/auth/password', { current: cur.input.value, next: nw.input.value });
        form.reset();
        toast('Password changed.');
      });
    });
    host.appendChild(form);
    host.appendChild(el('p', { className: 'muted', text: 'Forgot the password? Run "npm run create-admin" on the server to set a new one.' }));
  }

  /* ---------- start ---------- */

  (async () => {
    try {
      const me = await api('GET', '/api/auth/me');
      await startApp(me.username);
    } catch (_) {
      showLogin();
    }
  })();
})();
