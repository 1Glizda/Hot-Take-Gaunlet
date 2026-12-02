import { drawStrokesToCanvas, isLightHex } from "./stroke-codec.mjs";

let cachePromise = null;

function isVeryDarkHex(hex) {
  const clean = String(hex || "").replace("#", "");
  if (clean.length !== 6) return false;
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  return 0.299 * r + 0.587 * g + 0.114 * b < 46;
}

export async function loadShirtAssets(assetBase = "../assets") {
  if (cachePromise) return cachePromise;
  cachePromise = (async () => {
    const [fillSvg, outlinesSvg, slicedFillSvg, slicedOutlinesSvg, meta, tplJson, avatarsJson] =
      await Promise.all([
        fetch(`${assetBase}/shirts/shirtCutFill.svg`).then((r) => r.text()),
        fetch(`${assetBase}/shirts/shirtOutlines.svg`).then((r) => r.text()),
        fetch(`${assetBase}/shirts/shirtSlicedFill.svg`).then((r) => (r.ok ? r.text() : "")),
        fetch(`${assetBase}/shirts/shirtSlicedOutlines.svg`).then((r) => (r.ok ? r.text() : "")),
        fetch(`${assetBase}/shirts/shirt-meta.json`).then((r) => r.json()),
        fetch(`${assetBase}/templates/base-templates.json`).then((r) => r.json()),
        fetch(`${assetBase}/avatars/manifest.json`).then((r) => r.json()),
      ]);
    const templatesById = new Map();
    for (const t of tplJson.templates || []) templatesById.set(t.tid, t);
    const avatarsById = new Map();
    for (const a of avatarsJson || []) avatarsById.set(a.id, a);
    return {
      fillSvg,
      outlinesSvg,
      slicedFillSvg: slicedFillSvg || fillSvg,
      slicedOutlinesSvg: slicedOutlinesSvg || outlinesSvg,
      meta,
      templates: tplJson.templates || [],
      templatesById,
      avatars: avatarsJson || [],
      avatarsById,
      assetBase,
    };
  })();
  return cachePromise;
}

export function renderAvatarMedallion(player, { assetBase = "../assets", size = 44, apiBase = ".." } = {}) {
  const wrap = document.createElement("div");
  wrap.className = "dojo-medallion";
  wrap.style.width = `${size}px`;
  wrap.style.height = `${size}px`;
  wrap.style.borderColor = player?.accentColor || "#5E9EF0";

  const img = document.createElement("img");
  img.alt = player?.name || "Player";
  img.decoding = "async";
  if (player?.avatarHash) {
    img.src = `${apiBase}/api/avatar/${player.avatarHash}`;
  } else {
    img.src = `${assetBase}/avatars/${player?.avatarId || "cat"}.svg`;
  }
  wrap.appendChild(img);
  return wrap;
}

/**
 * Deterministic 5-layer Tee K.O. T-Shirt Mockup Renderer.
 * Supports intact whole shirt (default) and authentic 4-piece katana-sliced shirt (`sliced: true`).
 */
export async function renderShirt(
  container,
  shirt,
  {
    assetBase = "../assets",
    progress = 1.0,
    animateMs = 0,
    showSlogan = true,
    showShadow = true,
    sliced = false,
  } = {}
) {
  const assets = await loadShirtAssets(assetBase);
  const bg = shirt?.bg || "#626060";
  const light = isLightHex(bg);
  const veryDark = isVeryDarkHex(bg);

  container.innerHTML = "";
  container.classList.add("teeko-shirt-stage");
  container.classList.toggle("no-shadow", !showShadow);
  container.classList.toggle("is-sliced", Boolean(sliced));
  container.classList.toggle("is-very-dark", veryDark);

  // Layer 2: Tinted SVG silhouette (Intact Frame 0 OR Katana-Sliced Frame 29)
  const fillLayer = document.createElement("div");
  fillLayer.className = "teeko-shirt-layer teeko-shirt-fill";
  fillLayer.style.color = bg;
  fillLayer.innerHTML = sliced ? assets.slicedFillSvg : assets.fillSvg;
  container.appendChild(fillLayer);

  // Layer 3: Chest 320x320 Canvas (Base Template + Player Strokes)
  const chestWrap = document.createElement("div");
  chestWrap.className = "teeko-shirt-chest";
  const canvas = document.createElement("canvas");
  canvas.width = 320;
  canvas.height = 320;
  chestWrap.appendChild(canvas);
  container.appendChild(chestWrap);

  const ctx = canvas.getContext("2d");
  const baseTpl =
    shirt?.baseId !== null && shirt?.baseId !== undefined
      ? assets.templatesById.get(Number(shirt.baseId))
      : null;

  function paintFrame(p) {
    ctx.clearRect(0, 0, 320, 320);
    if (baseTpl?.s) {
      drawStrokesToCanvas(ctx, baseTpl.s, 320, 320, 1.0);
    }
    if (shirt?.s) {
      drawStrokesToCanvas(ctx, shirt.s, 320, 320, p);
    }
  }

  // Layer 4: Container-scaled, contrast-aware Slogan Plate
  if (showSlogan && shirt?.sloganText) {
    const sloganEl = document.createElement("div");
    sloganEl.className = `teeko-shirt-slogan ${light ? "on-light" : "on-dark"}`;
    const txt = String(shirt.sloganText).trim();
    const len = txt.length;
    const cqw = len <= 12 ? 8.8 : len <= 20 ? 7.6 : len <= 32 ? 6.5 : len <= 46 ? 5.6 : 4.9;
    sloganEl.style.setProperty("--slogan-cqw", `${cqw}cqw`);
    sloganEl.textContent = txt;
    container.appendChild(sloganEl);
  }

  // Layer 5: Hand-inked Collar, Sleeves & Fabric Fold Contour Overlay
  const outLayer = document.createElement("div");
  outLayer.className = `teeko-shirt-layer teeko-shirt-outlines ${veryDark ? "on-very-dark" : ""}`;
  outLayer.innerHTML = sliced ? assets.slicedOutlinesSvg : assets.outlinesSvg;
  container.appendChild(outLayer);

  if (animateMs > 0) {
    const start = performance.now();
    paintFrame(0);
    await new Promise((resolve) => {
      function step(now) {
        const t = Math.min(1, (now - start) / animateMs);
        paintFrame(t);
        if (t < 1) requestAnimationFrame(step);
        else resolve();
      }
      requestAnimationFrame(step);
    });
  } else {
    paintFrame(progress);
  }

  return {
    updateProgress(p) {
      paintFrame(p);
    },
  };
}
