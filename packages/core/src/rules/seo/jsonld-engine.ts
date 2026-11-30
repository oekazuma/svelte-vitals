// Pure JSON-LD inspection helpers + curated data. No node:, no deps (JSON.parse only).
import type { Fix, Result } from '../../types.js';
import { docsUrlFor, type Rule, type RuleContext } from '../../rule.js';
import type { HeadTag } from '../../head.js';
import { PENALIZED, PASS } from '../detection.js';

export type JsonLdNode = Record<string, unknown>;

/** Parse JSON-LD and flatten to structured-data objects: root, top-level array members, and @graph members. */
export function parseJsonLd(raw: string) {
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return { ok: false, nodes: [] };
  }
  const nodes: JsonLdNode[] = [];
  const visit = (v: unknown): void => {
    if (Array.isArray(v)) {
      v.forEach(visit);
      return;
    }
    if (v && typeof v === 'object') {
      const o = v as JsonLdNode;
      nodes.push(o);
      if (Array.isArray(o['@graph'])) (o['@graph'] as unknown[]).forEach(visit);
    }
  };
  visit(data);
  return { ok: true, nodes };
}

/** `@type` normalized to a string array (it may be a string or an array). */
export function typeOf(node: JsonLdNode): string[] {
  const t = node['@type'];
  if (typeof t === 'string') return [t];
  if (Array.isArray(t)) return t.filter((x): x is string => typeof x === 'string');
  return [];
}

/** Deep-walk each node (nested objects + arrays) collecting string values found under any key in `keys`. */
export function collectValues(nodes: JsonLdNode[], keys: ReadonlySet<string>): string[] {
  const out: string[] = [];
  const walk = (v: unknown): void => {
    if (Array.isArray(v)) {
      v.forEach(walk);
      return;
    }
    if (v && typeof v === 'object') {
      for (const [k, val] of Object.entries(v as JsonLdNode)) {
        if (keys.has(k) && typeof val === 'string') out.push(val);
        else if (keys.has(k) && Array.isArray(val)) for (const e of val) if (typeof e === 'string') out.push(e);
        walk(val);
      }
    }
  };
  nodes.forEach(walk);
  return out;
}

/** Every string value reachable in a node (nested objects + arrays), so placeholder text inside e.g. `publisher.name` is seen. */
export function nodeStringValues(node: JsonLdNode): string[] {
  const out: string[] = [];
  const walk = (v: unknown): void => {
    if (typeof v === 'string') {
      out.push(v);
      return;
    }
    if (Array.isArray(v)) {
      v.forEach(walk);
      return;
    }
    if (v && typeof v === 'object') Object.values(v as JsonLdNode).forEach(walk);
  };
  walk(node);
  return out;
}

/**
 * Absolute = carries a URI scheme (`http:`, `https:`, `data:`, `mailto:`, `urn:`, `tel:`, …) or is
 * protocol-relative (`//host/…`). Only scheme-less path references (`/x`, `x/y`, `./x`, `#frag`) are
 * relative — those are what search engines can't resolve. We deliberately accept non-http schemes and
 * protocol-relative URLs so legitimate values (data-URI logos, `mailto:`/`urn:` identifiers) aren't flagged.
 */
export function isAbsoluteUrl(s: string): boolean {
  const str = s.trim();
  return /^[a-z][a-z0-9+.-]*:/i.test(str) || str.startsWith('//');
}

/**
 * ISO-8601 date or date-time at any allowed precision — year (`2026`), year-month (`2026-06`), full
 * date, or date-time. Schema.org `Date`/`DateTime` permit reduced precision, so we accept it. We also
 * reject impossible calendar values (`2026-13`, `2026-02-31`, `…T25:00`) that the shape regex alone allows.
 */
export function isIso8601(s: string): boolean {
  const str = s.trim();
  if (!/^\d{4}(-\d{2}(-\d{2}(T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})?)?)?)?$/.test(str)) return false;
  const y = Number(str.slice(0, 4));
  const hasMonth = str.length >= 7;
  const hasDay = str.length >= 10;
  const m = hasMonth ? Number(str.slice(5, 7)) : 1;
  if (m < 1 || m > 12) return false;
  if (hasDay) {
    const d = Number(str.slice(8, 10));
    // Not Date.UTC: it reads years 0–99 as 1900–1999.
    const dt = new Date(0);
    dt.setUTCFullYear(y, m - 1, d);
    if (dt.getUTCDate() !== d) return false;
  }
  const tm = /^\d{4}-\d{2}-\d{2}T(\d{2}):(\d{2})(?::(\d{2}))?/.exec(str);
  if (tm) {
    const [hh, mm, ss] = [Number(tm[1]), Number(tm[2]), tm[3] !== undefined ? Number(tm[3]) : 0];
    if (hh > 23 || mm > 59 || ss > 59) return false;
  }
  return true;
}

const PLACEHOLDER_RES = [
  /lorem ipsum/i,
  /your company/i,
  /your-?domain/i,
  /example company/i,
  /yourcompany/i,
  /your name here/i
];
export function hasPlaceholder(s: string): boolean {
  return PLACEHOLDER_RES.some((re) => re.test(s));
}

// `@id` is intentionally excluded: it is a node *identifier* (IRI), commonly a relative fragment
// like "#organization" that cross-references nodes within the same @graph — valid, not a broken URL.
export const URL_KEYS: ReadonlySet<string> = new Set(['url', 'image', 'logo', 'sameAs', 'contentUrl', 'thumbnailUrl']);
export const DATE_KEYS: ReadonlySet<string> = new Set([
  'datePublished',
  'dateModified',
  'dateCreated',
  'startDate',
  'endDate',
  'uploadDate',
  'validFrom',
  'expires'
]);

/**
 * Deep-walk each node (nested objects + arrays) collecting the raw value of every `@context` key,
 * whatever its type. Unlike `collectValues`, this doesn't filter to strings: a caller validating
 * `@context` shape (string vs. array vs. object) needs to see a non-string value to reject it, not
 * have it silently dropped.
 */
export function contextValues(nodes: JsonLdNode[]): unknown[] {
  const out: unknown[] = [];
  const walk = (v: unknown): void => {
    if (Array.isArray(v)) {
      v.forEach(walk);
      return;
    }
    if (v && typeof v === 'object') {
      for (const [k, val] of Object.entries(v as JsonLdNode)) {
        if (k === '@context') out.push(val);
        walk(val);
      }
    }
  };
  nodes.forEach(walk);
  return out;
}

/** Types whose Google rich results were dropped/restricted (verify before relying on them). */
export const DEPRECATED_TYPES: ReadonlySet<string> = new Set(['HowTo', 'FAQPage', 'ClaimReview']);

/**
 * True when `node[key]` is present AND carries a usable value — not `null`/`undefined`, not an empty
 * or whitespace-only string, not an empty array. A bare `"headline": ""` is exactly the placeholder an
 * author leaves behind, and Google treats it as missing, so presence alone (`key in node`) is too weak.
 */
export function hasNonEmpty(node: JsonLdNode, key: string): boolean {
  if (!(key in node)) return false;
  const v = node[key];
  if (v === null || v === undefined) return false;
  if (typeof v === 'string') return v.trim().length > 0;
  if (Array.isArray(v)) return v.length > 0;
  return true;
}

/**
 * A row is either a flat list of properties that must ALL be present, or an object pairing an
 * `all` list (possibly empty) with a `oneOf` group where at least one member must be present.
 * Article, BlogPosting, NewsArticle, and Organization have no row: Google's structured-data docs
 * list no required properties for them, and this rule's message ("missing required X — ineligible
 * for the rich result") only makes sense for a type that has one. Person also has no row: Google
 * has no standalone Person rich result — the `name`/`alternateName` requirement only applies to a
 * Person filling `ProfilePage.mainEntity`, a relationship this per-@type, per-node engine doesn't
 * track, so a global row would overclaim "ineligible" for every generic Person block (e.g. an
 * Article's `author`).
 */
export type RequiredPropsRow = string[] | { all: string[]; oneOf: string[] };

/** Keyed by JSON-LD `@type` — looked up with arbitrary strings from page content, so the contract is open. */
export interface RequiredPropsByType {
  [type: string]: RequiredPropsRow;
}

/** Curated @type -> required properties for the rich result (Google structured-data docs). */
export const REQUIRED_PROPS: RequiredPropsByType = {
  Product: { all: ['name'], oneOf: ['review', 'aggregateRating', 'offers'] },
  BreadcrumbList: ['itemListElement'],
  WebSite: ['name', 'url'],
  Event: ['name', 'startDate', 'location'],
  Recipe: ['name', 'image'],
  VideoObject: ['name', 'thumbnailUrl', 'uploadDate'],
  LocalBusiness: ['name', 'address']
};

/** `["a", "b", "c"]` -> `"one of a, b or c"`; a single-member group is just its own name. */
function oneOfLabel(props: string[]): string {
  const last = props.at(-1) ?? '';
  return props.length <= 1 ? last : `one of ${props.slice(0, -1).join(', ')} or ${last}`;
}

/** Missing-property descriptors for a node against a `REQUIRED_PROPS` row (empty = satisfied). */
export function missingRequiredProps(node: JsonLdNode, row: RequiredPropsRow): string[] {
  const all = Array.isArray(row) ? row : row.all;
  const missing = all.filter((p) => !hasNonEmpty(node, p));
  const oneOf = Array.isArray(row) ? undefined : row.oneOf;
  if (oneOf && !oneOf.some((p) => hasNonEmpty(node, p))) missing.push(oneOfLabel(oneOf));
  return missing;
}

/** Static jsonld tags on a head (those with captured raw content). */
export function jsonldTags(head: { tags: HeadTag[] }): HeadTag[] {
  return head.tags.filter((t) => t.kind === 'jsonld' && typeof t.jsonld === 'string');
}

export interface JsonLdRuleOptions {
  id: string;
  title: string;
  severity: 'warning' | 'info';
  label: string;
  recommendation: string;
  rationale: string;
  fix?: Fix;
  /**
   * Returns a problem message (fail), undefined (pass), or false (no signal — emit nothing).
   * Only called on parseable JSON-LD.
   */
  problem: (nodes: JsonLdNode[]) => string | false | undefined;
}

/** Build a route-scoped JSON-LD rule that runs `problem` over each static, parseable JSON-LD on a route. */
export function jsonldRule(opts: JsonLdRuleOptions): Rule {
  const docsUrl = docsUrlFor(opts.id);
  return {
    id: opts.id,
    title: opts.title,
    category: 'seo',
    severity: opts.severity,
    scope: 'route',
    rationale: opts.rationale,
    ...(opts.fix ? { fix: opts.fix } : {}),
    async check(ctx: RuleContext): Promise<Result[]> {
      const out: Result[] = [];
      for (const head of ctx.heads) {
        for (const tag of jsonldTags(head)) {
          const parsed = parseJsonLd(tag.jsonld as string);
          if (!parsed.ok) continue; // seo/json-ld-validity owns parse failures
          // seo/json-ld-validity owns the @context/@type validity gate; the other JSON-LD
          // rules only inspect JSON-LD it considers valid, so they never emit passes for
          // structurally-invalid data.
          if (!parsed.nodes.some((n) => '@context' in n) || !parsed.nodes.some((n) => typeOf(n).length > 0)) continue;
          const problem = opts.problem(parsed.nodes);
          if (problem === false) continue; // no signal — rule is not applicable to these nodes
          out.push(
            problem
              ? {
                  id: opts.id,
                  category: 'seo',
                  severity: opts.severity,
                  detection: PENALIZED,
                  route: head.route,
                  location: tag.file ?? head.file,
                  message: problem,
                  recommendation: opts.recommendation,
                  docsUrl,
                  ...(opts.fix ? { fix: { ...opts.fix } } : {})
                }
              : {
                  id: opts.id,
                  category: 'seo',
                  severity: opts.severity,
                  detection: PASS,
                  route: head.route,
                  // Same `location` the penalized branch above uses (design
                  // 2026-08-08-pass-result-location-design.md).
                  location: tag.file ?? head.file,
                  message: opts.label,
                  recommendation: opts.recommendation,
                  docsUrl
                }
          );
        }
      }
      return out;
    }
  };
}
