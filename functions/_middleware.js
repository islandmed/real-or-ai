// Personalised link preview for challenge links: /?c=<case>&s=<score>&t=<secs>&w=<won>
// Rewrites og/twitter title and image on the HTML for "/" only; everything else passes through.
const ORIGIN = "https://play-imposter.lol";
const ALT = "Imposter: 3 photos are real. 1 is AI. Can you spot the fake?";

function seasonOg(date) {
  // Mirrors SEASON_TABLE in index.html (UTC here: crawlers have no local date).
  const m = date.getUTCMonth() + 1;
  if (m === 11) return "og-thanksgiving.png?v=3";
  if (m === 12) return "og-christmas.png?v=2";
  if (m <= 3 && !(m === 3 && date.getUTCDate() >= 16)) return "og-winter.png?v=1";
  if (m <= 5) return "og-spring.png?v=1";
  return "og-image.png?v=2";
}

function parseChallenge(sp) {
  const c = sp.get("c"), s = sp.get("s"), t = sp.get("t"), w = sp.get("w");
  if (!c || !s || !t) return null;
  if (!/^\d{1,5}$/.test(c) || !/^\d{1,4}$/.test(s) || !/^\d{1,4}(\.\d)?$/.test(t)) return null;
  const secs = Number(t);
  if (!(secs > 0 && secs < 10000)) return null;
  let won = null;
  if (w !== null) {
    if (!/^[0-6]$/.test(w)) return null;
    won = Number(w);
  }
  return { secs, won };
}

class SetContent {
  constructor(value) { this.value = value; }
  element(el) { el.setAttribute("content", this.value); }
}

// Short challenge link /v/<base36>: case, score, tenths of a second and rounds won
// packed into one number (see getChallengeLink in index.html). Redirects to the
// query form, which the rewrite below and the page already understand.
function decodeShort(token) {
  if (!/^[0-9a-z]{1,11}$/.test(token)) return null;
  let n = parseInt(token, 36);
  if (!Number.isSafeInteger(n)) return null;
  const won = n % 8; n = Math.floor(n / 8);
  const tenths = n % 16384; n = Math.floor(n / 16384);
  const score = n % 4096; n = Math.floor(n / 4096);
  const c = n;
  if (c < 1 || c > 16383 || won > 6 || tenths < 1) return null;
  return `/?c=${c}&s=${score}&t=${(tenths / 10).toFixed(1)}&w=${won}`;
}

// Scanners probing for leaked secrets (.env, .git, WordPress, PHP) and a design
// scraper. Nothing like this exists on the site; answer 403 instead of the SPA shell.
const PROBE = /(^|\/)\.(env|git|aws|ssh)|\/wp-|\.php$|\/xmlrpc|\/phpmyadmin/i;
const BAD_UA = /CoinCreator/i;

// Group invite preview: "Join Family on Imposter" in the chat that got the link
async function groupPreview(context, g) {
  const res = await context.next();
  if (!res.ok || !(res.headers.get("content-type") || "").includes("text/html")) return res;
  let name = "";
  try { name = (await context.env.DB.prepare("SELECT name FROM groups WHERE id = ?").bind(g).first())?.name || ""; } catch (_) {}
  if (!name) return res;
  const title = `🕵️ Join "${name}" on Imposter: one daily case, who spots the AI fakes best?`;
  return new HTMLRewriter()
    .on('meta[property="og:title"]', new SetContent(title))
    .on('meta[name="twitter:title"]', new SetContent(title))
    .transform(res);
}

export async function onRequest(context) {
  const { request } = context;
  const url = new URL(request.url);
  if (PROBE.test(url.pathname) || BAD_UA.test(request.headers.get("user-agent") || "")) {
    return new Response("Forbidden", { status: 403, headers: { "cache-control": "no-store" } });
  }
  // /v/<score>[/<board>]: the optional board puts everyone from one link on one friends board
  const short = url.pathname.match(/^\/v\/([0-9a-z]+)(?:\/([a-z0-9]{6,12}))?\/?$/);
  if (short && (request.method === "GET" || request.method === "HEAD")) {
    const target = decodeShort(short[1]);
    const board = target && short[2] ? `&b=${short[2]}` : "";
    return Response.redirect(url.origin + (target ? target + board : "/"), 302);
  }
  // /g/<group>: a group board invite (functions/api/groups.js)
  const grp = url.pathname.match(/^\/g\/([a-z0-9]{8})\/?$/);
  if (grp && (request.method === "GET" || request.method === "HEAD")) return Response.redirect(`${url.origin}/?g=${grp[1]}`, 302);
  if (request.method !== "GET") return context.next();
  if (url.pathname !== "/" && url.pathname !== "/index.html") return context.next();
  const g = url.searchParams.get("g");
  if (g && /^[a-z0-9]{8}$/.test(g)) return groupPreview(context, g);
  const ch = parseChallenge(url.searchParams);
  if (!ch) return context.next();

  const res = await context.next();
  const type = res.headers.get("content-type") || "";
  if (!res.ok || !type.includes("text/html")) return res;

  const t = ch.secs.toFixed(1);
  const title = ch.won === null
    ? `Your friend took on today's AI fakes in ${t}s. Can you beat them?`
    : `Your friend caught ${ch.won}/6 AI fakes in ${t}s. Can you beat them?`;
  const image = `${ORIGIN}/${seasonOg(new Date())}`;

  const out = new HTMLRewriter()
    .on('meta[property="og:title"]', new SetContent(title))
    .on('meta[name="twitter:title"]', new SetContent(title))
    .on('meta[property="og:image"]', new SetContent(image))
    .on('meta[property="og:image:secure_url"]', new SetContent(image))
    .on('meta[name="twitter:image"]', new SetContent(image))
    .on('meta[property="og:image:alt"]', new SetContent(ALT))
    .on('meta[name="twitter:image:alt"]', new SetContent(ALT))
    .transform(res);
  return out;
}
