// Helpers for the "provider" of a security: where its prices come from.
import type {
  CustomPriceProvider,
  PriceSourceDefinition,
  SecurityPriceProvider,
} from '#types/models';

// Sources the sync server provides itself
export const BUILT_IN_PROVIDERS = ['yahoo', 'nse'] as const;
export type BuiltInProvider = (typeof BUILT_IN_PROVIDERS)[number];

const CUSTOM_PREFIX = 'custom:';

export function isBuiltInProvider(value: unknown): value is BuiltInProvider {
  return BUILT_IN_PROVIDERS.some(provider => provider === value);
}

export function customProvider(sourceId: string): CustomPriceProvider {
  return `${CUSTOM_PREFIX}${sourceId}`;
}

/** The price source id of a custom provider, or null for any other. */
export function customSourceId(
  provider: SecurityPriceProvider | string | null | undefined,
): string | null {
  return provider?.startsWith(CUSTOM_PREFIX)
    ? provider.slice(CUSTOM_PREFIX.length) || null
    : null;
}

/** A stored provider value, treating anything unknown as manual. */
export function normalizeProvider(
  value: string | null | undefined,
): SecurityPriceProvider {
  if (isBuiltInProvider(value)) {
    return value;
  }
  const sourceId = customSourceId(value);
  return sourceId ? customProvider(sourceId) : 'manual';
}

/** Name of the sync-server secret holding a custom source's API key. */
export function priceSourceSecretName(sourceId: string): string {
  return `price_source_${sourceId.toLowerCase()}`;
}

export function definitionUsesSecret(definition: PriceSourceDefinition) {
  return [
    ...definition.layouts.map(layout => layout.url),
    ...Object.values(definition.headers ?? {}),
  ].some(template => template.includes('{secret'));
}
