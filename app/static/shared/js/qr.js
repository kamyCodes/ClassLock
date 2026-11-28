import qrcode from "./vendor/qrcode.mjs";

/**
 * Render a QR code as an inline SVG (no canvas, no network).
 * The white quiet zone is part of the SVG so contrast survives dark projectors.
 */
export function renderQr(target, text, { label = "QR code" } = {}) {
  if (!target) return;
  const qr = qrcode(0, "M");
  qr.addData(text);
  qr.make();

  const count = qr.getModuleCount();
  const quiet = 2;
  let path = "";
  for (let row = 0; row < count; row += 1) {
    for (let col = 0; col < count; col += 1) {
      if (qr.isDark(row, col)) {
        path += `M${col} ${row}h1v1h-1z`;
      }
    }
  }

  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", `${-quiet} ${-quiet} ${count + quiet * 2} ${count + quiet * 2}`);
  svg.setAttribute("role", "img");
  svg.setAttribute("aria-label", label);
  svg.setAttribute("shape-rendering", "crispEdges");

  const background = document.createElementNS("http://www.w3.org/2000/svg", "rect");
  background.setAttribute("x", String(-quiet));
  background.setAttribute("y", String(-quiet));
  background.setAttribute("width", String(count + quiet * 2));
  background.setAttribute("height", String(count + quiet * 2));
  background.setAttribute("fill", "#ffffff");

  const modules = document.createElementNS("http://www.w3.org/2000/svg", "path");
  modules.setAttribute("d", path);
  modules.setAttribute("fill", "#0B1220");

  svg.append(background, modules);
  target.replaceChildren(svg);
}
