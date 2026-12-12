import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { getProductManifest, listToolManifests } from '@docconv/tool-registry';
import { getToolPresentation } from '../../../lib/tools-registry';
import ToolDetailClient from './tool-detail-client';

export const revalidate = 3600;

export function generateStaticParams() {
  return listToolManifests().filter((tool) => tool.published).map(({ slug }) => ({ slug }));
}

async function toolPage(params: Promise<{ slug: string }>) {
  const { slug } = await params;
  const manifest = getProductManifest(slug);
  if (manifest?.type !== 'free-tool' || !manifest.published) notFound();
  const origin = process.env.NEXT_PUBLIC_SITE_URL || 'https://apptoolkitlab.com';
  return { manifest, canonical: new URL(manifest.routes.web, origin).href };
}

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const { manifest, canonical } = await toolPage(params);
  return { title: manifest.seo.title, description: manifest.seo.description, alternates: { canonical } };
}

export default async function ToolPage({ params }: { params: Promise<{ slug: string }> }) {
  const { manifest, canonical } = await toolPage(params);
  const presentation = getToolPresentation(manifest.slug);
  const faq = presentation.faq.length ? presentation.faq.map(({ q, a }) => ({ question: q, answer: a })) : manifest.seo.faq;
  const structured = {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'WebApplication', name: manifest.name, description: manifest.description,
        url: canonical, applicationCategory: 'UtilitiesApplication', operatingSystem: 'Any',
      },
      {
        '@type': 'FAQPage',
        mainEntity: faq.map(({ question, answer }) => ({
          '@type': 'Question', name: question, acceptedAnswer: { '@type': 'Answer', text: answer },
        })),
      },
    ],
  };
  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(structured).replace(/</g, '\\u003c') }} />
      <ToolDetailClient slug={manifest.slug} faq={faq} />
    </>
  );
}
