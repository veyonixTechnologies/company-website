# Veyonix Technologies website

The public website plus a password-protected admin panel. Visitors can view every page without signing in. Team members sign in at `/admin` to manage the site.

## What the admin panel can change

| Section | What it controls |
| --- | --- |
| Dashboard | Overview: published projects, featured projects, unread messages, internship applications, chatbot status. |
| Homepage | Homepage image, featured projects (up to three), and all homepage text. Project statistics are counted automatically from published projects. |
| Projects | Add, edit, delete and reorder projects. Name, published and featured switches, category, status, short introduction, problem statement, objectives, description, features, technology category, technologies, cover image, illustration, preview caption, up to 12 screenshots, demo link, page address and chatbot keywords. The homepage, Projects page, project details pages and chatbot all read this one list. |
| About Us | Company introduction, mission, vision and company facts. |
| Team members | Name, role, bio, photo, LinkedIn and GitHub links, shown on About Us. |
| Software services / Hardware services / Technologies | The Services page, the homepage services list and the technologies section. |
| FAQs | Questions on the Book a Service page. |
| Chatbot knowledge | Assistant name, welcome message, suggested questions, on or off, a test box, and the knowledge base (topics, keywords, answers, contact buttons, links). |
| Messages | Contact enquiries, booking requests and internship applications. |
| Company information | Email, phone, WhatsApp number, Instagram and other social links, address, working hours and an optional replacement logo. |
| All page text | Every heading and paragraph on every page, including the Privacy Policy and Terms. |
| Account | Change the admin password. |

## Visitor accounts

Anyone can browse the website without an account. To **apply for an internship** or **book a service**, a visitor must sign in (or create a free account) at `/account.html`. The Contact form stays open to everyone.

- **One internship application per person.** The same account, email address or phone number cannot apply twice. If you delete an application in the admin panel, that person can apply again.
- **Bookings:** an identical request cannot be sent twice within 24 hours, and each account can have at most 5 requests waiting for a reply.
- **Status tracking:** in **Messages**, set a status on each application (Received, Under review, Shortlisted, Selected, Not selected) or booking (Received, Contacted, In progress, Completed, Declined). The visitor sees it on their account page.
- **Visitor accounts** (admin panel) lists every account. Use **Reset password** when someone forgets their password (share the temporary password privately), or delete an account.
- Passwords are stored as secure scrypt hashes. Visitors stay signed in for 30 days; changing or resetting a password signs out their other devices. Sign-ins are limited to 10 attempts per account every 15 minutes. Limits per network are generous (20 sign-ups an hour, 60 sign-in attempts per 15 minutes) because students often apply together from one college Wi-Fi, which shares a single address. Application and booking limits apply per account, not per network.
- Accounts are saved in `data/users.json` (file storage) or in Upstash Redis on Vercel.

## Attached files (resumes and project documents)

The internship form (up to 3 files) and the Book a Service form (up to 5 files) have a drag-and-drop box for documents: PDF, Word, PowerPoint, Excel, text, images or ZIP, up to 4 MB each.

- Each file uploads with a progress bar as soon as it is chosen, so sending the form stays instant.
- The server checks every file's contents (not only its name) before accepting it.
- Files appear under the message in **Messages > Attached files**. Click a name to download it. Files are only available to the admin panel and are always downloaded, never opened in the browser.
- Deleting a message deletes its files. Files uploaded but never sent with a form are removed after 24 hours.
- On Vercel, files are stored in Upstash Redis (the free plan holds 256 MB, roughly a thousand resumes). Download and delete old applications from time to time, or upgrade the Upstash plan if you receive many files.

## Email verification and password reset

When an email service is set up, every new account must enter a 6-digit code sent to its email address before it can apply for an internship or book a service. Visitors can also reset a forgotten password themselves ("Forgot your password?" on the sign-in page). Codes expire after 15 minutes and allow 5 attempts; a new code can be requested once a minute.

**Until an email service is set up, verification is off**: accounts work without it and the admin Dashboard shows a reminder. Accounts created before you turn it on will be asked to verify the next time they apply or book. In **Visitor accounts** you can also mark an email as verified by hand.

### Option A: Gmail (quickest, free, about 500 emails a day)

1. Sign in to the company Gmail account and turn on **2-Step Verification** (Google Account > Security).
2. Open **Google Account > Security > App passwords**, create one named "Veyonix website" and copy the 16-character password.
3. In Vercel > Settings > Environment Variables, add:
   - `SMTP_HOST` = `smtp.gmail.com`
   - `SMTP_USER` = the Gmail address
   - `SMTP_PASS` = the 16-character App Password (without spaces)
4. Redeploy. The Dashboard reminder disappears when it is working.

### Option B: Resend (best once you use your own domain)

Create an account at resend.com, verify `veyonixtechnologies.in` (it gives you DNS records to add), create an API key and set `RESEND_API_KEY` and `MAIL_FROM` (for example `Veyonix Technologies <no-reply@veyonixtechnologies.in>`). Emails from your own domain are less likely to land in spam.

For a local test without sending real emails, run with `$env:MAIL_DEV="1"`: the codes are printed in the server window instead.

## Google sign-in

When set up, the sign-in page and the internship and booking pages show **Continue with Google**. The sign-in is handled by the server (no Google script loads on the website). Google confirms the email address, so these visitors skip the email code.

- If a Google email matches an existing account, Google is linked to that account. (If that account had never verified its email, its password is removed, in case someone else created it with that address.)
- Google accounts start without a phone number; the internship and booking forms ask for it and save it to the account.
- Google accounts can add a password later under **My details** on the account page, or with "Forgot your password?".

Until it is set up, the button stays hidden and the admin Dashboard shows a reminder.

### Setting it up (about 10 minutes)

1. Go to https://console.cloud.google.com, create a project (for example "Veyonix website").
2. **APIs & Services > OAuth consent screen**: choose **External**, enter the app name "Veyonix Technologies", your support email, the logo if you like, and add `veyonixtechnologies.in` as an authorised domain. Add the scopes `openid`, `email` and `profile`. Publish the app (move it from Testing to In production) so anyone can sign in.
3. **APIs & Services > Credentials > Create credentials > OAuth client ID**: type **Web application**. Under **Authorised redirect URIs** add exactly:
   - `https://veyonixtechnologies.in/api/account/google/callback`
   - `http://localhost:3000/api/account/google/callback` (optional, for testing on your computer)
4. Copy the **Client ID** and **Client secret** into Vercel > Settings > Environment Variables as `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`, then redeploy.

If the site is also reachable at another address (for example `www.` or a `.vercel.app` address), either add that callback address in Google too, or set `GOOGLE_REDIRECT_URI` to `https://veyonixtechnologies.in` so everyone is sent back to the main address.

## Speed

- Each page draws instantly from the content saved in the visitor's browser on their last visit, then updates if anything changed.
- `/api/site` is cached at the Vercel edge for 15 seconds (refreshed in the background), so admin changes appear on the website within about 15 seconds.
- Large data (messages, accounts) is only loaded by the requests that need it, so saving a form never slows down page loads.

## Chat assistant

Every page has a chat button in the bottom-right corner (VEYONIX AI ASSISTANT). It answers from:

- the **Chatbot knowledge** entries in the admin panel (company, founding date, founder, CEO, internships and anything you add),
- the published **projects**, **services** and **company information**, which it reads automatically.

It never makes up a founding date, founder or CEO: those answers say the information has not been added yet until you fill them in. When someone wants to contact the CEO, discuss business or start a project, it shows **Email the company**, **Contact via WhatsApp** and **Submit a project enquiry** buttons that use your official contact details.

**Without an API key** (the default) it picks the best matching answer. This costs nothing.

**With an API key** it uses Claude to write natural answers, using only the same knowledge. To turn this on, set these environment variables on the server and restart:

| Variable | Value |
| --- | --- |
| `ANTHROPIC_API_KEY` | Your API key from console.anthropic.com. It stays on the server and is never sent to the browser. |
| `CHAT_MODEL` | Optional. Defaults to `claude-opus-5-5`. Set `claude-haiku-5-5` for a much cheaper model. |

In PowerShell, for a local test:

```
$env:ANTHROPIC_API_KEY="your-key"; npm start
```

AI answers are billed by Anthropic per use. If the AI service fails or the key is wrong, the assistant automatically falls back to matching answers. Each visitor can send up to 30 chat messages per 5 minutes. The admin panel's Dashboard and Chatbot sections show whether AI answers are on.

## Pages

Home, About Us, Projects, Services, Internship and Contact are in the main menu, with **Sign in** (or the visitor's name) and **Book a Service** on the right. `/account.html` is the sign-in, sign-up and My account page. Each project has its own page at `/project.html?p=<page address>`. Book a Service, Privacy Policy and Terms are linked from other pages. The old `/software.html` and `/hardware.html` addresses redirect to the Services page. `sitemap.xml` is generated by the server and lists every published project; set `SITE_URL` if your domain is not `https://veyonixtechnologies.in`.

## Run it on your computer

You need Node.js 18 or newer.

```
npm install
npm run create-admin
npm start
```

Then open http://localhost:3000 for the website and http://localhost:3000/admin for the admin panel.

If no admin account exists yet and the `ADMIN_USERNAME` and `ADMIN_PASSWORD` environment variables are set, the server creates the account from them when it starts. No password is stored in the code.

`npm run create-admin` asks for a username and password (at least 8 characters). Run it again any time to reset a forgotten password.

## Editing page layouts

Page text is edited in the admin panel. To change the layout or structure of a page, edit the files in `site-src/` and run:

```
npm run build
```

This adds the shared header and footer to each page and writes the finished pages to `public/`. Do not edit `public/*.html` directly, because the next build replaces them.

## Where form details are saved, and Google Sheets

Every internship application, service booking and contact message is always saved on the server and appears in the admin panel (`/admin`) under **Messages**, with its attached files. Visitors see their own applications and bookings under **My account**.

Each one can also be copied to a Google Sheet, with one tab per kind: **Internship applications**, **Service bookings** and **Contact messages**. Every detail from the form becomes a column: date and time (Indian time), reference, name, email, phone, all form fields, the message, and attached file names with a download link that works after signing in to the admin panel. The copy is sent by the server, so no Google address or key is ever visible in the browser.

1. Open the Google Sheet. Click **Extensions > Apps Script**, delete the sample code, and paste in everything from [`scripts/google-sheets.gs`](scripts/google-sheets.gs).
2. In the pasted code, change `replace-with-a-long-random-text` to your own long random text (a password nobody else knows). Click **Save**.
3. Click **Deploy > New deployment**, click the gear and choose **Web app**. Set **Execute as: Me** and **Who has access: Anyone**, then click **Deploy**. Allow the permissions Google asks for, and copy the **Web app URL** (it ends in `/exec`).
4. In Vercel, open the project > **Settings > Environment Variables** and add:
   - `SHEETS_WEBHOOK_URL`: the web app URL
   - `SHEETS_WEBHOOK_SECRET`: the same text you put in the code
   - Optional `SITE_URL`: your website address, for example `https://veyonixtechnologies.in`, used in the file download links
5. Redeploy (**Deployments > ... > Redeploy**). Send a test application: a new row appears within a few seconds.

"Anyone" only means the website's server can send rows to the script. Rows are only added when the secret matches, and nobody can read the sheet unless you share it.

In PowerShell, for a local test:

```
$env:SHEETS_WEBHOOK_URL="https://script.google.com/macros/s/.../exec"; $env:SHEETS_WEBHOOK_SECRET="your-secret"; npm start
```

Each message in the admin panel shows whether it was copied to Google Sheets. If you change the script later, use **Deploy > Manage deployments > Edit > New version** so the URL stays the same.

## Where data is stored

Everything you add in the admin panel is saved in the `data` folder:

- `data/content.json`: projects, team, services, page text and company details
- `data/messages.json`: form messages
- `data/users.json`: visitor accounts (passwords stored as secure hashes)
- `data/uploads/`: uploaded images
- `data/admin.json`: the admin account (the password is stored as a secure hash)

Back up the `data` folder regularly. Do not upload it to GitHub (it is already listed in `.gitignore`).

## Before you launch

- [ ] Set `ADMIN_USERNAME` and `ADMIN_PASSWORD` in Vercel, redeploy, and sign in at `/admin` once
- [ ] Fill in **Company details** (email, phone, address)
- [ ] Add the four **team members** (name, role, photo)
- [ ] Check the seven projects: names, statuses and descriptions. Upload real screenshots or photos where you have them, and add a demo link only for projects that are really online
- [ ] In **Chatbot knowledge**, fill in the founding date, founder and CEO answers if you want the assistant to share them
- [ ] Optional: connect Google Sheets for internship applications (see above)
- [ ] In **Page text**, open **Terms and Conditions** and replace `[your city, state]` in the governing law section. Check that both legal pages match how you work, and have them reviewed if you can
- [ ] Update the "Last updated" date on both legal pages whenever you change them
- [ ] Host it and connect your custom domain with HTTPS (see below)

Favicon: the site uses `public/favicon.ico` and `public/assets/img/favicon-32.png` as its browser tab icon. There is no "made with AI" tag anywhere in the site.

The admin panel is at `/admin`. It is no longer linked from the public footer; bookmark it.

## Hosting and custom domain

### Vercel (current hosting)

The site runs on Vercel: pages are served from `public/`, and `api/index.js` runs the server for `/api`, `/uploads` and `/sitemap.xml` (see `vercel.json`). Vercel cannot keep files, so the admin panel saves everything (content, messages, the admin account and uploaded images) in **Upstash Redis**. Without it the website shows its default content and the admin panel cannot save changes.

One-time setup:

1. In the Vercel dashboard, open the project > **Storage** > **Create Database** > **Upstash for Redis** (the free plan is enough) and connect it to this project. This adds the `KV_REST_API_URL` and `KV_REST_API_TOKEN` environment variables.
2. In **Settings > Environment Variables**, add `ADMIN_USERNAME` and `ADMIN_PASSWORD` with the admin details you want.
3. Redeploy (Deployments > ⋯ > Redeploy, or push to GitHub).
4. Open `/admin` and sign in with those details.

The two `ADMIN_*` variables are only used while no admin account is saved. After the first deployment that creates the account, password changes made under **Account** take over, and you can delete the `ADMIN_PASSWORD` variable from Vercel. To reset a forgotten password, run `npm run create-admin` on your computer with the same two `KV_REST_API_*` values set (copy them from Vercel > Settings > Environment Variables).

Uploaded images are limited to 3 MB each (the admin panel shrinks large photos automatically).

### Other hosts

This site needs a host that runs Node.js and keeps files on disk, because the admin panel saves content and images to the `data` folder. Good options:

- **A small VPS** (DigitalOcean, Hostinger VPS, AWS Lightsail and similar): full control, data stays on the server's disk.
- **Render or Railway**: add a persistent disk and set the `DATA_DIR` environment variable to the disk's path, otherwise your content is lost on every redeploy.

Shared hosting that only serves HTML/PHP files, and static hosts such as GitHub Pages or Netlify, will **not** run the admin panel.

Settings for production:

| Environment variable | Value |
| --- | --- |
| `NODE_ENV` | `production` (makes the sign-in cookie HTTPS-only) |
| `PORT` | The port your host gives you (default 3000) |
| `DATA_DIR` | Path to a persistent folder, if your host needs one |
| `TRUST_PROXY` | `1` if the site runs behind a proxy or load balancer (Render, Railway, Nginx) |

To create the admin account on a host without an interactive terminal, set `ADMIN_USERNAME` and `ADMIN_PASSWORD` and run `npm run create-admin` once, then remove those two variables.

Connecting the domain:

1. Buy the domain from any registrar (GoDaddy, Namecheap, Hostinger and so on).
2. In your host's dashboard, add the custom domain. It will show the DNS records to create (usually an `A` record pointing to an IP address, or a `CNAME` record).
3. Add those records in the registrar's DNS settings. Changes can take up to a day to apply.
4. Turn on HTTPS. Render and Railway do this automatically. On a VPS, put Nginx or Caddy in front of the app and use a free Let's Encrypt certificate.

## Security notes

- Sign-in is limited to 10 attempts per 15 minutes per IP address.
- Sessions last 8 hours. Changing the password signs out all other sessions. Sign-in attempts are counted in Redis on Vercel, so the limit applies across all server instances.
- Contact and booking forms are limited to 6 messages per 10 minutes per IP address and include a hidden spam trap.
- Uploaded files are checked to be real JPG, PNG or WebP images, up to 3 MB.
