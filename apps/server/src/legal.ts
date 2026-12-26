import type { FastifyInstance } from "fastify";
import { contact, privacy, revision, support, terms } from "./notices.js";

function escape(value: string) {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}

function document(title: string, sections: string[][]) {
  const body = sections
    .map(
      ([heading, content]) =>
        `<section><h2>${escape(heading)}</h2><p>${escape(content).replace(contact, `<a href="mailto:${contact}">${contact}</a>`)}</p></section>`,
    )
    .join("\n");
  return `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>围炉 · ${title}</title>
<style>
*{box-sizing:border-box}body{margin:0;color:#203c34;background:#fcfaf4;font:17px/1.85 system-ui,sans-serif;overflow-wrap:anywhere}
main{max-width:44rem;margin:auto;padding:2rem clamp(1.2rem,5vw,3rem) 4rem}
nav,footer{display:flex;gap:.5em 1.4em;align-items:center;flex-wrap:wrap;border-bottom:1px solid #dadfd4;padding-bottom:1rem}
strong{font:700 1.6rem serif;letter-spacing:.13em;color:#a2472b;margin-right:auto}
a{color:#24634f;text-underline-offset:.26em}nav a{font-size:.96rem}h1,h2{font-family:serif;line-height:1.4}
h1{margin:2.4rem 0 .25em;font-size:2rem}h2{margin:1.8em 0 .45em;font-size:1.24rem}p{margin:0}
small{color:#556960}footer{border:0;border-top:1px solid #dadfd4;padding-top:1em;margin-top:2em;font-size:.94rem}
</style></head><body><main>
<nav><strong>围炉</strong><a href="/privacy">隐私政策</a><a href="/terms">用户协议</a><a href="/support">帮助与反馈</a></nav>
<h1>${title}</h1><small>更新与生效日期　${revision}</small>
${body}
<footer><span>围炉 · 家庭对话记录与回顾</span><a href="mailto:${contact}">联系开发者</a></footer>
</main></body></html>`;
}

export function registerNotices(app: FastifyInstance) {
  for (const [path, page] of [
    ["/privacy", document("隐私政策", privacy)],
    ["/terms", document("用户协议", terms)],
    ["/support", document("帮助与反馈", support)],
  ] as const) {
    app.get(path, (_req, res) =>
      res
        .header(
          "Content-Security-Policy",
          "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'",
        )
        .header("X-Content-Type-Options", "nosniff")
        .type("text/html; charset=utf-8")
        .send(page),
    );
  }
}
