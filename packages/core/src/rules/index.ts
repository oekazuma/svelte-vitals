import type { Category, Fix, Severity } from '../types.js';
import { docsUrlFor, type Rule } from '../rule.js';
import type { RuleOptionSpec, RuleOptionsSpec } from '../rule-options.js';
import { seoTitlePresence } from './seo/title-presence.js';
import { seoDescriptionPresence } from './seo/description-presence.js';
import { seoCanonicalUrl } from './seo/canonical-url.js';
import { seoOgImage } from './seo/og-image.js';
import { seoOgTitle } from './seo/og-title.js';
import { seoJsonLd } from './seo/json-ld.js';
import { seoRobotsTxt } from './seo/robots-txt.js';
import { seoSitemapXml } from './seo/sitemap-xml.js';
import { seoHtmlLang } from './seo/html-lang.js';
import { performanceImageDimensions } from './perf/image-dimensions.js';
import { performanceImageLoadingHint } from './perf/image-loading-hint.js';
import { performanceResponsiveImage } from './perf/responsive-image.js';
import { performancePreloadMissingAs } from './perf/preload-missing-as.js';
import { performanceFontPreloadCrossorigin } from './perf/font-preload-crossorigin.js';
import { performanceLcpImage } from './perf/lcp-image.js';
import { performanceRenderBlockingScript } from './perf/render-blocking-script.js';
import { performancePreconnect } from './perf/preconnect.js';
import { seoIndexability } from './seo/indexability.js';
import { seoTwitterCard } from './seo/twitter-card.js';
import { seoOgDescription } from './seo/og-description.js';
import { seoOgUrl } from './seo/og-url.js';
import { seoViewport } from './seo/viewport.js';
import { seoSitemapInRobots } from './seo/sitemap-in-robots.js';
import { seoJsonLdValidity } from './seo/json-ld-validity.js';
import { seoJsonLdDeprecatedType } from './seo/json-ld-deprecated-type.js';
import { seoJsonLdRelativeUrl } from './seo/json-ld-relative-url.js';
import { seoJsonLdDateFormat } from './seo/json-ld-date-format.js';
import { seoJsonLdPlaceholder } from './seo/json-ld-placeholder.js';
import { seoJsonLdRequiredProps } from './seo/json-ld-required-props.js';
import { seoTitleLength } from './seo/title-length.js';
import { seoDescriptionLength } from './seo/description-length.js';
import { seoCharset } from './seo/charset.js';
import { seoImageAlt } from './seo/image-alt.js';
import { seoHreflang } from './seo/hreflang.js';
import { seoSingleH1 } from './seo/single-h1.js';
import { seoDuplicateTitle } from './seo/duplicate-title.js';
import { seoDuplicateDescription } from './seo/duplicate-description.js';
import { seoHeadingLevelSkip } from './seo/heading-level-skip.js';
import { seoSsrDisabled } from './seo/ssr-disabled.js';
import { correctnessEachKey } from './correctness/each-key.js';
import { correctnessEachIndexKey } from './correctness/each-index-key.js';
import { correctnessEffectAsDerived } from './correctness/effect-as-derived.js';
import { correctnessEffectAsOnMount } from './correctness/effect-as-onmount.js';
import { correctnessAsyncOnmountCleanup } from './correctness/async-onmount-cleanup.js';
import { correctnessMissingCleanup } from './correctness/missing-cleanup.js';
import { correctnessSwallowedThrow } from './correctness/swallowed-throw.js';
import { correctnessEffectBrowserGuard } from './correctness/effect-browser-guard.js';
import { correctnessUnmutatedState } from './correctness/unmutated-state.js';
import { correctnessPropMutation } from './correctness/prop-mutation.js';
import { correctnessStalePropDerivation } from './correctness/stale-prop-derivation.js';
import { correctnessNonreactiveBuiltinState } from './correctness/nonreactive-builtin-state.js';
import { correctnessCheckableBindValue } from './correctness/checkable-bind-value.js';
import { correctnessDerivedFunction } from './correctness/derived-function.js';
import { correctnessMissingFormAction } from './correctness/missing-form-action.js';
import { correctnessUnmatchedInvalidate } from './correctness/unmatched-invalidate.js';
import { correctnessMisusedFail } from './correctness/misused-fail.js';
import { correctnessStalePageParams } from './correctness/stale-page-params.js';
import { correctnessPatternQuantifier } from './correctness/pattern-quantifier.js';
import { correctnessAutoplayMuted } from './correctness/autoplay-muted.js';
import { correctnessOrphanEffect } from './correctness/orphan-effect.js';
import { correctnessOrphanLifecycle } from './correctness/orphan-lifecycle.js';
import { correctnessBasePathNavigation } from './correctness/base-path-navigation.js';
import { correctnessServerBrowserGlobal } from './correctness/server-browser-global.js';
import { correctnessInstanceBrowserGlobal } from './correctness/instance-browser-global.js';
import { securityCsrfDisabled } from './security/csrf-disabled.js';
import { securityRawHtml } from './security/raw-html.js';
import { securityJavascriptUrl } from './security/javascript-url.js';
import { securityHandlerStateWrite } from './security/handler-state-write.js';
import { securityServerModuleState } from './security/server-module-state.js';
import { securitySharedStateImport } from './security/shared-state-import.js';
import { architectureComponentSize } from './architecture/component-size.js';
import { architecturePropCount } from './architecture/prop-count.js';
import { architecturePrivateScopeImport } from './architecture/private-scope-import.js';
import { architectureUnitEntryFile } from './architecture/unit-entry-file.js';
import { architectureDirectoryNaming } from './architecture/directory-naming.js';
import { architectureReservedDirectoryNames } from './architecture/reserved-directory-names.js';
import { architectureReservedNamePlacement } from './architecture/reserved-name-placement.js';
import { architectureRouteComponentImport } from './architecture/route-component-import.js';
import { architectureDocLinkTarget } from './architecture/doc-link-target.js';
import { performanceHeavyImport } from './perf/heavy-import.js';
import { performanceNamespaceImport } from './perf/namespace-import.js';
import { performanceMinifyDisabled } from './perf/minify-disabled.js';
import { performanceLoadWaterfall } from './perf/load-waterfall.js';
import { performanceSequentialAwaits } from './perf/sequential-awaits.js';
import { performanceStateRaw } from './perf/state-raw.js';
import { performanceIframeLoading } from './perf/iframe-loading.js';
import { a11yInvalidRole } from './a11y/invalid-role.js';
import { a11yUnknownAriaAttribute } from './a11y/unknown-aria-attribute.js';
import { a11yRequiredAriaProps } from './a11y/required-aria-props.js';
import { a11yInvalidAriaValue } from './a11y/invalid-aria-value.js';
import { a11yInteractiveNesting } from './a11y/interactive-nesting.js';
import { a11yAriaHiddenFocus } from './a11y/aria-hidden-focus.js';
import { a11yAccessibleName } from './a11y/accessible-name.js';
import { a11yLabelHasControl } from './a11y/label-has-control.js';
import { a11yUseList } from './a11y/use-list.js';
import { a11yPlaceholderLabelOption } from './a11y/placeholder-label-option.js';
import { a11yRequireDatetime } from './a11y/require-datetime.js';
import { a11yPositiveTabindex } from './a11y/positive-tabindex.js';
import { a11yNoAccesskey } from './a11y/no-accesskey.js';
import { a11yNoAutofocus } from './a11y/no-autofocus.js';
import { a11yNoDuplicateDt } from './a11y/no-duplicate-dt.js';
import { a11yAbbrTitle } from './a11y/abbr-title.js';
import { a11yPatternTitle } from './a11y/pattern-title.js';
import { a11yDeprecatedElement } from './a11y/deprecated-element.js';
import { a11yDeprecatedAttr } from './a11y/deprecated-attr.js';
import { a11yDisallowedAriaProps } from './a11y/disallowed-aria-props.js';
import { a11yDeprecatedAria } from './a11y/deprecated-aria.js';
import { a11yDisallowedElement } from './a11y/disallowed-element.js';
import { a11yPermittedContents } from './a11y/permitted-contents.js';
import { a11yRequiredElement } from './a11y/required-element.js';
import { a11yDoctype } from './a11y/doctype.js';
import { a11yDuplicateLandmark } from './a11y/duplicate-landmark.js';
import { a11yTopLevelLandmark } from './a11y/top-level-landmark.js';
import { a11yIdDuplication } from './a11y/id-duplication.js';
import { a11yNoMissingIdRef } from './a11y/no-missing-id-ref.js';
import { a11yUnverifiedIdRef } from './a11y/unverified-id-ref.js';

export const allRules: Rule[] = [
  seoTitlePresence,
  seoDescriptionPresence,
  seoCanonicalUrl,
  seoOgImage,
  seoOgTitle,
  seoRobotsTxt,
  seoSitemapXml,
  seoJsonLd,
  seoHtmlLang,
  performanceImageDimensions,
  performanceImageLoadingHint,
  performancePreloadMissingAs,
  performanceFontPreloadCrossorigin,
  seoIndexability,
  seoTwitterCard,
  seoOgDescription,
  seoOgUrl,
  seoViewport,
  seoSitemapInRobots,
  seoJsonLdValidity,
  seoJsonLdDeprecatedType,
  seoJsonLdRelativeUrl,
  seoJsonLdDateFormat,
  seoJsonLdPlaceholder,
  seoJsonLdRequiredProps,
  seoTitleLength,
  seoDescriptionLength,
  seoCharset,
  seoImageAlt,
  seoHreflang,
  seoSingleH1,
  performanceLcpImage,
  performanceResponsiveImage,
  performanceRenderBlockingScript,
  performancePreconnect,
  seoDuplicateTitle,
  seoDuplicateDescription,
  seoHeadingLevelSkip,
  seoSsrDisabled,
  correctnessEachKey,
  correctnessEachIndexKey,
  correctnessEffectAsDerived,
  correctnessEffectAsOnMount,
  correctnessEffectBrowserGuard,
  correctnessSwallowedThrow,
  correctnessAsyncOnmountCleanup,
  correctnessMissingCleanup,
  correctnessUnmutatedState,
  correctnessPropMutation,
  correctnessStalePropDerivation,
  correctnessNonreactiveBuiltinState,
  correctnessCheckableBindValue,
  correctnessPatternQuantifier,
  correctnessDerivedFunction,
  correctnessMissingFormAction,
  correctnessUnmatchedInvalidate,
  correctnessMisusedFail,
  correctnessStalePageParams,
  correctnessAutoplayMuted,
  correctnessOrphanEffect,
  correctnessOrphanLifecycle,
  correctnessBasePathNavigation,
  correctnessServerBrowserGlobal,
  correctnessInstanceBrowserGlobal,
  securityRawHtml,
  securityJavascriptUrl,
  securityHandlerStateWrite,
  securityServerModuleState,
  securitySharedStateImport,
  securityCsrfDisabled,
  architectureComponentSize,
  architecturePropCount,
  architecturePrivateScopeImport,
  architectureUnitEntryFile,
  architectureDirectoryNaming,
  architectureReservedDirectoryNames,
  architectureReservedNamePlacement,
  architectureRouteComponentImport,
  architectureDocLinkTarget,
  performanceHeavyImport,
  performanceNamespaceImport,
  performanceMinifyDisabled,
  performanceLoadWaterfall,
  performanceSequentialAwaits,
  performanceStateRaw,
  performanceIframeLoading,
  a11yInvalidRole,
  a11yUnknownAriaAttribute,
  a11yRequiredAriaProps,
  a11yInvalidAriaValue,
  a11yInteractiveNesting,
  a11yAriaHiddenFocus,
  a11yAccessibleName,
  a11yLabelHasControl,
  a11yUseList,
  a11yPlaceholderLabelOption,
  a11yRequireDatetime,
  a11yPositiveTabindex,
  a11yNoAccesskey,
  a11yNoAutofocus,
  a11yNoDuplicateDt,
  a11yAbbrTitle,
  a11yPatternTitle,
  a11yDeprecatedElement,
  a11yDeprecatedAttr,
  a11yDisallowedAriaProps,
  a11yDeprecatedAria,
  a11yDisallowedElement,
  a11yPermittedContents,
  a11yRequiredElement,
  a11yDoctype,
  a11yDuplicateLandmark,
  a11yTopLevelLandmark,
  a11yIdDuplication,
  a11yNoMissingIdRef,
  a11yUnverifiedIdRef
];

export {
  seoTitlePresence,
  seoDescriptionPresence,
  seoCanonicalUrl,
  seoOgImage,
  seoOgTitle,
  seoRobotsTxt,
  seoSitemapXml,
  seoJsonLd,
  seoHtmlLang,
  performanceImageDimensions,
  performanceImageLoadingHint,
  performancePreloadMissingAs,
  performanceFontPreloadCrossorigin,
  seoIndexability,
  seoTwitterCard,
  seoOgDescription,
  seoOgUrl,
  seoViewport,
  seoSitemapInRobots,
  seoJsonLdValidity,
  seoJsonLdDeprecatedType,
  seoJsonLdRelativeUrl,
  seoJsonLdDateFormat,
  seoJsonLdPlaceholder,
  seoJsonLdRequiredProps,
  seoTitleLength,
  seoDescriptionLength,
  seoCharset,
  seoImageAlt,
  seoHreflang,
  seoSingleH1,
  performanceLcpImage,
  performanceResponsiveImage,
  performanceRenderBlockingScript,
  performancePreconnect,
  seoDuplicateTitle,
  seoDuplicateDescription,
  seoHeadingLevelSkip,
  seoSsrDisabled,
  correctnessEachKey,
  correctnessEachIndexKey,
  correctnessEffectAsDerived,
  correctnessEffectAsOnMount,
  correctnessEffectBrowserGuard,
  correctnessSwallowedThrow,
  correctnessAsyncOnmountCleanup,
  correctnessMissingCleanup,
  correctnessUnmutatedState,
  correctnessPropMutation,
  correctnessStalePropDerivation,
  correctnessNonreactiveBuiltinState,
  correctnessCheckableBindValue,
  correctnessPatternQuantifier,
  correctnessDerivedFunction,
  correctnessMissingFormAction,
  correctnessUnmatchedInvalidate,
  correctnessMisusedFail,
  correctnessStalePageParams,
  correctnessAutoplayMuted,
  correctnessOrphanEffect,
  correctnessOrphanLifecycle,
  correctnessBasePathNavigation,
  correctnessServerBrowserGlobal,
  correctnessInstanceBrowserGlobal,
  securityRawHtml,
  securityJavascriptUrl,
  securityHandlerStateWrite,
  securityServerModuleState,
  securitySharedStateImport,
  securityCsrfDisabled,
  architectureComponentSize,
  architecturePropCount,
  architecturePrivateScopeImport,
  architectureUnitEntryFile,
  architectureDirectoryNaming,
  architectureReservedDirectoryNames,
  architectureReservedNamePlacement,
  architectureRouteComponentImport,
  architectureDocLinkTarget,
  performanceHeavyImport,
  performanceNamespaceImport,
  performanceMinifyDisabled,
  performanceLoadWaterfall,
  performanceSequentialAwaits,
  performanceStateRaw,
  performanceIframeLoading,
  a11yInvalidRole,
  a11yUnknownAriaAttribute,
  a11yRequiredAriaProps,
  a11yInvalidAriaValue,
  a11yInteractiveNesting,
  a11yAriaHiddenFocus,
  a11yAccessibleName,
  a11yLabelHasControl,
  a11yUseList,
  a11yPlaceholderLabelOption,
  a11yRequireDatetime,
  a11yPositiveTabindex,
  a11yNoAccesskey,
  a11yNoAutofocus,
  a11yNoDuplicateDt,
  a11yAbbrTitle,
  a11yPatternTitle,
  a11yDeprecatedElement,
  a11yDeprecatedAttr,
  a11yDisallowedAriaProps,
  a11yDeprecatedAria,
  a11yDisallowedElement,
  a11yPermittedContents,
  a11yRequiredElement,
  a11yDoctype,
  a11yDuplicateLandmark,
  a11yTopLevelLandmark,
  a11yIdDuplication,
  a11yNoMissingIdRef,
  a11yUnverifiedIdRef
};

/** One configurable option of a rule, flattened for `svelte-vitals explain`'s output. */
export interface RuleOptionInfo {
  name: string;
  /** `integer` replaces the default; `string-list`/`string-map` are ADDED to it. */
  kind: RuleOptionSpec['kind'];
  default: number | readonly string[] | Readonly<Record<string, string>>;
  min?: number;
  /** For a `string-list` with a reserved grammar: what each entry must be, in words (the regex stays out of `explain --json`). */
  pattern?: string;
}

export interface RuleInfo {
  id: string;
  title: string;
  category: Category;
  severity: Severity;
  rationale: string;
  docsUrl: string;
  fix?: Fix;
  /**
   * The rule's configurable options, omitted when it takes none. An agent that
   * judges a finding to be a threshold disagreement rather than a defect needs
   * to know the knob exists and what it is called before it can suggest one.
   */
  options?: RuleOptionInfo[];
}

function optionInfos(spec: RuleOptionsSpec): RuleOptionInfo[] {
  return Object.entries(spec).map(([name, s]) => ({
    name,
    kind: s.kind,
    default: s.default,
    ...(s.kind === 'integer' && s.min !== undefined ? { min: s.min } : {}),
    ...(s.kind === 'string-list' && s.pattern ? { pattern: s.pattern.describe } : {})
  }));
}

/** Look up a rule's static metadata, as `svelte-vitals explain` renders it (issue #24). Rule ids are matched exactly (case-sensitive, e.g. "seo/ssr-disabled"). */
export function explainRule(id: string): RuleInfo | undefined {
  const rule = allRules.find((r) => r.id === id);
  if (!rule) return undefined;
  return {
    id: rule.id,
    title: rule.title,
    category: rule.category,
    severity: rule.severity,
    rationale: rule.rationale,
    docsUrl: docsUrlFor(rule.id),
    ...(rule.fix ? { fix: rule.fix } : {}),
    ...(rule.options ? { options: optionInfos(rule.options) } : {})
  };
}
