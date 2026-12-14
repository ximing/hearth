import { Resvg } from "@resvg/resvg-js";
import { writeFileSync } from "node:fs";

// One continuous flame above two curved forms, like hands around a hearth.
const mark = `<g transform="translate(0 4)">
<path fill="#FFF5DC" d="M480 158C546 288 365 336 357 466C352 537 394 590 465 606C409 513 513 475 523 401C587 468 617 514 556 606C710 568 737 405 616 308C625 367 598 380 598 380C591 299 559 209 480 158Z"/>
<path fill="#FFC370" d="M516 477C512 506 471 530 471 567C471 626 553 629 553 568C553 532 528 516 516 477Z"/>
<path d="M248 621Q334 715 435 724M776 621Q690 715 589 724" fill="none" stroke="#FFF5DC" stroke-width="68" stroke-linecap="round"/>
<circle cx="512" cy="808" r="35" fill="#FFC370"/></g>`;
for (const [name, scale] of [
  ["icon", 0.91],
  ["splash", 0.77],
  ["adaptive", 0.74],
]) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="0 0 1024 1024">
 <defs><linearGradient id="rust" x1="0" y1="0" x2="0.2" y2="1"><stop stop-color="#D65A2F"/><stop offset="1" stop-color="#96331E"/></linearGradient></defs>
 ${name === "icon" ? '<rect width="1024" height="1024" fill="url(#rust)"/>' : name === "splash" ? '<circle cx="512" cy="512" r="486" fill="url(#rust)"/>' : ""}
 <g transform="translate(512 512) scale(${scale}) translate(-512 -512)">${mark}</g></svg>`;
  writeFileSync(
    "apps/mobile/assets/" + name + ".png",
    new Resvg(svg).render().asPng(),
  );
}
