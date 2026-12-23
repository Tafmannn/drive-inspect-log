/**
 * Step 1 of the badge pipeline: rasterise vector sources with Chromium.
 * Usage: node rasterise.cjs <jobs.json>   jobs = [{ in, out, size, recolour? }]
 * recolour = { "#hex": [path indexes] } marks parts of a one-colour source.
 * Sources are treated as untrusted: they load as <img>, so scripts and external
 * references inside an SVG never run.
 */
const { chromium } = require("playwright");
const fs = require("fs");

(async () => {
  const jobs = JSON.parse(fs.readFileSync(process.argv[2], "utf8"));
  const browser = await chromium.launch();
  const page = await browser.newPage();
  for (const { in: file, out, size, recolour } of jobs) {
    let svg = fs.readFileSync(file, "utf8");
    for (const [colour, wanted] of Object.entries(recolour ?? {})) {
      let i = -1;
      svg = svg.replace(/<path\b[^>]*>/g, m =>
        wanted.includes(++i) ? m.replace(/ fill="[^"]*"/, "").replace("<path", `<path fill="${colour}"`) : m);
    }
    const data = await page.evaluate(async ({ svg, size }) => {
      const doc = new DOMParser().parseFromString(svg, "image/svg+xml").documentElement;
      const box = (doc.getAttribute("viewBox") ?? `0 0 ${parseFloat(doc.getAttribute("width"))} ${parseFloat(doc.getAttribute("height"))}`)
        .trim().split(/[\s,]+/).map(Number);
      // preserveAspectRatio="none" means width and height carry the true proportions.
      const stretched = doc.getAttribute("preserveAspectRatio") === "none";
      const bw = stretched ? parseFloat(doc.getAttribute("width")) : box[2];
      const bh = stretched ? parseFloat(doc.getAttribute("height")) : box[3];
      const k = size / Math.max(bw, bh);
      const w = Math.round(bw * k), h = Math.round(bh * k);
      doc.setAttribute("viewBox", box.join(" "));
      doc.setAttribute("width", w); doc.setAttribute("height", h);
      const img = new Image();
      img.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(new XMLSerializer().serializeToString(doc));
      await img.decode();
      const canvas = Object.assign(document.createElement("canvas"), { width: w, height: h });
      canvas.getContext("2d").drawImage(img, 0, 0, w, h);
      return canvas.toDataURL("image/png").split(",")[1];
    }, { svg, size });
    fs.writeFileSync(out, Buffer.from(data, "base64"));
  }
  await browser.close();
})().catch(e => { console.error(e); process.exit(1); });
