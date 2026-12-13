/*
 * Reads the person shown on the open page. Injected by the side panel with chrome.scripting.executeScript only while
 * the panel is open, on LinkedIn, Gmail and WhatsApp Web. Read-only: it never changes the page, and the last
 * expression is the result. Sites change their pages often, so every reader is best effort and falls back to nothing.
 */
(() => {
  const clean = (v, max = 120) => (typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f‎‏‪-‮]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max) : '') || undefined;
  const text = (sel, root = document) => clean(root.querySelector(sel)?.textContent);
  const emailRe = /^[^\s@<>()]+@[^\s@<>()]+\.[a-z]{2,}$/i;
  const host = location.hostname;
  const out = { site: null, pageUrl: location.href.split('#')[0].slice(0, 500) };

  if (host === 'www.linkedin.com') {
    out.site = 'linkedin';
    const m = /^\/in\/([^/]+)/.exec(location.pathname);
    if (!m) return { ...out, hint: 'Open a person’s LinkedIn profile.' };
    out.pageUrl = `https://www.linkedin.com/in/${m[1]}/`;
    const main = document.querySelector('main') ?? document;
    out.name = text('h1', main) ?? clean(document.title.replace(/\s*\|\s*LinkedIn.*$/, '').replace(/^\(\d+\)\s*/, ''));
    out.title = text('.text-body-medium.break-words', main);
    out.city = text('.text-body-small.inline.t-black--light.break-words', main);
    const at = out.title && /\s(?:at|@)\s(.+)$/i.exec(out.title);
    if (at) out.company = clean(at[1]);
    // The "Contact info" window, when open, shows email and phone.
    const mail = [...document.querySelectorAll('a[href^="mailto:"]')].map((a) => a.getAttribute('href').slice(7)).find((e) => emailRe.test(e));
    if (mail) out.email = mail.toLowerCase();
    const phone = text('.pv-contact-info__contact-type.ci-phone span.t-14, section.ci-phone li span');
    if (phone && /^[+0-9 ()-]{7,20}$/.test(phone)) out.mobile = phone;
    return out;
  }

  if (host === 'mail.google.com') {
    out.site = 'gmail';
    const me = (/[^\s]+@[^\s]+/.exec(document.title) ?? [''])[0].toLowerCase();
    const people = [...document.querySelectorAll('span.gD[email], span.g2[email]')]
      .map((el) => ({ email: (el.getAttribute('email') ?? '').toLowerCase(), name: clean(el.getAttribute('name') ?? el.textContent) }))
      .filter((p) => emailRe.test(p.email) && p.email !== me);
    const p = people[people.length - 1];
    if (!p) return { ...out, hint: 'Open an email to look up its sender.' };
    out.email = p.email;
    out.name = p.name && p.name !== p.email ? p.name : clean(p.email.split('@')[0].replace(/[._-]+/g, ' '));
    const domain = p.email.split('@')[1];
    if (domain && !/^(gmail|googlemail|yahoo|ymail|outlook|hotmail|live|icloud|me|rediffmail|proton|protonmail|aol|zoho)\./i.test(domain)) out.company = clean(domain.split('.').slice(-3, -1).join('.') || domain);
    const subject = text('h2.hP');
    if (subject) out.note = `Email: ${subject}`;
    out.pageUrl = 'https://mail.google.com/'; // the address of a mailbox thread is private to the person; not saved
    return out;
  }

  if (host === 'web.whatsapp.com') {
    out.site = 'whatsapp_web';
    out.pageUrl = undefined;
    const header = document.querySelector('#main header');
    if (!header) return { ...out, hint: 'Open a chat in WhatsApp Web.' };
    const title = clean(header.querySelector('span[title]')?.getAttribute('title') ?? header.querySelector('span[dir="auto"]')?.textContent);
    // Message ids carry the chat's number: "false_919876543210@c.us_…". Groups (@g.us) are skipped.
    const ids = [...document.querySelectorAll('#main [data-id]')].map((el) => el.getAttribute('data-id') ?? '');
    const num = ids.map((id) => /^(?:true|false)_(\d{8,15})@c\.us/.exec(id)?.[1]).find(Boolean);
    if (ids.some((id) => /@g\.us/.test(id)) && !num) return { ...out, hint: 'This is a group chat. Open a chat with one person.' };
    if (num) out.mobile = `+${num}`;
    if (title && !/^\+?[0-9 ()-]{7,20}$/.test(title)) out.name = title;
    else if (title && !out.mobile) out.mobile = title;
    return out;
  }

  return { ...out, hint: 'Open LinkedIn, Gmail or WhatsApp Web to look someone up.' };
})();
