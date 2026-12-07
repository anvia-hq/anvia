export type ArxivEntry = {
  id: string;
  version: string | null;
  title: string;
  abstract: string;
  authors: string[];
  published: string;
  updated: string;
  categories: string[];
  primaryCategory: string | null;
  absUrl: string;
  pdfUrl: string | null;
  comment: string | null;
  journalRef: string | null;
  doi: string | null;
};

export type ArxivFeed = {
  totalResults: number | null;
  entries: ArxivEntry[];
};

const ENTITIES: Readonly<Record<string, string>> = {
  "&amp;": "&",
  "&lt;": "<",
  "&gt;": ">",
  "&quot;": '"',
  "&apos;": "'",
};

/**
 * Parses the Atom feed the arXiv API returns. The document shape is fixed and documented, so this
 * reads the handful of elements the toolkit exposes instead of shipping a general XML parser; a
 * body without a `<feed>` element is rejected rather than silently producing empty results.
 */
export function parseArxivFeed(xml: string): ArxivFeed {
  if (!/<feed[\s>]/.test(xml)) {
    throw new Error("arXiv returned an unexpected response: no Atom feed.");
  }

  return {
    totalResults: toInteger(elementText(xml, "opensearch:totalResults")),
    entries: [...xml.matchAll(/<entry>([\s\S]*?)<\/entry>/g)].map((match) =>
      parseEntry(match[1] ?? ""),
    ),
  };
}

function parseEntry(block: string): ArxivEntry {
  const id = elementText(block, "id");

  if (/^https?:\/\/arxiv\.org\/api\/errors(?:#|$)/i.test(clean(id))) {
    throw new Error(`arXiv API error: ${clean(elementText(block, "summary")) || "unknown error"}`);
  }

  const links = [...block.matchAll(/<link\b([^>]*)\/?>/g)].map((match) => match[1] ?? "");
  const categories = [...block.matchAll(/<category\b[^>]*\bterm="([^"]*)"/g)].map((match) =>
    decodeEntities(match[1] ?? ""),
  );

  return {
    id: bareId(id),
    version: versionOf(id),
    title: clean(elementText(block, "title")),
    abstract: clean(elementText(block, "summary")),
    authors: [...block.matchAll(/<author>([\s\S]*?)<\/author>/g)].map((match) =>
      clean(elementText(match[1] ?? "", "name")),
    ),
    published: clean(elementText(block, "published")),
    updated: clean(elementText(block, "updated")),
    categories,
    primaryCategory: attributeValue(block, "arxiv:primary_category", "term"),
    absUrl:
      linkHref(links, (attrs) => attrs.rel === "alternate" || attrs.type === "text/html") ??
      `https://arxiv.org/abs/${bareId(id)}`,
    pdfUrl: linkHref(links, (attrs) => attrs.title === "pdf" || attrs.type === "application/pdf"),
    comment: clean(elementText(block, "arxiv:comment")) || null,
    journalRef: clean(elementText(block, "arxiv:journal_ref")) || null,
    doi: clean(elementText(block, "arxiv:doi")) || null,
  };
}

function linkHref(
  links: readonly string[],
  matches: (attributes: Record<string, string>) => boolean,
): string | null {
  for (const link of links) {
    const attributes = attributesOf(link);

    if (attributes.href !== undefined && matches(attributes)) return attributes.href;
  }

  return null;
}

function attributesOf(attributeText: string): Record<string, string> {
  const attributes: Record<string, string> = {};

  for (const match of attributeText.matchAll(/([A-Za-z_:][\w:.-]*)="([^"]*)"/g)) {
    attributes[match[1] ?? ""] = decodeEntities(match[2] ?? "");
  }

  return attributes;
}

function elementText(block: string, tag: string): string {
  const pattern = new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag}>`);
  const match = pattern.exec(block);

  return match?.[1] ?? "";
}

function attributeValue(block: string, tag: string, name: string): string | null {
  const pattern = new RegExp(`<${tag}\\b([^>]*)>`);
  const match = pattern.exec(block);

  if (match === null) return null;

  return attributesOf(match[1] ?? "")[name] ?? null;
}

function bareId(rawId: string): string {
  return clean(rawId)
    .replace(/^https?:\/\/arxiv\.org\/abs\//, "")
    .replace(/v\d+$/, "");
}

function versionOf(rawId: string): string | null {
  return clean(rawId).match(/v(\d+)$/)?.[1] ?? null;
}

function clean(text: string): string {
  return decodeEntities(stripCdata(text)).replace(/\s+/g, " ").trim();
}

function stripCdata(text: string): string {
  return text.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1");
}

function decodeEntities(text: string): string {
  return text.replace(
    /&(?:#(\d+)|#x([0-9a-f]+)|amp|lt|gt|quot|apos);/gi,
    (entity, decimal: string | undefined, hex: string | undefined) => {
      if (decimal !== undefined || hex !== undefined) {
        const codePoint =
          decimal !== undefined ? Number.parseInt(decimal, 10) : Number.parseInt(hex!, 16);

        return codePoint >= 0 && codePoint <= 0x10ffff ? String.fromCodePoint(codePoint) : entity;
      }

      return ENTITIES[entity.toLowerCase()] ?? entity;
    },
  );
}

function toInteger(text: string): number | null {
  const value = Number.parseInt(clean(text), 10);

  return Number.isFinite(value) ? value : null;
}
