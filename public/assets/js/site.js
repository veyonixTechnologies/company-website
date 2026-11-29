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
        el('span', { className: 'project-cat', text: CATEGORY[p.category] || '' }),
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

  function initChat(config) {
    if (!config || !config.enabled) return;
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

  fetch('/api/site', { headers: { Accept: 'application/json' } })
    .then((r) => (r.ok ? r.json() : Promise.reject(new Error('status ' + r.status))))
    .then(apply)
    .catch(() => {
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

  $$('form[data-form]').forEach((form) => {
    const status = $('.form-status', form);
    const button = $('button[type="submit"]', form);
    form.appendChild(el('div', { className: 'form-loading', role: 'status', 'aria-live': 'polite' }, [
      el('div', { className: 'loader', 'aria-hidden': 'true' }, [el('i'), el('i'), el('i'), el('i'), el('i')]),
      el('span', { text: form.getAttribute('data-loading') || 'Sending...' }),
    ]));

    form.addEventListener('input', (e) => {
      const field = e.target.closest('.field');
      if (field) field.classList.remove('invalid');
    });

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      status.className = 'form-status';
      if (!validate(form)) {
        const bad = $('.field.invalid input, .field.invalid select, .field.invalid textarea', form);
        if (bad) bad.focus();
        return;
      }
      const payload = { type: form.getAttribute('data-form') };
      new FormData(form).forEach((v, k) => { payload[k] = String(v); });

      button.disabled = true;
      form.classList.add('is-sending');
      form.setAttribute('aria-busy', 'true');
      try {
        const res = await fetch('/api/messages', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || 'Your message could not be sent.');
        form.reset();
        const panelSel = form.getAttribute('data-success-panel');
        const panel = panelSel ? $(panelSel) : null;
        if (panel) {
          form.hidden = true;
          panel.hidden = false;
          panel.focus();
        } else {
          status.textContent = form.getAttribute('data-success') || 'Thank you. Your message has been sent.';
          status.className = 'form-status ok';
        }
      } catch (err) {
        status.textContent = err.message === 'Failed to fetch'
          ? 'Your message could not be sent. Please check your connection, or contact us by email or WhatsApp.'
          : err.message;
        status.className = 'form-status err';
      } finally {
        button.disabled = false;
        form.classList.remove('is-sending');
        form.removeAttribute('aria-busy');
      }
    });
  });
})();
