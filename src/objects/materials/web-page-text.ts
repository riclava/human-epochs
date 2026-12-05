import { Readability } from "@mozilla/readability";
import { parseHTML } from "linkedom";
import { materialLabelLimit } from "../../contracts/conversation.js";
import type { FetchedPage } from "./web-page-fetch.js";

// Turns a fetched page into the material's name and plain text. Only the HTML is parsed; no script on the page runs.

const blocks = new Set([
  "ADDRESS", "ARTICLE", "ASIDE", "BLOCKQUOTE", "DD", "DIV", "DL", "DT", "FIGCAPTION", "FIGURE", "FOOTER", "H1", "H2", "H3",
  "H4", "H5", "H6", "HEADER", "HR", "LI", "MAIN", "OL", "P", "PRE", "SECTION", "TABLE", "TR", "UL",
]);
const skipped = new Set(["TITLE", "SCRIPT", "STYLE", "NOSCRIPT", "TEMPLATE", "SVG", "IFRAME", "OBJECT", "CANVAS", "BUTTON", "FORM", "NAV"]);
// Fewer characters than this means the page had no article to read, such as a sign-in page or one built by scripts.
const minimumText = 80;
// The server has no DOM types; linkedom's document stands in for the one Readability expects.
type ReadableDocument = ConstructorParameters<typeof Readability>[0];

interface TextNode { nodeType: number; textContent: string | null; tagName?: string; childNodes: ArrayLike<TextNode> }

function collect(node: TextNode, out: string[], inPre: boolean) {
  for (const child of Array.from(node.childNodes)) {
    if (child.nodeType === 3) { out.push(inPre ? child.textContent ?? "" : (child.textContent ?? "").replace(/\s+/gu, " ")); continue; }
    if (child.nodeType !== 1) continue;
    const tag = child.tagName!.toUpperCase();
    if (skipped.has(tag)) continue;
    if (tag === "BR") { out.push("\n"); continue; }
    if (tag === "TD" || tag === "TH") out.push(" ");
    const block = blocks.has(tag);
    if (block) out.push(tag === "LI" ? "\n- " : "\n\n");
    collect(child, out, inPre || tag === "PRE");
    if (block) out.push("\n\n");
  }
}

// Keeps paragraphs and list items apart, collapses the spaces HTML ignores (indentation inside <pre> stays), and drops
// characters a material cannot hold.
export function htmlText(root: TextNode) {
  const out: string[] = [];
  collect(root, out, false);
  return out.join("")
    .replace(/[\u0000\uD800-\uDFFF\u00A0]/gu, character => character === "\u00A0" ? " " : "")
    .split("\n").map(line => line.replace(/[ \t]+$/u, "").replace(/^ (?=\S)/u, "")).join("\n")
    .replace(/\n{3,}/gu, "\n\n").trim();
}

const cleanTitle = (title: string) => {
  const characters = Array.from(title.replace(/[\u0000\uD800-\uDFFF]/gu, "").replace(/\s+/gu, " ").trim());
  return characters.length > materialLabelLimit ? characters.slice(0, materialLabelLimit - 1).join("") + "…" : characters.join("");
};

function fallbackTitle(url: string) {
  const { hostname, pathname } = new URL(url);
  const last = decodeURIComponent(pathname.split("/").filter(Boolean).at(-1) ?? "").replace(/\.\w+$/u, "");
  return last ? `${last}（${hostname}）` : hostname;
}

// HTML may leave out <html> and <body>, but linkedom only builds a body when the tag is there.
function parsePage(html: string) {
  return parseHTML(/<body[\s>]/iu.test(html) ? html : `<!doctype html><html><body>${html}</body></html>`).document;
}

export function pageText(page: FetchedPage): { title: string; text: string } | null {
  if (page.kind === "text") {
    const text = page.body.replace(/[\u0000\uD800-\uDFFF]/gu, "").replace(/\r\n?/gu, "\n").trim();
    return text.length >= minimumText ? { title: cleanTitle(fallbackTitle(page.url)), text } : null;
  }
  const document = parsePage(page.body);
  // Without a <head>, the <title> lands in the body, where document.title does not look.
  const pageTitle = document.title || document.querySelector("title")?.textContent || "";
  // Readability changes the document it reads, so the plain-body fallback parses the page again.
  const article = new Readability(document as unknown as ReadableDocument, { charThreshold: 200 }).parse();
  let text = article?.content ? htmlText(parseHTML(`<!doctype html><html><body>${article.content}</body></html>`).document.body as unknown as TextNode) : "";
  if (text.length < minimumText) {
    const body = parsePage(page.body).body as unknown as (TextNode & { querySelectorAll(selector: string): { remove(): void }[] }) | null;
    body?.querySelectorAll("header, footer, aside").forEach(element => element.remove());
    text = body ? htmlText(body) : "";
  }
  if (text.length < minimumText) return null;
  return { title: cleanTitle(article?.title || pageTitle || "") || cleanTitle(fallbackTitle(page.url)), text };
}
