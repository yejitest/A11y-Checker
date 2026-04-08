// A11y Checker — Figma Plugin Core v2
// WCAG 2.1 + KWCAG (네이버 접근성 가이드) 기반 자동 접근성 검사

figma.showUI(__html__, { width: 420, height: 700, title: "A11y Checker" });

// ─── Color Utilities ──────────────────────────────────────────────

function toLinear(c) {
  const s = c / 255;
  return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
}

function relativeLuminance(r, g, b) {
  return 0.2126 * toLinear(r) + 0.7152 * toLinear(g) + 0.0722 * toLinear(b);
}

function contrastRatio(l1, l2) {
  const lighter = Math.max(l1, l2);
  const darker  = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

function rgbFromFill(fill) {
  if (!fill || fill.type !== "SOLID") return null;
  const { r, g, b } = fill.color;
  const a = fill.opacity !== undefined ? fill.opacity : 1;
  return { r: Math.round(r * 255), g: Math.round(g * 255), b: Math.round(b * 255), a };
}

function hexFromRgb({ r, g, b }) {
  return "#" + [r, g, b].map(v => v.toString(16).padStart(2, "0")).join("").toUpperCase();
}

function rgbToHsl(r, g, b) {
  r /= 255; g /= 255; b /= 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  let h = 0, s = 0;
  const l = (max + min) / 2;
  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    switch (max) {
      case r: h = ((g - b) / d + (g < b ? 6 : 0)) / 6; break;
      case g: h = ((b - r) / d + 2) / 6; break;
      case b: h = ((r - g) / d + 4) / 6; break;
    }
  }
  return { h: h * 360, s: s * 100, l: l * 100 };
}

function hslToRgb(h, s, l) {
  h /= 360; s /= 100; l /= 100;
  if (s === 0) {
    const v = Math.round(l * 255);
    return { r: v, g: v, b: v };
  }
  const hue2rgb = (p, q, t) => {
    if (t < 0) t += 1;
    if (t > 1) t -= 1;
    if (t < 1 / 6) return p + (q - p) * 6 * t;
    if (t < 1 / 2) return q;
    if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
    return p;
  };
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  return {
    r: Math.round(hue2rgb(p, q, h + 1 / 3) * 255),
    g: Math.round(hue2rgb(p, q, h) * 255),
    b: Math.round(hue2rgb(p, q, h - 1 / 3) * 255)
  };
}

// HSL-based color suggestion: preserves hue, adjusts lightness until ratio passes
function suggestColor(fgRgb, bgLum, targetRatio = 4.5) {
  const hsl = rgbToHsl(fgRgb.r, fgRgb.g, fgRgb.b);
  const bgIsDark = bgLum < 0.18;
  for (let step = 1; step <= 60; step++) {
    const newL = bgIsDark
      ? Math.min(97, hsl.l + step * 1.5)
      : Math.max(3, hsl.l - step * 1.5);
    const rgb = hslToRgb(hsl.h, hsl.s, newL);
    const lum = relativeLuminance(rgb.r, rgb.g, rgb.b);
    if (contrastRatio(lum, bgLum) >= targetRatio) return hexFromRgb(rgb);
  }
  return bgIsDark ? "#FFFFFF" : "#000000";
}

// ─── Effective Background Detection ───────────────────────────────
// Traverses up the tree to find the nearest solid-fill ancestor

function getEffectiveBackground(node) {
  let current = node.parent;
  while (current && current.type !== "PAGE" && current.type !== "DOCUMENT") {
    if ("fills" in current && Array.isArray(current.fills)) {
      const solidFill = current.fills.find(
        f => f.type === "SOLID" && f.visible !== false && (f.opacity === undefined || f.opacity > 0.05)
      );
      if (solidFill) return rgbFromFill(solidFill);
    }
    current = current.parent;
  }
  return { r: 255, g: 255, b: 255, a: 1 }; // fallback: white
}

// ─── Node Analysis ─────────────────────────────────────────────────

function analyzeNode(node, issues, depth) {
  if (depth === undefined) depth = 0;
  if (depth > 60) return;

  // ── 1) Color Contrast (TEXT) ─────────────────────────────────
  if (node.type === "TEXT") {
    const fills = Array.isArray(node.fills) ? node.fills : [];
    const fgFill = fills.find(f => f.type === "SOLID" && f.visible !== false);
    if (fgFill) {
      const fg = rgbFromFill(fgFill);
      const bg = getEffectiveBackground(node);
      if (fg && bg) {
        const fgLum = relativeLuminance(fg.r, fg.g, fg.b);
        const bgLum = relativeLuminance(bg.r, bg.g, bg.b);
        const ratio = contrastRatio(fgLum, bgLum);
        const fontSize   = typeof node.fontSize === "number" ? node.fontSize : 16;
        const isBold     = typeof node.fontWeight === "number" && node.fontWeight >= 700;
        const isLargeText = fontSize >= 18 || (isBold && fontSize >= 14);
        const required   = isLargeText ? 3.0 : 4.5;
        const aaaSuffix  = ratio >= (isLargeText ? 4.5 : 7.0) ? " · AAA ✓" : "";

        if (ratio < required) {
          issues.push({
            type: "contrast",
            severity: ratio < 2.5 ? "critical" : "warning",
            nodeId: node.id,
            nodeName: node.name,
            detail: `대비율 ${ratio.toFixed(2)}:1 (AA 기준 ${required}:1 필요)${aaaSuffix}`,
            fg: hexFromRgb(fg),
            bg: hexFromRgb(bg),
            suggestion: suggestColor(fg, bgLum, required),
            fontSize: Math.round(fontSize),
            isLargeText,
            rule: "WCAG 1.4.3",
            naverRule: "KWCAG 1.3.3"
          });
        }
      }
    }

    // ── 2) Empty text layer ─────────────────────────────────────
    if ((node.characters || "").trim() === "") {
      issues.push({
        type: "empty-text",
        severity: "info",
        nodeId: node.id,
        nodeName: node.name,
        detail: "빈 텍스트 레이어 — 스크린리더에 불필요하게 노출될 수 있습니다.",
        suggestion: "사용하지 않는 텍스트 레이어는 삭제하거나 숨김 처리하세요.",
        rule: "WCAG 1.3.1",
        naverRule: "KWCAG 1.1.1"
      });
    }
  }

  // ── 3) Touch Target Size ────────────────────────────────────────
  if (["FRAME", "COMPONENT", "INSTANCE", "RECTANGLE"].includes(node.type)) {
    const name = (node.name || "").toLowerCase();
    const isInteractive = /button|btn|cta|tap|click|link|toggle|checkbox|radio|switch|icon.?btn|fab|chip|\btab\b|menu.item/.test(name);
    if (isInteractive) {
      const w = node.width, h = node.height;
      if (w < 44 || h < 44) {
        issues.push({
          type: "touch-target",
          severity: (w < 24 || h < 24) ? "critical" : "warning",
          nodeId: node.id,
          nodeName: node.name,
          detail: `터치 영역 ${Math.round(w)}×${Math.round(h)}px — WCAG 권장 최소 44×44px`,
          suggestion: "내부에 투명 패딩 레이어를 추가하거나 컴포넌트를 44×44px 이상으로 확장하세요.",
          currentSize: `${Math.round(w)}×${Math.round(h)}`,
          rule: "WCAG 2.5.5",
          naverRule: "KWCAG 2.1.3"
        });
      }
    }
  }

  // ── 4) Missing image alt text ───────────────────────────────────
  if (["RECTANGLE", "ELLIPSE", "FRAME", "VECTOR"].includes(node.type)) {
    const fills = Array.isArray(node.fills) ? node.fills : [];
    if (fills.some(f => f.type === "IMAGE")) {
      const name = (node.name || "").toLowerCase();
      const hasAlt = /alt_|img_|image_|photo|icon_|avatar|profile|thumbnail|banner|hero/.test(name);
      const isDecorative = /^bg|background|deco|decorat|divider|separator|placeholder|mask/.test(name);
      if (!hasAlt && !isDecorative) {
        issues.push({
          type: "alt-text",
          severity: "warning",
          nodeId: node.id,
          nodeName: node.name,
          detail: "이미지에 대체 텍스트 지정이 없습니다.",
          suggestion: "의미 있는 이미지는 레이어명에 'alt_설명'을, 장식용 이미지는 'deco_' 또는 'bg_'를 붙이세요.",
          rule: "WCAG 1.1.1",
          naverRule: "KWCAG 1.1.1"
        });
      }
    }
  }

  // ── 5) Icon-only button (no text label) ─────────────────────────
  if (["FRAME", "COMPONENT", "INSTANCE"].includes(node.type)) {
    const name = (node.name || "").toLowerCase();
    const isButton = /\bbutton\b|\bbtn\b|\bcta\b|\bfab\b/.test(name);
    if (isButton && "children" in node) {
      const textNodes = node.findAll(n => n.type === "TEXT" && (n.characters || "").trim().length > 0);
      if (textNodes.length === 0) {
        const strippedName = name.replace(/button|btn|cta|fab|\//g, "").trim();
        if (strippedName.length < 3) {
          issues.push({
            type: "icon-button",
            severity: "warning",
            nodeId: node.id,
            nodeName: node.name,
            detail: "아이콘만 있는 버튼에 텍스트 레이블이 없습니다. 스크린리더 사용자가 목적을 알 수 없습니다.",
            suggestion: "레이어명을 '검색 버튼', '닫기 버튼'처럼 명확하게 지정하거나, 개발 시 aria-label을 추가하도록 주석을 달아두세요.",
            rule: "WCAG 1.1.1",
            naverRule: "KWCAG 1.1.1"
          });
        }
      }
    }
  }

  // ── 6) Focus order (non-auto-layout with interactive children) ──
  if (node.type === "FRAME" && node.layoutMode === "NONE" && Array.isArray(node.children) && node.children.length > 3) {
    const interactive = node.children.filter(c => {
      const n = (c.name || "").toLowerCase();
      return /button|btn|input|field|link|\btab\b|checkbox|radio|select|toggle/.test(n);
    });
    if (interactive.length >= 2) {
      issues.push({
        type: "focus-order",
        severity: "info",
        nodeId: node.id,
        nodeName: node.name,
        detail: `Auto Layout 없는 프레임에 ${interactive.length}개 인터랙티브 요소 — 포커스 순서 불명확`,
        suggestion: "Auto Layout 활성화 또는 레이어 패널에서 위→아래, 좌→우 논리적 순서로 정렬하세요.",
        rule: "WCAG 2.4.3",
        naverRule: "KWCAG 2.1.1"
      });
    }
  }

  // Recurse
  if ("children" in node) {
    for (const child of node.children) analyzeNode(child, issues, depth + 1);
  }
}

// ─── Message Handler ───────────────────────────────────────────────

figma.ui.onmessage = async (msg) => {

  if (msg.type === "run-check") {
    const mode = msg.mode || "selection";
    const targets = mode === "page"
      ? Array.from(figma.currentPage.children)
      : Array.from(figma.currentPage.selection);

    if (targets.length === 0) {
      figma.ui.postMessage({
        type: "error",
        message: mode === "page"
          ? "현재 페이지에 레이어가 없습니다."
          : "검사할 프레임이나 레이어를 Figma에서 선택해주세요 👆"
      });
      return;
    }

    const raw = [];
    for (const node of targets) analyzeNode(node, raw, 0);

    // Deduplicate by nodeId + type
    const seen = new Set();
    const issues = raw.filter(i => {
      const key = `${i.nodeId}:${i.type}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });

    const stats = {
      total:    issues.length,
      critical: issues.filter(i => i.severity === "critical").length,
      warning:  issues.filter(i => i.severity === "warning").length,
      info:     issues.filter(i => i.severity === "info").length
    };

    figma.ui.postMessage({ type: "results", issues, stats });
  }

  if (msg.type === "jump-to-node") {
    try {
      const node = await figma.getNodeByIdAsync(msg.nodeId);
      if (node && node.type !== "PAGE" && node.type !== "DOCUMENT") {
        figma.currentPage.selection = [node];
        figma.viewport.scrollAndZoomIntoView([node]);
      }
    } catch (e) {}
  }

  if (msg.type === "close") {
    figma.closePlugin();
  }
};
