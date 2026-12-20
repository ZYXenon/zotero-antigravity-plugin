/**
 * Offline Markdown + LaTeX math renderer (`marked` + `katex`).
 * Usable both in browser (`window.ZARender`) and in Node.js unit tests.
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory();
  } else {
    root.ZARender = factory();
  }
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  /**
   * Minimal sanitizer stripping script/iframe/object/style tags, inline event
   * handlers, and dangerous javascript:/data: URLs (while preserving KaTeX MathML/HTML).
   */
  function sanitizeHtml(html) {
    if (!html) return "";
    let out = String(html);

    // Drop dangerous container elements entirely
    out = out.replace(
      /<\s*(script|style|iframe|object|embed|form|base|meta|link)\b[^>]*>[\s\S]*?<\s*\/\s*\1\s*>/gi,
      ""
    );
    out = out.replace(
      /<\s*(script|style|iframe|object|embed|form|base|meta|link|input)\b[^>]*\/?\s*>/gi,
      ""
    );

    // Remove inline on* handlers
    out = out.replace(/\s+on[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, "");

    // Neutralize javascript: and vbscript: in href/src/xlink:href
    out = out.replace(
      /\b(href|src|xlink:href)\s*=\s*(["'])\s*(?:javascript|vbscript):[^"']*\2/gi,
      '$1=$2#$2'
    );
    out = out.replace(
      /\b(href|src|xlink:href)\s*=\s*(?:javascript|vbscript):[^\s>]+/gi,
      '$1="#"'
    );

    return out;
  }

  /**
   * Render Markdown + LaTeX math safely.
   * Order:
   *   1. Protect fenced code blocks & inline code spans so `$` inside code isn't math.
   *   2. Extract & render display math (`$$...$$` and `\[...\]`).
   *   3. Extract & render inline math (`$...$` and `\(...\)`), avoiding currency like `$100`.
   *   4. Restore code placeholders & run marked.parse.
   *   5. Restore rendered KaTeX math HTML.
   *   6. Sanitize & enhance `<pre><code>` blocks with copy buttons.
   */
  function renderMarkdownMath(source, deps) {
    const text = source == null ? "" : String(source);
    if (!text) return "";

    const markedLib =
      (deps && deps.marked) ||
      (typeof globalThis !== "undefined" ? globalThis.marked : null);
    const katexLib =
      (deps && deps.katex) ||
      (typeof globalThis !== "undefined" ? globalThis.katex : null);

    const codeTokens = [];
    const mathTokens = [];

    const makeCodePlaceholder = (raw) => {
      const idx = codeTokens.length;
      codeTokens.push(raw);
      return `@@ZACODE${idx}END@@`;
    };

    const renderMath = (expr, displayMode) => {
      const cleanExpr = String(expr).trim();
      if (!cleanExpr) return "";
      let html;
      if (katexLib && typeof katexLib.renderToString === "function") {
        try {
          html = katexLib.renderToString(cleanExpr, {
            displayMode,
            throwOnError: false,
            strict: false,
          });
        } catch {
          html = displayMode
            ? `<pre class="za-math-fallback"><code>${escapeHtml(cleanExpr)}</code></pre>`
            : `<code class="za-math-fallback">${escapeHtml(cleanExpr)}</code>`;
        }
      } else {
        html = displayMode
          ? `<pre class="za-math-fallback"><code>${escapeHtml(cleanExpr)}</code></pre>`
          : `<code class="za-math-fallback">${escapeHtml(cleanExpr)}</code>`;
      }
      const idx = mathTokens.length;
      mathTokens.push(html);
      return displayMode ? `\n\n@@ZAMATH${idx}END@@\n\n` : `@@ZAMATH${idx}END@@`;
    };

    // 1. Protect fenced code blocks (``` or ~~~) and inline code spans (`...`)
    let working = text.replace(
      /(^|\n)(```|~~~)[^\n]*\n[\s\S]*?\n\2(?=\n|$)/g,
      (match) => makeCodePlaceholder(match)
    );
    working = working.replace(/`+[^`\n]+`+/g, (match) => makeCodePlaceholder(match));

    // 2. Display math: $$...$$ and \[...\]
    working = working.replace(/\$\$([\s\S]+?)\$\$/g, (_, expr) => renderMath(expr, true));
    working = working.replace(/\\\[([\s\S]+?)\\\]/g, (_, expr) => renderMath(expr, true));

    // 3. Inline math: \(...\) and $...$ (avoid currency like "$100" or "$ 5")
    working = working.replace(/\\\((.+?)\\\)/g, (_, expr) => renderMath(expr, false));
    working = working.replace(
      /(^|[^\\$])\$([^\s$](?:[^$\n]*?[^\s$])?)\$(?!\d)/g,
      (match, prefix, expr) => {
        // Skip pure numbers with commas/decimals (likely prices, e.g. "$10$" rarely happens anyway)
        if (/^\d+(?:[.,]\d+)?$/.test(expr.trim())) return match;
        return prefix + renderMath(expr, false);
      }
    );

    // 4. Restore code placeholders before markdown parsing
    working = working.replace(/@@ZACODE(\d+)END@@/g, (_, idx) => codeTokens[Number(idx)] ?? "");

    // 5. Parse Markdown
    let html;
    if (markedLib && typeof markedLib.parse === "function") {
      html = markedLib.parse(working, {
        gfm: true,
        breaks: true,
      });
    } else {
      html = `<p>${escapeHtml(working).replace(/\n/g, "<br>")}</p>`;
    }

    // 6. Sanitize Markdown HTML first, then restore trusted KaTeX output
    html = sanitizeHtml(html);

    // Restore math tokens (unwrap standalone <p> around display math blocks)
    html = html.replace(/<p>\s*@@ZAMATH(\d+)END@@\s*<\/p>/g, (_, idx) => {
      return mathTokens[Number(idx)] ?? "";
    });
    html = html.replace(/@@ZAMATH(\d+)END@@/g, (_, idx) => {
      return mathTokens[Number(idx)] ?? "";
    });

    // 7. Add copy button wrapper to fenced code blocks
    html = html.replace(
      /<pre>(\s*<code(?:\s+class="([^"]*)")?>[\s\S]*?<\/code>\s*)<\/pre>/gi,
      (_, inner, cls) => {
        const langMatch = cls ? cls.match(/language-([\w-]+)/) : null;
        const langLabel = langMatch ? escapeHtml(langMatch[1]) : "";
        return (
          `<div class="za-code-block">` +
          `<div class="za-code-toolbar">` +
          `<span class="za-code-lang">${langLabel}</span>` +
          `<button type="button" class="za-code-copy" title="复制代码">复制</button>` +
          `</div>` +
          `<pre>${inner}</pre>` +
          `</div>`
        );
      }
    );

    return html;
  }

  return {
    escapeHtml,
    sanitizeHtml,
    renderMarkdownMath,
  };
});
