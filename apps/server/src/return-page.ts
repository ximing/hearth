// A user gesture is necessary in browsers which block a 302 to a custom scheme.
// Only a short-lived verifier-bound exchange code may appear here.
export function returnPage(url: string, scriptNonce = "") {
  const href = url
    .replaceAll("&", "&amp;")
    .replaceAll('"', "&quot;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
  const pin = url.match(/[?]code=([0-9]{8})$/)?.[1];
  const failed = url.includes("?error=");
  const auto =
    pin && /^[a-zA-Z0-9_-]{43}$/.test(scriptNonce)
      ? `<script nonce="${scriptNonce}">location.replace(document.querySelector("a").href)</script>`
      : "";
  return `<!doctype html><html lang="zh-CN"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>回到围炉</title><style>
body{margin:0;padding:24px;box-sizing:border-box;background:#faf7f0;color:#30251f;min-height:92vh;display:grid;place-items:center;text-align:center;font:16px/1.65 system-ui,sans-serif}
main{max-width:340px}small{letter-spacing:4px;color:#b94929}h1{font-size:28px;margin:18px 0 4px}p{color:#74645a}a{display:block;margin:32px 0 16px;padding:15px;border-radius:18px;background:#b94929;color:#fff;text-decoration:none;font-weight:650}
</style></head><body><main><small>围炉 · HEARTH</small>
<h1>${failed ? "登录未完成" : "身份已确认"}</h1>
<p>${failed ? "请返回围炉，再次使用统一账号登录。" : "若未自动打开，请点下方按钮回到围炉。"}</p>
<a rel="noreferrer" href="${href}">回到围炉</a>
${pin ? `<p>无法跳转时，手动切回围炉并输入</p><strong style="font-size:28px;letter-spacing:5px">${pin}</strong><p>仅限本次登录，请勿转发。</p>` : ""}</main>${auto}</body></html>`;
}

// Some mobile browsers block redirects to custom schemes. Issue a short,
// verifier-bound PIN and present the explicit return link in those browsers.
export function needsReturnPage(agent: string): boolean {
  return /Android|MiuiBrowser|OpenHarmony|HarmonyOS|ArkWeb/i.test(agent);
}
