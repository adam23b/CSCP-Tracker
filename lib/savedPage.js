// Reads the "Webpage, Single File" (.mhtml) that Chrome and Edge save: an
// email-style file holding the page and every picture it had loaded.

function latin1(bytes) {
  let s = "";
  for (let i = 0; i < bytes.length; i += 32768) s += String.fromCharCode(...bytes.subarray(i, i + 32768));
  return s;
}

const toBytes = (binary) => Uint8Array.from(binary, (c) => c.charCodeAt(0));

function parseHeaders(block) {
  const headers = {};
  for (const line of block.replace(/\r?\n[ \t]+/g, " ").split(/\r?\n/)) {
    const i = line.indexOf(":");
    if (i > 0) headers[line.slice(0, i).trim().toLowerCase()] = line.slice(i + 1).trim();
  }
  return headers;
}

function splitHeaders(s) {
  const gap = /\r?\n\r?\n/.exec(s);
  return gap ? [parseHeaders(s.slice(0, gap.index)), s.slice(gap.index + gap[0].length)] : [parseHeaders(s), ""];
}

function decode(body, encoding) {
  if (encoding === "base64") return toBytes(atob(body.replace(/\s/g, "")));
  if (encoding === "quoted-printable") {
    return toBytes(
      body.replace(/=[ \t]*\r?\n/g, "").replace(/=([0-9A-Fa-f]{2})/g, (_, hex) => String.fromCharCode(parseInt(hex, 16))),
    );
  }
  return toBytes(body);
}

// Returns [{ type, location, id, bytes }], the page itself first, or null when
// the file is not a saved page.
export function parseSavedPage(fileBytes) {
  const [headers, body] = splitHeaders(latin1(fileBytes));
  const boundary = /boundary="?([^";]+)"?/i.exec(headers["content-type"] || "")?.[1];
  if (!/^multipart\/related/i.test(headers["content-type"] || "") || !boundary) return null;

  const parts = body
    .split(`--${boundary}`)
    .slice(1)
    .filter((s) => !s.startsWith("--"))
    .map((s) => {
      const [h, content] = splitHeaders(s.replace(/^[ \t]*\r?\n/, ""));
      return {
        type: (h["content-type"] || "").split(";")[0].trim().toLowerCase(),
        location: h["content-location"] || "",
        id: (h["content-id"] || "").replace(/^<|>$/g, ""),
        bytes: decode(content.replace(/\r?\n$/, ""), (h["content-transfer-encoding"] || "").toLowerCase()),
      };
    });
  const page = parts.findIndex((p) => p.type === "text/html");
  if (page < 0) return null;
  return [parts[page], ...parts.filter((_, i) => i !== page)];
}

// The browser saves a page in its own character set, and names it in the page.
export function decodeHtml(bytes) {
  const charset = /<meta[^>]+charset=["']?([\w-]+)/i.exec(latin1(bytes.subarray(0, 4096)))?.[1];
  try {
    return new TextDecoder(charset || "utf-8").decode(bytes);
  } catch {
    return new TextDecoder().decode(bytes);
  }
}
