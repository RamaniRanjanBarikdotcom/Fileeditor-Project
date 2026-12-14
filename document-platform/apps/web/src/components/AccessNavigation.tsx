'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import {
  Activity, Boxes, Brain, Building2, CreditCard, FileText, History, Layers, LayoutDashboard, Library, MessageSquare,
  PenTool, Receipt, Settings, Shield, ShoppingBag, UserRound, Users, Wrench, type LucideIcon,
} from 'lucide-react';
import type { NavItem } from '@docconv/app-registry';
import { useAccess } from '../lib/access';
import { activeNavigationItem, visibleNavigation } from '../lib/access-navigation';
import { useFeatureFlags } from '../lib/use-feature-flags';

const icons: Record<string, LucideIcon> = {
  Activity, Boxes, Brain, Building2, CreditCard, FileText, History, Layers, LayoutDashboard, Library, MessageSquare,
  PenTool, Receipt, Settings, Shield, ShoppingBag, UserRound, Users, Wrench,
};

export function useAccessNavigation() {
  const { access } = useAccess();
  const flags = useFeatureFlags();
  return {
    workspace: visibleNavigation(access, 'app', flags),
    administration: visibleNavigation(access, 'tenant-admin', flags),
    platform: visibleNavigation(access, 'platform', flags),
  };
}

export function AccessNavigation({ items, label }: { items: readonly NavItem[]; label: string }) {
  const pathname = usePathname();
  if (!items.length) return null;
  const active = activeNavigationItem(items, pathname);
  return (
    <nav aria-label={label} className="flex gap-1 overflow-x-auto p-2 lg:flex-col lg:overflow-visible lg:p-3">
      {items.map(({ href, label: text, icon }) => {
        const Icon = (icon && icons[icon]) || LayoutDashboard;
        const selected = href === active;
        return (
          <Link key={href} href={href} aria-current={selected ? 'page' : undefined}
            className={`flex shrink-0 items-center gap-2 rounded-xl px-3 py-2.5 text-xs font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-500 lg:gap-3 ${
              selected ? 'bg-indigo-600 text-white shadow-sm shadow-indigo-500/20' :
                'text-slate-600 hover:bg-slate-200/60 dark:text-slate-300 dark:hover:bg-slate-800'
            }`}>
            <Icon aria-hidden="true" className="h-4 w-4 shrink-0" />
            <span>{text}</span>
          </Link>
        );
      })}
    </nav>
  );
}
