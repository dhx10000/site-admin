# Site editor

A chat-based editor for customers' plain HTML websites. The customer logs in, sees their site next to a chat, asks for changes in plain words (English or Polish), sees the result in seconds, and presses **Publish** to put it live.

## How it works

| Step | What happens |
| --- | --- |
| Log in | Each customer has an email and password (see `CUSTOMERS` below) and only sees their own site. |
| Preview | The site is shown from the `ai-draft` branch of its GitHub repository. The editor knows which page the customer is on. |
| Chat | Claude reads and edits the site's files. All edits from one message become one commit on `ai-draft`, and the preview reloads. |
| Undo / Discard | Undo removes the last unpublished change; Discard removes all of them. |
| Publish | `ai-draft` is merged into the live branch (`main`). Vercel deploys the site as usual. |

Rules for Claude come from two places: the built-in rules in `lib/agent.ts` (keep the design, no trackers or external scripts, reply in the customer's language) and an optional `AGENTS.md` in each customer's site repository.

## Set up on Vercel

1. Import this repository as a new Vercel project (Framework: Next.js).
2. Add these environment variables (all **Secret** except where noted):

| Name | Value |
| --- | --- |
| `SESSION_SECRET` | a random string of at least 32 characters (`openssl rand -hex 32`) |
| `GITHUB_TOKEN` | a fine-grained GitHub token, **Contents: Read and write** on every customer site repository |
| `ANTHROPIC_API_KEY` | the default Anthropic API key |
| `CUSTOMERS` | the customer list, one line of JSON (below) |
| `ANTHROPIC_MODEL` | optional (Config), default `claude-sonnet-5-5` |

3. Deploy.

### `CUSTOMERS`

```json
[{"id":"harbor","name":"Harbor & Pine Accounting","email":"owner@example.com","passwordHash":"scrypt$…","repo":"dhx10000/test-site","branch":"main","liveUrl":"https://test-site.vercel.app","anthropicKeyEnv":"ANTHROPIC_API_KEY_HARBOR"}]
```

- `id`: short, letters and digits only. `branch`: the branch Vercel deploys (default `main`).
- `passwordHash`: run `npm run hash-password -- "their password"` and paste the output.
- `anthropicKeyEnv` (optional): the name of another environment variable holding this customer's own Anthropic key, so the usage is billed to them.
- `githubTokenEnv` (optional): the name of another environment variable holding a GitHub token for this customer's repository. Use it when the site belongs to another developer's GitHub account: they create a fine-grained token (only that repository, **Contents: Read and write**), and the editor's changes are saved under their name, so their Vercel team deploys them.

### Adding a customer

1. Their site must be in a GitHub repository that Vercel deploys from `main`.
2. Give `GITHUB_TOKEN` access to that repository (GitHub → Settings → Developer settings → the token → Repository access).
3. Optional: add an `AGENTS.md` to their repository with site-specific rules (see `dhx10000/test-site`).
4. Add them to `CUSTOMERS` (and their key variable, if any), then redeploy this project.

Vercel only deploys commits whose author is a member of the Vercel team. Commits made by the editor are authored by the owner of `GITHUB_TOKEN`, so that person must be a member of the team that hosts the customer's site.

## How we release

- `dev` is the workshop: new features are built and tested there, against the test site. Vercel gives the `dev` branch its own preview address.
- `main` is what customers use. When a feature works on `dev`, merge `dev` into `main` and Vercel deploys it.
- Keep real customers out of the Preview environment's `CUSTOMERS` variable, so testing on `dev` can never touch a real site.

## Develop

```bash
cp .env.example .env.local   # fill in the values
npm install
npm run dev
```

`npm run lint`, `npm run type-check`, `npm run build`.

## Known limits of this first version

- Images can be attached in the chat (JPG, PNG, WebP, GIF, SVG; photos are shrunk to 2000 px in the browser). They are saved in `images/uploads/` of the site.
- **History** lists the published versions (the commits of the live branch); Restore puts one on the draft as a new change.
- Wrong passwords are limited to 5 per 15 minutes per email and per IP address, counted in each server instance's memory. For a hard limit, add a rate-limit rule in Vercel → Firewall for `POST /api/login`.
- One person editing a site at a time (a second tab's changes are refused, not lost).
- A chat message can run up to 5 minutes (`maxDuration` in `app/api/chat/route.ts`).

## Adding customers (admin page)

Customers are added at **/admin**, by agency staff. This needs a database:

1. Vercel → this project → **Storage** → **Create Database** → **Upstash for Redis**, free plan, region near the customers (Frankfurt for the EU). Connect it to Production and Preview. Vercel adds `KV_REST_API_URL` and `KV_REST_API_TOKEN` by itself.
2. Settings → Environment Variables: `ADMIN_EMAILS` (the staff emails, comma-separated) and `ADMIN_SETUP_CODE` (a long random code, Secret). Redeploy.
3. Each person in `ADMIN_EMAILS` opens **/admin/setup** once, with the setup code, to choose a password. Later passwords (new colleague, forgotten password) come from the **Password link** button on the admin page.

On the admin page: **Add a customer** checks the repository, branch, GitHub token and Anthropic key, then shows a message with a one-time link (7 days) for staff to send themselves. The customer opens it, chooses a password and is signed in. **Password link** makes a new link (the old one stops working; setting a new password signs out older sessions). **Remove** ends the customer's access; their website is not touched.

Keys typed on the admin page are stored encrypted with a key derived from `SESSION_SECRET` and are only shown as their last 4 characters. If `SESSION_SECRET` changes, enter the keys again.

Data in the database is separated by Vercel environment: Preview deployments never see Production's customers or staff. Customers in the `CUSTOMERS` variable still work and show as read-only.

## When the AI allowance is used up

Give each customer an Anthropic Console workspace with a monthly spend limit. When the limit is reached (or the account has a billing problem), the editor tells the owner that this month's AI allowance is used up, that the published site is not affected, and whom to contact: the `SUPPORT_CONTACT` variable (for example `Anna Nowak, anna@studio.pl, +48 600 000 000`), or "your website developer" if it is not set. The server log line starts with `AI service refused (ai-allowance)`.

## Built sites (React, Vite, Next…)

Choose **Site type → Built by Vercel** on the admin page for a site that Vercel builds (it has a `package.json` with a build script; the admin page refuses such a site as plain HTML).

- The preview pane shows **Vercel's own preview of the draft**: `<project>-git-ai-draft-<team>.vercel.app`, worked out from the "Vercel" mark Vercel puts on each commit on GitHub. If the address is longer than Vercel allows and gets shortened, paste the real one in **Draft preview address**.
- After each change the editor waits for Vercel's build (about a minute). **Publish works only once the build succeeded**, so a broken change never reaches the live site.
- Undo and Discard save a **new version** instead of moving the draft back: Vercel does not always build a version again, so going back would leave the preview showing the undone change.
- The GitHub token also needs **Commit statuses: Read**.
- If the site's previews are protected (Vercel's default) and the owner is not on that Vercel team, add a **Vercel preview pass**: in the site's Vercel project, Settings → Deployment Protection → Protection Bypass for Automation → Add Secret. It reaches the owner's browser and only lets them view that project's previews. Safari blocks the pass inside the frame: **Open in new tab** works everywhere.
- Claude may not change build settings (package.json, lock files, tsconfig, vite and other config files, scripts/). Uploaded images go to `public/uploads/`.
