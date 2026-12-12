import Link from 'next/link';
import { notFound } from 'next/navigation';
import { getProductManifest, isProductManifestEnabled } from '@docconv/tool-registry';

export default async function ProductLanding({ params }: { params: Promise<{ product: string }> }) {
  const { product } = await params;
  const manifest = getProductManifest(product);
  if (!manifest || manifest.type !== 'paid-product' || manifest.routes.web !== `/saas/${product}` ||
    !isProductManifestEnabled(manifest, process.env)) notFound();

  return (
    <main className="mx-auto max-w-4xl px-6 py-24">
      <h1 className="text-4xl font-black">{manifest.name}</h1>
      <p className="my-5 text-lg text-[var(--text-secondary)]">{manifest.description}</p>
      <Link href={manifest.routes.workspace ?? '/app'} className="btn btn-primary">Open workspace</Link>
    </main>
  );
}
