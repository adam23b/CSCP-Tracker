// Browser-only: turns any picture into a PNG or JPEG small enough to store and
// to send to Claude. Redrawing also drops hidden details such as a photo's location.
const MAX_EDGE = 1600;
const MAX_BYTES = 800_000;

const toBlob = (canvas, type, quality) => new Promise((resolve) => canvas.toBlob(resolve, type, quality));

async function loadImage(src) {
  const img = new Image();
  img.src = src;
  await img.decode();
  return img;
}

async function redraw(img, width, height) {
  let scale = Math.min(1, MAX_EDGE / Math.max(width, height));
  for (;;) {
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(width * scale));
    canvas.height = Math.max(1, Math.round(height * scale));
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#fff"; // diagrams with no background are drawn for a white page
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    let blob = await toBlob(canvas, "image/png");
    if (blob && blob.size > MAX_BYTES / 2) blob = await toBlob(canvas, "image/jpeg", 0.88);
    if (!blob) throw new Error("The picture could not be converted.");
    if (blob.size <= MAX_BYTES) return { blob, width: canvas.width, height: canvas.height };
    scale *= 0.75;
  }
}

export async function pictureFromBlob(blob) {
  if (blob.type === "image/svg+xml") return pictureFromSvg(await blob.text());
  const url = URL.createObjectURL(blob);
  try {
    const img = await loadImage(url);
    return await redraw(img, img.naturalWidth, img.naturalHeight);
  } finally {
    URL.revokeObjectURL(url);
  }
}

// Line drawings have no fixed size, so draw them at twice theirs to stay sharp.
export async function pictureFromSvg(svg, size) {
  const root = new DOMParser().parseFromString(svg, "image/svg+xml").documentElement;
  const box = (root.getAttribute("viewBox") || "").trim().split(/[\s,]+/).map(Number);
  const px = (name) => (/^[\d.]+(px)?$/.test(root.getAttribute(name) || "") ? parseFloat(root.getAttribute(name)) : 0);
  const width = size?.width || px("width") || box[2] || 600;
  const height = size?.height || px("height") || (box[2] ? (width * box[3]) / box[2] : 400);
  root.setAttribute("width", width * 2);
  root.setAttribute("height", height * 2);
  if (!root.getAttribute("viewBox")) root.setAttribute("viewBox", `0 0 ${width} ${height}`);
  const img = await loadImage(
    "data:image/svg+xml;charset=utf-8," + encodeURIComponent(new XMLSerializer().serializeToString(root)),
  );
  return { ...(await redraw(img, width * 2, height * 2)), shownWidth: width, shownHeight: height };
}

export async function toBase64(blob) {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let s = "";
  for (let i = 0; i < bytes.length; i += 32768) s += String.fromCharCode(...bytes.subarray(i, i + 32768));
  return btoa(s);
}
