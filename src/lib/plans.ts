export type PlanTier = 'STARTER' | 'PRO' | 'ENTERPRISE';
export type BillingCycle = 'MONTHLY' | 'ANNUAL';
export type VerticalType = 'PHARMACY' | 'SCHOOL' | 'CLINIC' | 'RETAIL' | 'ENTERPRISE';
export type RoleType = 'USER' | 'ADMIN' | 'SUPER_ADMIN';

export interface PlanDefinition {
  tier: PlanTier;
  name: string;
  tagline: string;
  monthlyPriceUsd: number;
  annualMonthlyPriceUsd: number;
  seatsLimit: number;
  storageLimitMb: number;
  apiCallsLimit: number;
  popular?: boolean;
  features: string[];
}

export const PLANS: Record<PlanTier, PlanDefinition> = {
  STARTER: {
    tier: 'STARTER',
    name: 'Starter',
    tagline: 'Essential automation for emerging teams & single branches',
    monthlyPriceUsd: 0,
    annualMonthlyPriceUsd: 0,
    seatsLimit: 3,
    storageLimitMb: 500,
    apiCallsLimit: 10000,
    features: [
      'Up to 3 team seats',
      '1 industry vertical module',
      '10,000 API calls / month',
      '500 MB encrypted cloud storage',
      'Email & ticket support',
    ],
  },
  PRO: {
    tier: 'PRO',
    name: 'Growth Pro',
    tagline: 'Full multi-branch operations, analytics & API integrations',
    monthlyPriceUsd: 49,
    annualMonthlyPriceUsd: 39,
    seatsLimit: 25,
    storageLimitMb: 10240,
    apiCallsLimit: 250000,
    popular: true,
    features: [
      'Up to 25 team seats & RBAC',
      'All 5 industry vertical modules',
      '250,000 API calls / month + scoped keys',
      '10 GB encrypted cloud storage',
      'Automated billing, expiry & attendance alerts',
      'Priority 24/7 support SLA',
    ],
  },
  ENTERPRISE: {
    tier: 'ENTERPRISE',
    name: 'Enterprise Cloud',
    tagline: 'Dedicated isolation, custom compliance & unlimited scale',
    monthlyPriceUsd: 199,
    annualMonthlyPriceUsd: 159,
    seatsLimit: 250,
    storageLimitMb: 102400,
    apiCallsLimit: 2500000,
    features: [
      'Up to 250 seats & custom RBAC policies',
      'Unlimited records across all verticals',
      '2.5M API calls / month & webhooks',
      '100 GB encrypted cloud storage',
      'Audit trail export & SSO readiness',
      'Dedicated Solutions Architect',
    ],
  },
};

export function getPlanPriceCents(tier: PlanTier, cycle: BillingCycle): number {
  const plan = PLANS[tier];
  const monthlyUsd = cycle === 'ANNUAL' ? plan.annualMonthlyPriceUsd : plan.monthlyPriceUsd;
  return cycle === 'ANNUAL' ? monthlyUsd * 12 * 100 : monthlyUsd * 100;
}
