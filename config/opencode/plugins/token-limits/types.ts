export type ProviderId = "claude" | "antigravity" | "openai"

export const PROVIDER_ORDER: readonly ProviderId[] = ["claude", "openai", "antigravity"]

export const PROVIDER_LABELS: Readonly<Record<ProviderId, string>> = {
  claude: "Claude",
  antigravity: "Google",
  openai: "OpenAI",
}

export const PROVIDER_INITIALS: Readonly<Record<ProviderId, string>> = {
  claude: "C",
  antigravity: "G",
  openai: "O",
}

export type LimitBucket = {
  readonly id: string
  readonly label: string
  readonly remainingPercent: number
  readonly resetAt?: string
}

export type ProviderSnapshot = {
  readonly provider: ProviderId
  readonly label: string
  readonly buckets: readonly LimitBucket[]
  readonly fetchedAt: number
  readonly error?: string
  readonly unavailable?: boolean
}

export type LimitsStoreState = {
  collapsed: boolean
  providers: Partial<Record<ProviderId, ProviderSnapshot>>
}

export type ProviderFetchResult = {
  readonly buckets: readonly LimitBucket[]
  readonly unavailable?: boolean
}

export type ProviderFetcher = (signal?: AbortSignal) => Promise<ProviderFetchResult>

export type ProviderFetchers = Readonly<Record<ProviderId, ProviderFetcher>>
