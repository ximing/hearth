import { Resvg } from "@resvg/resvg-js";
import { writeFileSync } from "node:fs";

// 拾页. The full dark silhouette under both leaves avoids a hairline at the fold.
const silhouette =
  "M54 93C85 103 105 116 127 131C145 101 180 81 185 46C214 106 221 176 146 201C137 204 127 205 115 202C78 195 62 177 58 147Z";
const mark = `<path fill="#176C58" d="${silhouette}"/>
<path fill="#2BA585" d="M54 93C85 103 105 116 127 131C116 154 111 178 115 202C78 195 62 177 58 147Z"/>
<path fill="#FFAD59" d="M127 131C145 101 180 81 185 46C214 106 221 176 146 201C141 203 136 204 132 204L151 156C144 147 136 138 127 131Z"/>`;
const mono = `<path fill="white" d="${silhouette}"/>`;

for (const [name, size, scale] of [
  ["icon", 1024, 1],
  ["adaptive", 1024, 0.74],
  ["monochrome", 1024, 0.74],
  ["splash", 1024, 1],
  ["mark", 256, 1.48],
]) {
  const image =
    new Resvg(`<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 256 256">
    ${name === "icon" ? '<rect width="256" height="256" fill="#FFF2D6"/>' : ""}
    <g transform="translate(128 128) scale(${scale}) translate(-128 -128)">${name === "monochrome" ? mono : mark}</g>
  </svg>`).render();
  if (name === "adaptive" || name === "monochrome") {
    // Keep every visible pixel inside Android's guaranteed 66 dp circle.
    const pixels = image.pixels;
    const radius = (size * 33) / 108;
    for (let i = 0; i < size * size; i++) {
      if (!pixels[i * 4 + 3]) continue;
      const x = (i % size) + 0.5 - size / 2;
      const y = Math.floor(i / size) + 0.5 - size / 2;
      if (x * x + y * y > radius * radius) {
        throw Error(`${name} crosses the Android icon safe zone`);
      }
    }
  }
  writeFileSync(
    new URL(`../apps/mobile/assets/${name}.png`, import.meta.url),
    image.asPng(),
  );
}
