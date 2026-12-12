'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import type { CommercialProductManifest } from '@docconv/tool-registry';
import { fetchApi } from '../../../../lib/api';

type ProductAccess = CommercialProductManifest & { access: boolean | null };

export default function WorkspaceProduct() {
  const { product } = useParams<{ product: string }>();
  const [items, setItems] = useState<ProductAccess[]>();
  useEffect(() => {
    let active = true;
    void fetchApi<ProductAccess[]>('/platform/products').then((response) => {
      if (active) setItems(response.data ?? []);
    });
    return () => { active = false; };
  }, []);

  const manifest = items?.find((item) => item.key === product);
  return (
    <main className="max-w-4xl p-8">
      {items === undefined ? <p role="status">Loading workspace product…</p> : manifest ? (
        <>
          <h1 className="text-3xl font-bold">{manifest.name}</h1>
          <p className="mt-3 text-sm text-[var(--text-secondary)]">{manifest.description}</p>
          {manifest.access === false && <Link href="/pricing" className="btn btn-primary mt-5">View plans</Link>}
        </>
      ) : <p>This product is unavailable.</p>}
    </main>
  );
}
