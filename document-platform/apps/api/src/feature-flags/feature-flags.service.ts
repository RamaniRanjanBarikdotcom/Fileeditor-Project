import { blogStudioFlags } from './blog-studio-flags';
import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

export interface FeatureFlags {
  publicTools: boolean;
  storeCheckout: boolean;
  stripeEnabled: boolean;
  razorpayEnabled: boolean;
  subscriptionsEnabled: boolean;
  adminPortalEnabled: boolean;
  anonymousUsageEnabled: boolean;
  teamsEnabled: boolean;
  apiKeysEnabled: boolean;
  blogStudio: boolean;
  blogStudioCheckout: boolean;
  blogStudioImages: boolean;
  blogDesktopSales: boolean;
  blogStudioFullSuite: boolean;
  blogStudioPublishing: boolean;
  blogStudioScheduler: boolean;
  blogStudioScraping: boolean;
  blogStudioByok: boolean;
  blogStudioSync: boolean;
  blogStudioAnalytics: boolean;
  invoicing: boolean;
  inventory: boolean;
  invoicingCheckout: boolean;
}

@Injectable()
export class FeatureFlagsService {
  constructor(private readonly config: ConfigService) {}

  getFlags(): FeatureFlags {
    const development = this.config.get<string>('NODE_ENV') !== 'production';
    const invoicing = this.parseFlag('FEATURE_INVOICING', development);
    return {
      publicTools: this.parseFlag('FEATURE_PUBLIC_TOOLS', true),
      storeCheckout: this.parseFlag('FEATURE_STORE_CHECKOUT', false),
      stripeEnabled: this.parseFlag(
        'FEATURE_STRIPE',
        Boolean(this.config.get<string>('STRIPE_SECRET_KEY')),
      ),
      razorpayEnabled: this.parseFlag(
        'FEATURE_RAZORPAY',
        Boolean(this.config.get<string>('RAZORPAY_KEY_ID')) &&
          Boolean(this.config.get<string>('RAZORPAY_KEY_SECRET')),
      ),
      subscriptionsEnabled: this.parseFlag('FEATURE_SUBSCRIPTIONS', false),
      adminPortalEnabled: this.parseFlag('FEATURE_ADMIN_PORTAL', false),
      anonymousUsageEnabled: this.parseFlag('FEATURE_ANONYMOUS_USAGE', true),
      teamsEnabled: this.parseFlag('FEATURE_TEAMS', false),
      apiKeysEnabled: this.parseFlag('FEATURE_API_KEYS', false),
      ...blogStudioFlags((key) => this.config.get<string>(key)),
      blogDesktopSales: this.parseFlag('FEATURE_BLOG_DESKTOP_SALES', false),
      // Invoice Studio + Inventory: on in development, off in production until enabled.
      invoicing,
      inventory: invoicing && this.parseFlag('FEATURE_INVENTORY', development),
      invoicingCheckout: invoicing && this.parseFlag('FEATURE_INVOICING_CHECKOUT', false),
    };
  }

  isEnabled(flagName: keyof FeatureFlags): boolean {
    return this.getFlags()[flagName];
  }

  private parseFlag(envVar: string, defaultValue: boolean): boolean {
    const val = this.config.get<string>(envVar);
    if (val === undefined || val === null || val === '') {
      return defaultValue;
    }
    return val === 'true' || val === '1' || val === 'yes';
  }
}
