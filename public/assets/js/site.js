/* Veyonix Technologies: public site script.
   Every page reads the same content (managed in the admin panel) from /api/site. */
(function () {
  'use strict';

  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

  /* Build an element safely. Text is always set with textContent, never as HTML. */
  function el(tag, attrs, children) {
    const node = document.createElement(tag);
    if (attrs) {
      for (const [k, v] of Object.entries(attrs)) {
        if (v === undefined || v === null || v === false) continue;
        if (k === 'text') node.textContent = v;
        else if (k === 'className') node.className = v;
        else if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
        else node.setAttribute(k, v === true ? '' : v);
      }
    }
    (children || []).forEach((c) => c && node.appendChild(typeof c === 'string' ? document.createTextNode(c) : c));
    return node;
  }

  const ICON = {
    close: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>',
    chat: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12z"/><path d="M8.5 11h.01M12 11h.01M15.5 11h.01"/></svg>',
    send: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M22 2 11 13M22 2l-7 20-4-9-9-4z"/></svg>',
    prev: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M15 18l-6-6 6-6"/></svg>',
    next: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M9 6l6 6-6 6"/></svg>',
  };
  function iconButton(name, label, onclick, className) {
    const b = el('button', { type: 'button', className, 'aria-label': label, onclick });
    b.innerHTML = ICON[name];
    return b;
  }

  const store = {
    get(key) { try { return JSON.parse(sessionStorage.getItem(key)); } catch (_) { return null; } },
    set(key, value) { try { sessionStorage.setItem(key, JSON.stringify(value)); } catch (_) { /* storage unavailable */ } },
  };
  /* Kept between visits, so pages can draw instantly from the last known content. */
  const keep = {
    get(key) { try { return JSON.parse(localStorage.getItem(key)); } catch (_) { return null; } },
    set(key, value) { try { localStorage.setItem(key, JSON.stringify(value)); } catch (_) { /* storage unavailable */ } },
    del(key) { try { localStorage.removeItem(key); } catch (_) { /* storage unavailable */ } },
  };
  const API_HEADERS = { 'Content-Type': 'application/json', 'X-Requested-With': 'veyonix' };

  /* ---------- Navigation ---------- */
  const toggle = $('.nav-toggle');
  function closeMenu() {
    if (!document.body.classList.contains('nav-open')) return;
    document.body.classList.remove('nav-open');
    if (toggle) {
      toggle.setAttribute('aria-expanded', 'false');
      toggle.setAttribute('aria-label', 'Open menu');
    }
  }
  if (toggle) {
    toggle.addEventListener('click', () => {
      const open = document.body.classList.toggle('nav-open');
      toggle.setAttribute('aria-expanded', String(open));
      toggle.setAttribute('aria-label', open ? 'Close menu' : 'Open menu');
    });
    // Close the mobile menu after choosing a link, or when tapping outside it.
    $$('.nav-links a').forEach((a) => a.addEventListener('click', closeMenu));
    document.addEventListener('click', (e) => {
      if (!e.target.closest('.site-header')) closeMenu();
    });
    window.addEventListener('resize', () => { if (window.innerWidth > 1180) closeMenu(); });
  }
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') closeMenu();
  });

  const current = (location.pathname.split('/').pop() || 'index.html').replace(/\.html$/, '') || 'index';
  const navTarget = current === 'project' ? 'projects' : current;
  $$('.nav-links a').forEach((a) => {
    const target = a.getAttribute('href').replace(/^\//, '').replace(/\.html$/, '');
    if (target === navTarget) { a.classList.add('active'); a.setAttribute('aria-current', 'page'); }
  });
  $$('[data-year]').forEach((n) => { n.textContent = new Date().getFullYear(); });

  /* ---------- Contact links ---------- */
  const WHATSAPP_TEXT = 'Hello Veyonix Technologies, I would like to know more about your services.';
  const EMAIL_SUBJECT = 'Business Enquiry - Veyonix Technologies';
  const digits = (s) => String(s || '').replace(/\D/g, '');
  const whatsappLink = (number) => 'https://wa.me/' + digits(number) + '?text=' + encodeURIComponent(WHATSAPP_TEXT);
  const emailLink = (email) => 'mailto:' + email + '?subject=' + encodeURIComponent(EMAIL_SUBJECT);

  /* ---------- Content from the admin panel ---------- */

  function applyText(text) {
    $$('[data-text]').forEach((node) => {
      const v = text && text[node.getAttribute('data-text')];
      if (v) node.textContent = v;
    });
  }

  function applySettings(settings) {
    $$('[data-setting]').forEach((node) => {
      const key = node.getAttribute('data-setting');
      const value = settings[key] || '';
      const wrap = node.closest('[data-hide-empty]');
      if (wrap) wrap.hidden = !value;
      if (!value) return;
      if (node.tagName === 'A') {
        if (key === 'email') node.href = 'mailto:' + value;
        else if (key === 'phone') node.href = 'tel:' + value.replace(/[^\d+]/g, '');
        else if (key === 'whatsapp') node.href = whatsappLink(value);
        else node.href = value;
      }
      if (!node.hasAttribute('data-keep-text')) node.textContent = value;
    });
    $$('[data-action="email"]').forEach((a) => { if (settings.email) a.href = emailLink(settings.email); });
    $$('[data-action="whatsapp"]').forEach((a) => {
      a.hidden = !settings.whatsapp;
      if (settings.whatsapp) a.href = whatsappLink(settings.whatsapp);
    });

    // A logo uploaded in the admin panel replaces the default logo everywhere.
    if (settings.logo) {
      $$('img[data-logo]').forEach((img) => {
        const pic = img.closest('picture');
        if (pic) $$('source', pic).forEach((s) => s.remove());
        img.src = settings.logo;
        img.removeAttribute('width');
        img.removeAttribute('height');
      });
    }
    // A homepage image uploaded in the admin panel replaces the code and circuit visual.
    const hero = $('[data-hero-image]');
    if (hero && settings.heroImage) {
      hero.textContent = '';
      hero.appendChild(el('img', { className: 'hero-photo', src: settings.heroImage, alt: '', fetchpriority: 'high' }));
    }
  }

  function renderServices(data) {
    $$('[data-services]').forEach((box) => {
      const list = data[box.getAttribute('data-services')] || [];
      const variant = box.getAttribute('data-variant') || 'cards';
      box.textContent = '';
      list.forEach((s, i) => {
        if (variant === 'names') box.appendChild(el('li', { text: s.title }));
        else box.appendChild(el('article', { className: 'card' }, [
          el('span', { className: 'num', text: String(i + 1).padStart(2, '0') }),
          el('h3', { text: s.title }),
          s.description ? el('p', { text: s.description }) : null,
        ]));
      });
    });
  }

  function renderTech(data) {
    $$('[data-tech]').forEach((box) => {
      box.textContent = '';
      (data[box.getAttribute('data-tech')] || []).forEach((t) => box.appendChild(el('span', { text: t })));
    });
  }

  function renderFaqs(data) {
    const box = $('[data-faqs]');
    if (!box) return;
    box.textContent = '';
    (data.faqs || []).forEach((f) => box.appendChild(el('details', null, [el('summary', { text: f.question }), el('p', { text: f.answer })])));
    const section = box.closest('section');
    if (section) section.hidden = !(data.faqs || []).length;
  }

  /* ---------- Projects ---------- */

  const CATEGORY = { software: 'Software', hardware: 'Hardware', both: 'Software and hardware' };
  const STATUS = { developed: 'Developed', 'in-development': 'In development', prototype: 'Prototype' };
  const ILLUSTRATIONS = ['roadside', 'agri', 'mill', 'solar', 'curtain', 'curtain-basic', 'mesh', 'software', 'hardware'];

  const illustrationFor = (p) => '/assets/img/projects/' + (ILLUSTRATIONS.includes(p.illustration) ? p.illustration : p.category === 'hardware' ? 'hardware' : 'software') + '.svg';
  const coverFor = (p) => p.image || illustrationFor(p);
  const projectUrl = (p) => '/project.html?p=' + encodeURIComponent(p.slug);

  function statusBadge(p) {
    const key = STATUS[p.status] ? p.status : 'developed';
    return el('span', { className: 'status ' + key, text: STATUS[key] });
  }

  function projectCard(p) {
    const url = projectUrl(p);
    return el('article', { className: 'project' }, [
      el('a', { className: 'project-media', href: url, tabindex: '-1', 'aria-hidden': 'true' }, [
        el('img', { src: coverFor(p), alt: '', loading: 'lazy', decoding: 'async', width: '640', height: '400' }),
        statusBadge(p),
      ]),
      el('div', { className: 'project-body' }, [
        el('span', { className: 'project-cat', text: (p.techCategory || '').split('/')[0].trim() || CATEGORY[p.category] || '' }),
        el('h3', null, [el('a', { href: url, text: p.title })]),
        el('p', { text: p.summary || '' }),
        el('div', { className: 'project-actions' }, [el('a', { className: 'btn btn-primary btn-sm', href: url, text: 'View Project Details' })]),
      ]),
    ]);
  }

  function renderProjects(data) {
    const all = data.projects || [];
    $$('[data-projects]').forEach((box) => {
      const scope = box.getAttribute('data-projects');
      let list = all;
      // Projects that are both software and hardware appear in both sections.
      if (scope === 'software' || scope === 'hardware') list = all.filter((p) => p.category === scope || p.category === 'both');
      if (scope === 'featured') {
        list = all.filter((p) => p.featured);
        if (!list.length) list = all.slice(0, 3);
        list = list.slice(0, 3);
      }
      box.textContent = '';
      if (!list.length) {
        box.appendChild(el('div', { className: 'empty', text: box.getAttribute('data-empty') || 'Projects will be listed here soon.' }));
        return;
      }
      box.appendChild(el('div', { className: 'project-grid' }, list.map(projectCard)));
    });
  }

  /* Statistics come from the published projects, so they always match the portfolio. */
  function renderStats(data) {
    const all = data.projects || [];
    const counts = {
      total: all.length,
      software: all.filter((p) => p.category === 'software' || p.category === 'both').length,
      hardware: all.filter((p) => p.category === 'hardware' || p.category === 'both').length,
    };
    $$('[data-stat]').forEach((n) => { n.textContent = String(counts[n.getAttribute('data-stat')] || 0); });
    $$('.proj-count').forEach((box) => {
      const n = counts[$('[data-stat]', box).getAttribute('data-stat')] || 0;
      box.lastChild.textContent = n === 1 ? ' project' : ' projects';
    });
  }

  /* Screenshot viewer */
  let viewer = null;
  function openViewer(images, start, title) {
    if (!viewer) {
      viewer = el('dialog', { className: 'viewer', 'aria-label': 'Screenshot viewer' });
      viewer.addEventListener('click', (e) => { if (e.target === viewer) viewer.close(); });
      document.body.appendChild(viewer);
    }
    let i = start;
    const img = el('img', { alt: '' });
    const count = el('span', { className: 'viewer-count' });
    const show = () => {
      img.src = images[i];
      img.alt = title + ', screenshot ' + (i + 1) + ' of ' + images.length;
      count.textContent = (i + 1) + ' / ' + images.length;
    };
    const step = (d) => { i = (i + d + images.length) % images.length; show(); };
    viewer.textContent = '';
    viewer.appendChild(img);
    viewer.appendChild(iconButton('close', 'Close', () => viewer.close(), 'viewer-btn viewer-close'));
    if (images.length > 1) {
      viewer.appendChild(iconButton('prev', 'Previous screenshot', () => step(-1), 'viewer-btn viewer-prev'));
      viewer.appendChild(iconButton('next', 'Next screenshot', () => step(1), 'viewer-btn viewer-next'));
      viewer.appendChild(count);
    }
    viewer.onkeydown = (e) => { if (e.key === 'ArrowLeft') step(-1); if (e.key === 'ArrowRight') step(1); };
    show();
    viewer.showModal();
  }

  /* Project details page: /project.html?p=<project address> */
  function renderProjectPage(data) {
    const page = $('[data-project-page]');
    if (!page) return;
    const pp = (k) => $('[data-pp="' + k + '"]', page);
    const slug = new URLSearchParams(location.search).get('p') || '';
    const p = (data.projects || []).find((x) => x.slug === slug);

    // Drawn again when fresher content arrives, so start from empty containers.
    ['status', 'actions', 'preview', 'objectives', 'features', 'screenshots', 'facts'].forEach((k) => { pp(k).textContent = ''; });

    if (!p) {
      document.title = 'Project not found | Veyonix Technologies';
      pp('crumb').textContent = 'Not found';
      pp('title').textContent = 'Project not found';
      pp('summary').textContent = 'This project does not exist or is no longer published.';
      pp('actions').appendChild(el('a', { className: 'btn btn-primary', href: '/projects.html', text: 'View all projects' }));
      return;
    }

    document.title = p.title + ' | Veyonix Technologies';
    const desc = $('meta[name="description"]');
    if (desc && p.summary) desc.setAttribute('content', p.summary);
    // Give each project its own address for search engines and link previews.
    const canonical = $('link[rel="canonical"]');
    if (canonical) canonical.href = canonical.href.split('?')[0] + '?p=' + encodeURIComponent(p.slug);
    const setMeta = (prop, value) => { const m = $('meta[property="' + prop + '"]'); if (m) m.setAttribute('content', value); };
    setMeta('og:title', document.title);
    setMeta('og:url', canonical ? canonical.href : location.href);
    if (p.summary) setMeta('og:description', p.summary);
    pp('crumb').textContent = p.title;
    pp('status').appendChild(statusBadge(p));
    pp('title').textContent = p.title;
    pp('summary').textContent = p.summary || '';
    pp('tech').textContent = p.techCategory || '';
    if (p.link) pp('actions').appendChild(el('a', { className: 'btn btn-primary', href: p.link, target: '_blank', rel: 'noopener noreferrer', text: 'View demo' }));
    pp('actions').appendChild(el('a', { className: 'btn btn-secondary', href: '#project-preview', text: 'Project preview' }));

    // Preview: a real image if one was uploaded, otherwise a clearly labelled illustration.
    const frame = pp('preview');
    frame.id = 'project-preview';
    frame.appendChild(el('img', { src: coverFor(p), alt: p.image ? p.title : 'Illustration of ' + p.title, width: '640', height: '400' }));
    pp('caption').textContent = p.preview || (p.image ? p.title : 'Illustration of the project concept. This is not a screenshot of the product.');

    const fill = (key, value) => {
      const section = $('[data-pp-section="' + key + '"]', page);
      const empty = !value || (Array.isArray(value) && !value.length);
      section.hidden = empty;
      if (empty) return;
      const target = pp(key);
      if (Array.isArray(value)) value.forEach((v) => target.appendChild(el('li', { text: v })));
      else target.textContent = value;
    };
    fill('problem', p.problem);
    fill('objectives', p.objectives);
    fill('overview', p.overview);
    fill('features', p.features);

    const shots = p.screenshots || [];
    $('[data-pp-section="screenshots"]', page).hidden = !shots.length;
    shots.forEach((src, i) => {
      pp('screenshots').appendChild(el('button', { type: 'button', className: 'shot', 'aria-label': 'Open screenshot ' + (i + 1), onclick: () => openViewer(shots, i, p.title) }, [
        el('img', { src, alt: '', loading: 'lazy' }),
      ]));
    });

    const facts = pp('facts');
    const fact = (k, v) => { if (v) facts.appendChild(el('div', null, [el('dt', { className: 'k', text: k }), el('dd', { text: v })])); };
    fact('Category', CATEGORY[p.category]);
    fact('Status', STATUS[p.status] || 'Developed');
    fact('Technology category', p.techCategory);
    fact('Technologies used', (p.tags || []).join(', '));
    if (p.link) {
      facts.appendChild(el('div', null, [el('dt', { className: 'k', text: 'Demo' }), el('dd', null, [el('a', { href: p.link, target: '_blank', rel: 'noopener noreferrer', text: 'Open project link' })])]));
    }
    const topic = p.category === 'hardware' ? 'hardware' : 'software';
    pp('ask').href = '/contact.html?topic=' + topic + '#contact-form';
    pp('body').hidden = false;
  }

  /* ---------- Team ---------- */

  function initials(name) {
    return name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join('');
  }

  function renderTeam(data) {
    const box = $('[data-team]');
    if (!box) return;
    const team = data.team || [];
    box.textContent = '';
    const section = box.closest('section');
    if (!team.length) {
      // No placeholder text: the team section only appears once members are added.
      if (section) section.hidden = true;
      return;
    }
    if (section) section.hidden = false;
    box.classList.add('grid', 'grid-4');
    team.forEach((m) => {
      const photo = el('div', { className: 'member-photo' });
      if (m.photo) photo.appendChild(el('img', { src: m.photo, alt: m.name, loading: 'lazy' }));
      else photo.textContent = initials(m.name);
      const links = [];
      [['linkedin', 'LinkedIn'], ['instagram', 'Instagram'], ['github', 'GitHub']].forEach(([key, label]) => {
        if (m[key]) links.push(el('a', { className: 'text-link', href: m[key], target: '_blank', rel: 'noopener noreferrer', text: label, 'aria-label': m.name + ' on ' + label }));
      });
      box.appendChild(el('article', { className: 'card member' }, [
        photo,
        el('h3', { text: m.name }),
        m.role ? el('span', { className: 'role', text: m.role }) : null,
        m.bio ? el('p', { text: m.bio }) : null,
        links.length ? el('div', { className: 'member-links' }, links) : null,
      ]));
    });
  }

  /* Turn email addresses, phone numbers and web addresses in a reply into links.
     Built from text nodes, so no HTML from the reply is ever interpreted. */
  const LINK_RE = /(https?:\/\/[^\s)]+)|([A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,})|(\+?\d[\d ()-]{8,}\d)/gi;
  function linkify(text) {
    const p = el('p');
    let last = 0;
    String(text).replace(LINK_RE, (match, url, email, phone, offset) => {
      if (phone && phone.replace(/\D/g, '').length < 10) return match; // not a phone number (for example a date)
      if (offset > last) p.appendChild(document.createTextNode(text.slice(last, offset)));
      let href = url;
      if (email) href = 'mailto:' + email;
      if (phone) href = 'tel:' + phone.replace(/[^\d+]/g, '');
      const a = el('a', { href, text: match });
      if (url) { a.target = '_blank'; a.rel = 'noopener noreferrer'; }
      p.appendChild(a);
      last = offset + match.length;
      return match;
    });
    if (last < text.length) p.appendChild(document.createTextNode(text.slice(last)));
    return p;
  }

  /* ---------- Chat assistant ---------- */

  let chatStarted = false;
  function initChat(config) {
    if (!config || !config.enabled || chatStarted) return;
    chatStarted = true;
    const name = config.name || 'VEYONIX AI ASSISTANT';
    let history = store.get('vx-chat') || [];
    let busy = false;

    const launcher = el('button', { type: 'button', className: 'chat-launcher', 'aria-label': 'Open chat with ' + name, 'aria-expanded': 'false', 'aria-controls': 'chat-panel' });
    launcher.innerHTML = ICON.chat;

    const log = el('div', { className: 'chat-log', role: 'log', 'aria-live': 'polite', 'aria-relevant': 'additions' });
    const suggest = el('div', { className: 'chat-suggest' });
    const input = el('input', { type: 'text', maxlength: '500', placeholder: 'Type your question...', 'aria-label': 'Your question', autocomplete: 'off' });
    const sendBtn = el('button', { type: 'submit', className: 'chat-send', 'aria-label': 'Send' });
    sendBtn.innerHTML = ICON.send;
    const form = el('form', { className: 'chat-form' }, [input, sendBtn]);
    const closeBtn = iconButton('close', 'Close chat', () => setOpen(false), 'chat-close');

    const panel = el('section', { id: 'chat-panel', className: 'chat-panel', role: 'dialog', 'aria-label': name, hidden: true }, [
      el('header', { className: 'chat-head' }, [
        el('img', { src: '/assets/img/favicon-32.png', alt: '', width: '32', height: '32' }),
        el('div', null, [el('strong', { text: name }), el('span', { text: 'Veyonix Technologies' })]),
        closeBtn,
      ]),
      log,
      suggest,
      form,
      el('p', { className: 'chat-note', text: 'Automated assistant. For important matters, please contact us directly.' }),
    ]);
    document.body.appendChild(launcher);
    document.body.appendChild(panel);

    function bubble(role, text, actions) {
      const msg = el('div', { className: 'chat-msg ' + (role === 'user' ? 'from-user' : 'from-bot') }, [role === 'user' ? el('p', { text }) : linkify(text)]);
      if (actions && actions.length) {
        msg.appendChild(el('div', { className: 'chat-actions' }, actions.map((a) => el('a', {
          href: a.href, className: 'chat-action',
          target: a.external || /^https?:/.test(a.href) ? '_blank' : null,
          rel: a.external || /^https?:/.test(a.href) ? 'noopener noreferrer' : null,
          text: a.label,
        }))));
      }
      log.appendChild(msg);
      log.scrollTop = log.scrollHeight;
    }

    function drawSuggestions() {
      suggest.textContent = '';
      if (history.length > 1) return;
      (config.suggestions || []).forEach((s) => suggest.appendChild(el('button', { type: 'button', text: s, onclick: () => send(s) })));
    }

    function restore() {
      log.textContent = '';
      bubble('bot', config.welcome);
      history.forEach((m) => bubble(m.role === 'user' ? 'user' : 'bot', m.content, m.actions));
      drawSuggestions();
    }

    async function send(text) {
      text = text.trim();
      if (!text || busy) return;
      busy = true;
      input.value = '';
      bubble('user', text);
      suggest.textContent = '';
      const typing = el('div', { className: 'chat-msg from-bot typing', 'aria-label': 'Assistant is typing' }, [el('i'), el('i'), el('i')]);
      log.appendChild(typing);
      log.scrollTop = log.scrollHeight;
      let reply = '';
      let actions = [];
      try {
        const res = await fetch('/api/chat', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ message: text, history: history.slice(-6).map((m) => ({ role: m.role, content: m.content })) }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || 'The assistant could not answer right now.');
        reply = data.reply;
        actions = data.actions || [];
      } catch (err) {
        reply = err.message === 'Failed to fetch' ? 'I could not connect. Please check your internet connection and try again.' : err.message;
      }
      typing.remove();
      bubble('bot', reply, actions);
      history.push({ role: 'user', content: text }, { role: 'assistant', content: reply, actions });
      history = history.slice(-30);
      store.set('vx-chat', history);
      busy = false;
      input.focus();
    }

    function setOpen(open) {
      panel.hidden = !open;
      launcher.setAttribute('aria-expanded', String(open));
      document.body.classList.toggle('chat-open', open);
      if (open) { if (!log.childElementCount) restore(); input.focus(); } else { launcher.focus(); }
    }

    launcher.addEventListener('click', () => setOpen(panel.hidden));
    form.addEventListener('submit', (e) => { e.preventDefault(); send(input.value); });
    panel.addEventListener('keydown', (e) => { if (e.key === 'Escape') setOpen(false); });
  }

  /* ---------- Load content ---------- */

  function apply(data) {
    applyText(data.text || {});
    applySettings(data.settings || {});
    renderServices(data);
    renderTech(data);
    renderFaqs(data);
    renderProjects(data);
    renderStats(data);
    renderProjectPage(data);
    renderTeam(data);
    initChat(data.chatbot);
  }

  /* Draw at once from the copy saved on the last visit, then fetch the latest
     content and redraw only if something changed. Pages never wait on the network. */
  const cached = keep.get('vx-site');
  let shown = '';
  if (cached && cached.data) {
    try { apply(cached.data); shown = cached.json; } catch (_) { shown = ''; }
  }

  fetch('/api/site', { headers: { Accept: 'application/json' } })
    .then((r) => (r.ok ? r.text() : Promise.reject(new Error('status ' + r.status))))
    .then((json) => {
      if (json === shown) return;
      const data = JSON.parse(json);
      apply(data);
      keep.set('vx-site', { json, data });
    })
    .catch(() => {
      if (shown) return; // the saved copy is already on screen
      // Show a clear message instead of empty sections when the content could not be loaded.
      const msg = 'This content could not be loaded. Please check your connection and refresh the page.';
      $$('[data-projects], [data-team]').forEach((box) => box.setAttribute('data-empty', msg));
      $$('[data-stat]').forEach((n) => { n.textContent = '-'; });
      apply({ settings: {}, text: {}, projects: [], team: [], faqs: [] });
      const title = $('[data-pp="title"]');
      if (title) {
        title.textContent = 'Project could not be loaded';
        $('[data-pp="summary"]').textContent = msg;
      }
    });

  /* ---------- Preselect options from the address (?service= and ?topic=) ---------- */
  const params = new URLSearchParams(location.search);
  const svc = params.get('service');
  if (svc) {
    const radio = $$('input[name="category"]').find((r) => r.value === svc);
    if (radio) radio.checked = true;
  }
  const topicSelect = $('#c-topic');
  if (topicSelect && params.get('topic')) {
    const opt = $$('option', topicSelect).find((o) => o.getAttribute('data-key') === params.get('topic'));
    if (opt) topicSelect.value = opt.value;
  }

  /* ---------- Forms ---------- */
  const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

  function validate(form) {
    let ok = true;
    $$('[required], input[type="url"], input[pattern]', form).forEach((input) => {
      const value = input.value.trim();
      let valid = input.type === 'radio'
        ? !!form.querySelector(`input[name="${input.name}"]:checked`)
        : !input.required || value !== '';
      if (valid && value && input.type === 'email') valid = EMAIL_RE.test(value);
      if (valid && value && input.type === 'url') valid = /^https?:\/\/\S+\.\S+/.test(value);
      if (valid && value && input.pattern) valid = new RegExp('^(?:' + input.pattern + ')$').test(value);
      const field = input.closest('.field');
      if (field) field.classList.toggle('invalid', !valid);
      if (!valid) ok = false;
    });
    return ok;
  }

  function addLoader(form) {
    form.appendChild(el('div', { className: 'form-loading', role: 'status', 'aria-live': 'polite' }, [
      el('div', { className: 'loader', 'aria-hidden': 'true' }, [el('i'), el('i'), el('i'), el('i'), el('i')]),
      el('span', { text: form.getAttribute('data-loading') || 'Sending...' }),
    ]));
    form.addEventListener('input', (e) => {
      const field = e.target.closest('.field');
      if (field) field.classList.remove('invalid');
    });
  }

  function setStatus(form, text, kind) {
    const status = $('.form-status', form);
    if (!status) return;
    status.textContent = text || '';
    status.className = 'form-status' + (kind ? ' ' + kind : '');
  }

  /* Validate, show the loading overlay, send JSON and return the reply. Throws with a readable message. */
  async function submitForm(form, url, payload) {
    setStatus(form, '');
    if (!validate(form)) {
      const bad = $('.field.invalid input, .field.invalid select, .field.invalid textarea', form);
      if (bad) bad.focus();
      return null;
    }
    const button = $('button[type="submit"]', form);
    button.disabled = true;
    form.classList.add('is-sending');
    form.setAttribute('aria-busy', 'true');
    try {
      let res;
      try {
        res = await fetch(url, { method: 'POST', headers: API_HEADERS, credentials: 'same-origin', body: JSON.stringify(payload) });
      } catch (_) {
        throw Object.assign(new Error('Could not connect. Please check your internet connection and try again.'), { offline: true });
      }
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw Object.assign(new Error(data.error || 'Something went wrong. Please try again.'), { status: res.status, data });
      return data;
    } finally {
      button.disabled = false;
      form.classList.remove('is-sending');
      form.removeAttribute('aria-busy');
    }
  }

  const formValues = (form) => {
    const out = {};
    new FormData(form).forEach((v, k) => { out[k] = String(v); });
    return out;
  };

  /* ---------- Visitor accounts ---------- */

  /* The last known account state is kept in this browser so the header and forms
     appear instantly; it is checked with the server on every page. */
  const account = {
    me: keep.get('vx-me'),
    google: keep.get('vx-google') === true, // is "Continue with Google" switched on?
    set(me) {
      if (me && typeof me.google === 'boolean' && me.google !== this.google) {
        this.google = me.google;
        keep.set('vx-google', me.google);
      }
      this.me = me && me.user ? me : null;
      if (this.me) keep.set('vx-me', this.me); else keep.del('vx-me');
      drawAccount();
    },
  };
  const firstName = (n) => String(n || '').trim().split(/\s+/)[0] || 'Account';
  const nextTarget = () => location.pathname + location.search + (location.hash || '');
  const STATUS_TONE = { received: 'neutral', reviewing: 'info', contacted: 'info', 'in-progress': 'info', shortlisted: 'good', selected: 'good', completed: 'good', rejected: 'bad', declined: 'bad' };

  function submissionRow(s) {
    const date = new Date(s.createdAt).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
    return el('li', { className: 'sub-row' }, [
      el('div', null, [el('strong', { text: s.title }), el('span', {
        text: 'Submitted ' + date + (s.files && s.files.length ? ' · ' + s.files.length + ' file' + (s.files.length > 1 ? 's' : '') + ' attached' : ''),
        title: (s.files || []).join(', ') || null,
      })]),
      el('span', { className: 'pill ' + (STATUS_TONE[s.status] || 'neutral'), text: s.statusLabel }),
    ]);
  }

  async function signOut() {
    try { await fetch('/api/account/logout', { method: 'POST', headers: API_HEADERS, credentials: 'same-origin' }); } catch (_) { /* signed out locally anyway */ }
    account.set(null);
    if (current === 'account') location.replace('/account.html');
  }

  /* Header link, gated forms and the account page all follow the account state. */
  function drawAccount() {
    const me = account.me;
    $$('[data-account-link]').forEach((a) => {
      a.textContent = me ? firstName(me.user.name) : 'Sign in';
      a.classList.toggle('is-signed-in', !!me);
      a.setAttribute('aria-label', me ? 'My account (' + me.user.name + ')' : 'Sign in or create an account');
      if (!me && current !== 'account') a.href = '/account.html?next=' + encodeURIComponent(nextTarget());
      else a.href = '/account.html';
    });

    // "Continue with Google" buttons return to the right place after signing in.
    $$('[data-google]').forEach((box) => { box.hidden = !account.google; });
    $$('[data-google-btn]').forEach((a) => {
      let next = safeNext();
      const holder = a.closest('[id]');
      if (current !== 'account') next = location.pathname + (holder ? '#' + holder.id : '');
      a.href = '/api/account/google/start' + (next ? '?next=' + encodeURIComponent(next) : '');
    });

    // Internship and booking forms need an account.
    $$('form[data-auth="required"]').forEach((form) => {
      const type = form.getAttribute('data-form');
      const gate = $('[data-auth-gate="' + type + '"]');
      const bar = $('[data-auth-bar="' + type + '"]');
      const done = $('[data-already="' + type + '"]');
      const success = form.getAttribute('data-success-panel') ? $(form.getAttribute('data-success-panel')) : null;
      if (success && !success.hidden) return; // just submitted: keep the confirmation on screen
      $$('[data-auth-next]', gate || document.createElement('div')).forEach((a) => {
        a.href = '/account.html?mode=' + a.getAttribute('data-auth-next') + '&next=' + encodeURIComponent(location.pathname + '#' + (form.closest('[id]') ? form.closest('[id]').id : ''));
      });
      const earlier = me && type === 'internship' ? me.submissions.find((s) => s.type === 'internship') : null;
      const unverified = !!(me && me.verifyRequired && !earlier);
      const verifyGate = $('[data-verify-gate="' + type + '"]');
      if (verifyGate) {
        verifyGate.hidden = !unverified;
        if (me) $$('[data-verify-email]', verifyGate).forEach((n) => { n.textContent = me.user.email; });
        const back = location.pathname + '#' + (form.closest('[id]') ? form.closest('[id]').id : '');
        $$('[data-verify-link]', verifyGate).forEach((a) => { a.href = '/account.html?next=' + encodeURIComponent(back); });
      }
      if (gate) gate.hidden = !!me;
      if (done) {
        done.hidden = !earlier;
        if (earlier) {
          const list = $('[data-already-list]', done);
          list.textContent = '';
          list.appendChild(submissionRow(earlier));
        }
      }
      form.hidden = !me || !!earlier || unverified;
      if (bar) {
        bar.hidden = !me || !!earlier || unverified;
        if (me) { $('[data-bar-name]', bar).textContent = me.user.name; $('[data-bar-email]', bar).textContent = me.user.email; }
      }
      if (me) {
        // Fill in the account details; the email always comes from the account.
        const fill = (name, value, lock) => {
          const input = $('[name="' + name + '"]', form);
          if (!input) return;
          if (lock) { input.value = value || ''; input.readOnly = true; }
          else if (!input.value) input.value = value || '';
        };
        fill('name', me.user.name);
        fill('email', me.user.email, true);
        fill('phone', me.user.phone);
      }
    });

    drawAccountPage();
  }

  /* Account page: sign in / create account, or the signed-in dashboard. */
  function drawAccountPage() {
    const page = $('[data-account-page]');
    if (!page) return;
    const me = account.me;
    $('[data-auth-loading]', page).hidden = true;
    $('[data-signed-out]', page).hidden = !!me;
    $('[data-signed-in]', page).hidden = !me;
    $('[data-account-title]').textContent = me ? 'Hello, ' + firstName(me.user.name) : 'Sign in to Veyonix';
    $('[data-account-intro]').textContent = me
      ? 'Follow the status of your internship application and service requests, and manage your details.'
      : 'Sign in or create a free account to apply for an internship or book a service, and follow the status of your requests.';
    if (!me) return;
    const verify = $('[data-verify-form]', page);
    if (verify) {
      verify.hidden = !me.verifyRequired;
      $('[data-verify-email]', verify).textContent = me.user.email;
    }
    const emailState = $('[data-email-state]', page);
    if (emailState) {
      emailState.textContent = me.user.emailVerified
        ? 'Verified. Your email identifies your account and cannot be changed.'
        : 'Your email identifies your account and cannot be changed.';
    }
    const list = $('[data-submissions]', page);
    list.textContent = '';
    if (!me.submissions.length) {
      list.appendChild(el('li', { className: 'sub-empty', text: 'You have not applied for an internship or booked a service yet.' }));
    } else {
      me.submissions.forEach((s) => list.appendChild(submissionRow(s)));
    }
    const applied = me.submissions.some((s) => s.type === 'internship');
    const applyBtn = $('[data-apply-btn]', page);
    if (applyBtn) applyBtn.hidden = applied;
    const profile = $('[data-profile-form]', page);
    if (profile && !profile.contains(document.activeElement)) {
      profile.elements.name.value = me.user.name;
      profile.elements.phone.value = me.user.phone || '';
      profile.elements.email.value = me.user.email;
    }
    // Accounts made with Google have no password until they set one.
    const pwForm = $('[data-password-form]', page);
    if (pwForm) {
      const hasPw = me.user.hasPassword !== false;
      $('[data-password-title]', pwForm).textContent = hasPw ? 'Change password' : 'Set a password';
      $('[data-password-note]', pwForm).hidden = hasPw;
      const cur = $('[data-current-field]', pwForm);
      cur.hidden = !hasPw;
      $('input', cur).required = hasPw;
    }
    if (emailState && me.user.google) emailState.textContent = 'Verified with Google. Your email identifies your account and cannot be changed.';
    const since = $('[data-member-since]', page);
    if (since) since.textContent = 'Member since ' + new Date(me.user.createdAt).toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
  }

  /* Only same-site paths are accepted as a place to return to after signing in. */
  function safeNext() {
    const n = new URLSearchParams(location.search).get('next') || '';
    return /^\/(?!\/)[A-Za-z0-9._~\/?#=&%-]*$/.test(n) && !n.startsWith('/account.html') ? n : '';
  }

  function initAccountPage() {
    const page = $('[data-account-page]');
    if (!page) return;
    const tabs = $$('[data-tab]', page);
    const showTab = (name) => {
      tabs.forEach((t) => {
        const on = t.getAttribute('data-tab') === name;
        t.setAttribute('aria-selected', String(on));
        t.tabIndex = on ? 0 : -1;
      });
      $$('[data-auth-form]', page).forEach((f) => { f.hidden = f.getAttribute('data-auth-form') !== name; });
      page.setAttribute('data-mode', name);
    };
    tabs.forEach((t) => t.addEventListener('click', () => showTab(t.getAttribute('data-tab'))));
    $$('[data-switch-tab]', page).forEach((a) => a.addEventListener('click', (e) => { e.preventDefault(); showTab(a.getAttribute('data-switch-tab')); }));
    showTab(new URLSearchParams(location.search).get('mode') === 'signup' ? 'signup' : 'login');

    // Messages for a Google sign-in that did not complete (?error=...).
    const GOOGLE_ERRORS = {
      google_off: 'Google sign-in is not available yet. Please use your email instead.',
      google_denied: 'Google sign-in was cancelled. You can try again or use your email.',
      google_state: 'Your Google sign-in took too long or was interrupted. Please try again.',
      google_email: 'Your Google account has no verified email address. Please use your email instead.',
      google_failed: 'We could not sign you in with Google. Please try again or use your email.',
    };
    const gErr = new URLSearchParams(location.search).get('error');
    if (gErr && GOOGLE_ERRORS[gErr]) {
      setStatus($('[data-auth-form="login"]', page), GOOGLE_ERRORS[gErr], 'err');
      const keepNext = safeNext();
      history.replaceState(null, '', location.pathname + (keepNext ? '?next=' + encodeURIComponent(keepNext) : ''));
    }

    /* After signing in: go back to the page the visitor came from, unless the
       email still needs verifying (the code box is on this page). */
    const after = (data) => {
      account.set(data);
      const next = safeNext();
      if (next && !data.verifyRequired) { location.assign(next); return; }
      window.scrollTo(0, 0);
      const verify = $('[data-verify-form]', page);
      if (data.verifyRequired && verify) {
        if (data.mailError) setStatus(verify, data.mailError, 'err');
        const code = $('[name="code"]', verify);
        if (code) code.focus({ preventScroll: true });
      }
    };

    // Forgotten password: step 1 emails a code, step 2 sets the new password.
    const forgot = $('[data-auth-form="forgot"]', page);
    const forgotStep = $('[data-forgot-step]', page);
    const forgotBtn = $('[data-forgot-btn]', page);
    const setForgotStep = (two) => {
      forgotStep.hidden = !two;
      $$('input', forgotStep).forEach((i) => { i.required = two; });
      forgotBtn.textContent = two ? 'Set new password' : 'Email me a code';
      $('[data-forgot-intro]', page).textContent = two
        ? 'If an account exists for this email, we have sent a 6-digit code to it. Enter the code and choose a new password.'
        : 'Enter the email address of your account. We will email you a 6-digit code.';
    };
    if (forgot) {
      setForgotStep(false);
      addLoader(forgot);
      forgot.addEventListener('submit', async (e) => {
        e.preventDefault();
        const v = formValues(forgot);
        const two = !forgotStep.hidden;
        if (two && v.password !== v.confirm) {
          $('[name="confirm"]', forgot).closest('.field').classList.add('invalid');
          return;
        }
        try {
          if (!two) {
            const data = await submitForm(forgot, '/api/account/forgot', { email: v.email });
            if (!data) return;
            setForgotStep(true);
            setStatus(forgot, 'Check your email for the code. It expires in 15 minutes.', 'ok');
            $('[name="code"]', forgot).focus();
          } else {
            const data = await submitForm(forgot, '/api/account/reset', { email: v.email, code: v.code, password: v.password });
            if (!data) return;
            forgot.reset();
            setForgotStep(false);
            after(data);
          }
        } catch (err) { setStatus(forgot, err.message, 'err'); }
      });
    }

    // Email verification code.
    const verifyForm = $('[data-verify-form]', page);
    if (verifyForm) {
      addLoader(verifyForm);
      verifyForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        try {
          const data = await submitForm(verifyForm, '/api/account/verify', { code: formValues(verifyForm).code });
          if (!data) return;
          verifyForm.reset();
          account.set(data);
          const next = safeNext();
          if (next) { location.assign(next); return; }
          const panel = $('.panel-card', page);
          setStatus(verifyForm, '');
          if (panel) panel.scrollIntoView({ block: 'nearest' });
        } catch (err) { setStatus(verifyForm, err.message, 'err'); }
      });
      const resend = $('[data-resend]', verifyForm);
      resend.addEventListener('click', async () => {
        resend.disabled = true;
        try {
          const res = await fetch('/api/account/verify/resend', { method: 'POST', headers: API_HEADERS, credentials: 'same-origin' });
          const data = await res.json().catch(() => ({}));
          if (!res.ok) throw new Error(data.error || 'We could not send a new code.');
          setStatus(verifyForm, 'A new code is on its way to ' + data.user.email + '.', 'ok');
        } catch (err) {
          setStatus(verifyForm, err.message === 'Failed to fetch' ? 'Could not connect. Please try again.' : err.message, 'err');
        } finally {
          setTimeout(() => { resend.disabled = false; }, 30000);
        }
      });
    }

    $$('[data-auth-form]', page).forEach((form) => {
      const mode = form.getAttribute('data-auth-form');
      if (mode === 'forgot') return;
      addLoader(form);
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        const v = formValues(form);
        if (mode === 'signup' && v.password !== v.confirm) {
          const f = $('[name="confirm"]', form).closest('.field');
          f.classList.add('invalid');
          $('[name="confirm"]', form).focus();
          return;
        }
        try {
          const data = await submitForm(form, '/api/account/' + mode, v);
          if (!data) return;
          form.reset();
          after(data);
        } catch (err) {
          setStatus(form, err.message, 'err');
          if (err.status === 409 && mode === 'signup') {
            const email = v.email;
            showTab('login');
            $('[data-auth-form="login"] [name="email"]', page).value = email;
            setStatus($('[data-auth-form="login"]', page), err.message, 'err');
          }
        }
      });
    });

    const profile = $('[data-profile-form]', page);
    if (profile) {
      addLoader(profile);
      profile.addEventListener('submit', async (e) => {
        e.preventDefault();
        try {
          const res = await fetch('/api/account/profile', { method: 'PUT', headers: API_HEADERS, credentials: 'same-origin', body: JSON.stringify(formValues(profile)) });
          const data = await res.json().catch(() => ({}));
          if (!res.ok) throw new Error(data.error || 'Your details could not be saved.');
          account.set(data);
          setStatus(profile, 'Your details have been saved.', 'ok');
        } catch (err) { setStatus(profile, err.message === 'Failed to fetch' ? 'Could not connect. Please try again.' : err.message, 'err'); }
      });
    }

    const pw = $('[data-password-form]', page);
    if (pw) {
      addLoader(pw);
      pw.addEventListener('submit', async (e) => {
        e.preventDefault();
        const v = formValues(pw);
        if (v.next !== v.confirm) {
          $('[name="confirm"]', pw).closest('.field').classList.add('invalid');
          return;
        }
        try {
          const data = await submitForm(pw, '/api/account/password', { current: v.current, next: v.next });
          if (!data) return;
          pw.reset();
          setStatus(pw, 'Password changed. You have been signed out on your other devices.', 'ok');
        } catch (err) { setStatus(pw, err.message, 'err'); }
      });
    }

    $$('[data-sign-out]').forEach((b) => b.addEventListener('click', signOut));
  }

  initAccountPage();
  drawAccount();

  // Check the account with the server (the saved state above is only a fast first guess).
  fetch('/api/account/me', { headers: { Accept: 'application/json' }, credentials: 'same-origin' })
    .then((r) => (r.ok ? r.json() : Promise.reject(new Error('status ' + r.status))))
    .then((me) => account.set(me))
    .catch(() => {
      if (!account.me) drawAccount();
    });

  /* ---------- "What can we build for you?" quick picks on Book a Service ---------- */
  $$('[data-pick-category]').forEach((card) => card.addEventListener('click', () => {
    const radio = $('input[name="category"][value="' + card.getAttribute('data-pick-category') + '"]');
    if (radio) radio.checked = true;
    const select = $('#b-service');
    if (select) select.value = card.getAttribute('data-pick-service') || '';
    $$('[data-pick-category]').forEach((c) => c.classList.toggle('is-picked', c === card));
    const target = $('#request');
    if (target) target.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }));

  /* ---------- File drop zones (resume, project documents) ---------- */

  /* Each file uploads on its own as soon as it is chosen, with a progress bar, so
     sending the form itself stays instant. The form then sends the file ids. */
  const FILE_EXT = ['pdf', 'doc', 'docx', 'odt', 'rtf', 'txt', 'ppt', 'pptx', 'xls', 'xlsx', 'csv', 'png', 'jpg', 'jpeg', 'webp', 'zip'];
  const FILE_MAX = 4 * 1024 * 1024;
  const fmtSize = (n) => (n < 1024 * 1024 ? Math.max(1, Math.round(n / 1024)) + ' KB' : (n / 1024 / 1024).toFixed(1) + ' MB');
  const FILE_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5"/></svg>';

  function makeDropzone(zone) {
    const input = $('input[type="file"]', zone);
    const list = $('.dz-list', zone);
    const note = $('.dz-error', zone);
    const max = Number(zone.getAttribute('data-max')) || 3;
    let items = [];

    const showError = (text) => { note.textContent = text || ''; note.hidden = !text; };
    const refresh = () => {
      zone.classList.toggle('has-files', items.length > 0);
      const count = $('.dz-count', zone);
      if (count) count.textContent = items.length ? items.length + ' of ' + max + ' files' : '';
    };

    function remove(item) {
      if (item.xhr) item.xhr.abort();
      if (item.id) fetch('/api/account/attachments/' + item.id, { method: 'DELETE', headers: API_HEADERS, credentials: 'same-origin' }).catch(() => {});
      items = items.filter((x) => x !== item);
      item.li.remove();
      refresh();
    }

    function upload(file) {
      const ext = (file.name.split('.').pop() || '').toLowerCase();
      if (!FILE_EXT.includes(ext)) { showError('"' + file.name + '" is not a supported file type.'); return; }
      if (file.size > FILE_MAX) { showError('"' + file.name + '" is larger than 4 MB. Please compress it or send a smaller file.'); return; }
      if (!file.size) { showError('"' + file.name + '" is empty.'); return; }
      if (items.length >= max) { showError('You can attach up to ' + max + ' files.'); return; }

      const bar = el('i');
      const state = el('span', { className: 'dz-state', text: 'Uploading...' });
      const item = { name: file.name, id: '', status: 'uploading', xhr: null };
      const icon = el('span', { className: 'dz-file-icon' }); icon.innerHTML = FILE_ICON;
      item.li = el('li', { className: 'dz-file is-uploading' }, [
        icon,
        el('div', { className: 'dz-file-main' }, [
          el('div', { className: 'dz-file-top' }, [el('strong', { text: file.name }), el('span', { text: fmtSize(file.size) })]),
          el('div', { className: 'dz-progress' }, [bar]),
          state,
        ]),
        iconButton('close', 'Remove ' + file.name, () => remove(item), 'dz-remove'),
      ]);
      list.appendChild(item.li);
      items.push(item);
      refresh();

      const xhr = new XMLHttpRequest();
      item.xhr = xhr;
      xhr.open('POST', '/api/account/attachments');
      xhr.setRequestHeader('X-Requested-With', 'veyonix');
      xhr.setRequestHeader('X-File-Name', encodeURIComponent(file.name));
      xhr.setRequestHeader('Content-Type', 'application/octet-stream');
      xhr.upload.onprogress = (e) => { if (e.lengthComputable) bar.style.width = Math.round((e.loaded / e.total) * 100) + '%'; };
      xhr.onload = () => {
        item.xhr = null;
        let data = {};
        try { data = JSON.parse(xhr.responseText); } catch (_) { /* not JSON */ }
        if (xhr.status === 201 && data.id) {
          item.id = data.id;
          item.status = 'done';
          item.li.classList.remove('is-uploading');
          item.li.classList.add('is-done');
          bar.style.width = '100%';
          state.textContent = 'Uploaded';
        } else {
          item.status = 'error';
          item.li.classList.remove('is-uploading');
          item.li.classList.add('is-error');
          state.textContent = data.error || (xhr.status === 413 ? 'This file is too large.' : 'Upload failed. Remove it and try again.');
        }
      };
      xhr.onerror = () => {
        item.xhr = null;
        item.status = 'error';
        item.li.classList.remove('is-uploading');
        item.li.classList.add('is-error');
        state.textContent = 'Upload failed. Check your connection, remove the file and try again.';
      };
      xhr.send(file);
    }

    function addFiles(fileList) {
      showError('');
      Array.from(fileList || []).forEach(upload);
    }

    input.addEventListener('change', () => { addFiles(input.files); input.value = ''; });
    ['dragenter', 'dragover'].forEach((t) => zone.addEventListener(t, (e) => { e.preventDefault(); zone.classList.add('is-over'); }));
    ['dragleave', 'dragend'].forEach((t) => zone.addEventListener(t, (e) => { if (!zone.contains(e.relatedTarget)) zone.classList.remove('is-over'); }));
    zone.addEventListener('drop', (e) => { e.preventDefault(); zone.classList.remove('is-over'); addFiles(e.dataTransfer && e.dataTransfer.files); });

    return {
      busy: () => items.some((x) => x.status === 'uploading'),
      failed: () => items.some((x) => x.status === 'error'),
      ids: () => items.filter((x) => x.status === 'done').map((x) => x.id),
      reset: () => { items.forEach((x) => x.li.remove()); items = []; showError(''); refresh(); },
    };
  }

  const dropzones = new Map();
  $$('[data-dropzone]').forEach((zone) => dropzones.set(zone, makeDropzone(zone)));
  if (dropzones.size) {
    // A file dropped next to the box should not open in the browser and leave the form.
    ['dragover', 'drop'].forEach((t) => window.addEventListener(t, (e) => { if (!e.target.closest || !e.target.closest('[data-dropzone]')) e.preventDefault(); }));
  }

  /* ---------- Contact, booking and internship forms ---------- */

  // A call can only be booked from today onwards.
  $$('input[type="date"][data-min-today]').forEach((input) => {
    const d = new Date();
    input.min = new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
  });

  $$('form[data-form]').forEach((form) => {
    addLoader(form);
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const payload = Object.assign({ type: form.getAttribute('data-form') }, formValues(form));
      const zoneEl = $('[data-dropzone]', form);
      const dz = zoneEl ? dropzones.get(zoneEl) : null;
      if (dz) {
        if (dz.busy()) { setStatus(form, 'Please wait until your files finish uploading.', 'err'); return; }
        if (dz.failed()) { setStatus(form, 'One of your files did not upload. Remove it (or try again) before sending.', 'err'); return; }
        payload.attachments = dz.ids();
      }
      try {
        const data = await submitForm(form, '/api/messages', payload);
        if (!data) return;
        if (dz) dz.reset();
        const panelSel = form.getAttribute('data-success-panel');
        const panel = panelSel ? $(panelSel) : null;
        form.reset();
        if (panel) {
          form.hidden = true;
          const bar = $('[data-auth-bar="' + payload.type + '"]');
          if (bar) bar.hidden = true;
          panel.hidden = false;
          panel.focus();
        } else {
          setStatus(form, form.getAttribute('data-success') || 'Thank you. Your message has been sent.', 'ok');
        }
        if (form.getAttribute('data-auth') === 'required') {
          // Refresh the account so its list of requests includes this one.
          fetch('/api/account/me', { credentials: 'same-origin' }).then((r) => r.json()).then((me) => {
            account.me = me && me.user ? me : null;
            if (account.me) keep.set('vx-me', account.me);
            drawAccount();
          }).catch(() => {});
        }
      } catch (err) {
        if (err.status === 401) { account.set(null); setStatus(form, ''); return; }
        if (err.status === 403 && err.data && err.data.verify) {
          fetch('/api/account/me', { credentials: 'same-origin' }).then((r) => r.json()).then((me) => account.set(me)).catch(() => {});
        }
        if (err.status === 409 && err.data && err.data.duplicate) {
          fetch('/api/account/me', { credentials: 'same-origin' }).then((r) => r.json()).then((me) => account.set(me)).catch(() => {});
        }
        setStatus(form, err.offline ? 'Your message could not be sent. Please check your connection, or contact us by email or WhatsApp.' : err.message, 'err');
      }
    });
  });

  /* ---------- 3D effects ----------
     Kept light so pages never lag: only CSS transforms change (handled by the
     graphics card), pointer work is batched to one update per frame, spinning
     shapes stop when they are off screen, and nothing runs on touch screens or
     when the visitor has asked for reduced motion. */
  (function effects3d() {
    const calm = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const mouse = window.matchMedia('(hover: hover) and (pointer: fine)').matches;

    // Pause spinning shapes while they are off screen.
    const spinners = $$('.hero-orbit, .proj-cube');
    if (spinners.length && 'IntersectionObserver' in window) {
      const io = new IntersectionObserver((entries) => {
        entries.forEach((e) => e.target.classList.toggle('is-paused', !e.isIntersecting));
      });
      spinners.forEach((s) => io.observe(s));
    }
    if (calm || !mouse) return;

    // Cards lean toward the pointer, with a soft light reflection.
    document.documentElement.classList.add('can-tilt');
    const SEL = '.project, .do-card, .pick-card, .track-card, .path-card, .member';
    let card = null;
    let last = null;
    let frame = 0;
    const draw = () => {
      frame = 0;
      if (!card || !last) return;
      const r = card.getBoundingClientRect();
      const x = Math.min(1, Math.max(0, (last.clientX - r.left) / r.width));
      const y = Math.min(1, Math.max(0, (last.clientY - r.top) / r.height));
      card.style.setProperty('--ry', ((x - 0.5) * 7).toFixed(2) + 'deg');
      card.style.setProperty('--rx', ((0.5 - y) * 7).toFixed(2) + 'deg');
      card.style.setProperty('--mx', (x * 100).toFixed(1) + '%');
      card.style.setProperty('--my', (y * 100).toFixed(1) + '%');
    };
    const release = () => {
      if (!card) return;
      card.classList.remove('is-tilting');
      ['--rx', '--ry', '--mx', '--my'].forEach((k) => card.style.removeProperty(k));
      card = null;
    };

    // The home page visual leans gently with the pointer.
    const scene = $('[data-parallax]');
    const hero = scene && scene.closest('section');
    let heroFrame = 0;
    let heroPoint = null;
    const drawHero = () => {
      heroFrame = 0;
      if (!heroPoint) { scene.style.setProperty('--px', '0'); scene.style.setProperty('--py', '0'); return; }
      const r = hero.getBoundingClientRect();
      scene.style.setProperty('--px', (((heroPoint.clientX - r.left) / r.width - 0.5) * 2).toFixed(3));
      scene.style.setProperty('--py', (((heroPoint.clientY - r.top) / r.height - 0.5) * 2).toFixed(3));
    };
    if (hero) {
      hero.addEventListener('pointermove', (e) => { heroPoint = e; if (!heroFrame) heroFrame = requestAnimationFrame(drawHero); }, { passive: true });
      hero.addEventListener('pointerleave', () => { heroPoint = null; if (!heroFrame) heroFrame = requestAnimationFrame(drawHero); });
    }

    document.addEventListener('pointermove', (e) => {
      const next = e.target instanceof Element ? e.target.closest(SEL) : null;
      if (next !== card) {
        release();
        card = next;
        if (card) card.classList.add('is-tilting');
      }
      last = e;
      if (card && !frame) frame = requestAnimationFrame(draw);
    }, { passive: true });
    document.addEventListener('pointerleave', release);
    window.addEventListener('blur', release);
  })();
})();
