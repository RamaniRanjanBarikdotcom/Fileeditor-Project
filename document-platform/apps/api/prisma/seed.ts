import {
  PrismaClient,
  SubscriptionPlanTier,
  ProductType,
  CurrencyCode,
  PaymentProvider,
  UserStatus,
  BillingType,
  BillingInterval,
} from '@prisma/client';
import * as bcrypt from 'bcrypt';
import * as crypto from 'crypto';
import { listToolDefinitions } from '@docconv/tool-registry';

const prisma = new PrismaClient();

async function main() {
  console.log('🌱 Seeding AppToolkitLab database...');

  // ─── 1. Subscription Plans ───────────────────────────────────

  const freePlan = await prisma.subscriptionPlan.upsert({
    where: { tier: SubscriptionPlanTier.FREE },
    update: {},
    create: {
      tier: SubscriptionPlanTier.FREE,
      name: 'Free Starter',
      monthlyOpsLimit: 300, // ~10 ops/day
      maxFileSizeBytes: BigInt(25 * 1024 * 1024), // 25 MB
      retentionDays: 0, // customer file bytes expire within 10 minutes
      hasApiAccess: false,
      maxTeamSeats: 1,
    },
  });

  const proPlan = await prisma.subscriptionPlan.upsert({
    where: { tier: SubscriptionPlanTier.PRO },
    update: {},
    create: {
      tier: SubscriptionPlanTier.PRO,
      name: 'Pro Developer',
      monthlyOpsLimit: 500,
      maxFileSizeBytes: BigInt(100 * 1024 * 1024), // 100 MB
      retentionDays: 0,
      hasApiAccess: false,
      maxTeamSeats: 1,
    },
  });

  const businessPlan = await prisma.subscriptionPlan.upsert({
    where: { tier: SubscriptionPlanTier.BUSINESS },
    update: {},
    create: {
      tier: SubscriptionPlanTier.BUSINESS,
      name: 'Business Enterprise',
      monthlyOpsLimit: 5000,
      maxFileSizeBytes: BigInt(250 * 1024 * 1024), // 250 MB
      retentionDays: 0,
      hasApiAccess: true,
      maxTeamSeats: 10,
    },
  });

  console.log(
    `✅ Subscription plans seeded: ${freePlan.name}, ${proPlan.name}, ${businessPlan.name}`,
  );

  // Internal principal used only by the public anonymous-tool pipeline. It is
  // inactive, has no usable password, and can never authenticate interactively.
  const anonymousUser = await prisma.user.upsert({
    where: { email: 'anonymous@internal.toolsuite.local' },
    update: { status: UserStatus.INACTIVE },
    create: {
      email: 'anonymous@internal.toolsuite.local',
      passwordHash: await bcrypt.hash(crypto.randomUUID(), 12),
      firstName: 'Anonymous',
      lastName: 'Tool User',
      status: UserStatus.INACTIVE,
    },
  });

  const anonymousOrganization = await prisma.organization.upsert({
    where: { slug: 'internal-anonymous-tools' },
    update: { planId: freePlan.id },
    create: {
      name: 'Anonymous Tool Sessions',
      slug: 'internal-anonymous-tools',
      ownerUserId: anonymousUser.id,
      planId: freePlan.id,
    },
  });

  await prisma.organizationMember.upsert({
    where: {
      organizationId_userId: {
        organizationId: anonymousOrganization.id,
        userId: anonymousUser.id,
      },
    },
    update: {},
    create: {
      organizationId: anonymousOrganization.id,
      userId: anonymousUser.id,
    },
  });

  // An administrator is created only when both explicit seed credentials are
  // supplied. No default production credential is embedded in the source.
  const seedAdminEmail = process.env.SEED_ADMIN_EMAIL?.trim().toLowerCase();
  const seedAdminPassword = process.env.SEED_ADMIN_PASSWORD;
  if (Boolean(seedAdminEmail) !== Boolean(seedAdminPassword)) {
    throw new Error('SEED_ADMIN_EMAIL and SEED_ADMIN_PASSWORD must be configured together.');
  }
  if (seedAdminEmail && seedAdminPassword) {
    if (seedAdminPassword.length < 12) {
      throw new Error('SEED_ADMIN_PASSWORD must contain at least 12 characters.');
    }
    if (
      process.env.NODE_ENV === 'production' &&
      process.env.ALLOW_ADMIN_SEED_IN_PRODUCTION !== 'true'
    ) {
      throw new Error(
        'Refusing to seed an administrator in production without ALLOW_ADMIN_SEED_IN_PRODUCTION=true.',
      );
    }
    const adminPasswordHash = await bcrypt.hash(seedAdminPassword, 12);
    const admin = await prisma.$transaction(async (tx) => {
      const seeded = await tx.user.upsert({
        where: { email: seedAdminEmail },
        update: {
          passwordHash: adminPasswordHash,
          status: UserStatus.ACTIVE,
          emailVerifiedAt: new Date(),
        },
        create: {
          email: seedAdminEmail,
          passwordHash: adminPasswordHash,
          firstName: 'Platform',
          lastName: 'Administrator',
          status: UserStatus.ACTIVE,
          emailVerifiedAt: new Date(),
        },
      });
      const elevated = await tx.user.updateMany({
        where: { id: seeded.id, isSuperAdmin: false },
        data: { isSuperAdmin: true, accessVersion: { increment: 1 } },
      });
      if (elevated.count > 0) {
        await tx.auditLog.create({
          data: {
            userId: seeded.id,
            category: 'SECURITY', actorType: 'SYSTEM',
            beforeJson: { isSuperAdmin: false }, afterJson: { isSuperAdmin: true },
            action: 'access.super_admin.granted',
            resourceType: 'User',
            resourceId: seeded.id,
            metadataJson: { category: 'SECURITY', actorType: 'SYSTEM', source: 'seed', before: false, after: true },
          },
        });
      }
      return seeded;
    });
    const adminOrganization = await prisma.organization.upsert({
      where: { slug: 'internal-platform-admin' },
      update: { ownerUserId: admin.id, planId: businessPlan.id },
      create: {
        name: 'AppToolkitLab Administration',
        slug: 'internal-platform-admin',
        ownerUserId: admin.id,
        planId: businessPlan.id,
      },
    });
    const membership = await prisma.organizationMember.upsert({
      where: {
        organizationId_userId: {
          organizationId: adminOrganization.id,
          userId: admin.id,
        },
      },
      update: {},
      create: {
        organizationId: adminOrganization.id,
        userId: admin.id,
      },
    });
    const ownerRole = await prisma.role.findFirstOrThrow({
      where: { organizationId: null, scope: 'TENANT', key: 'owner', isSystem: true, deletedAt: null },
      select: { id: true },
    });
    await prisma.memberRole.upsert({
      where: { membershipId_roleId: { membershipId: membership.id, roleId: ownerRole.id } },
      update: { expiresAt: null },
      create: { membershipId: membership.id, roleId: ownerRole.id },
    });
    console.log(`✅ Development administrator seeded: ${seedAdminEmail}`);
  }

  // ─── 2. Server-Authoritative Tools ───────────────────────────

  const tools = [
    ...(
      [
        [
          'merge-pdf',
          'Merge PDF',
          'pdf.merge',
          'Combine multiple PDF files privately in your browser.',
        ],
        ['split-pdf', 'Split PDF', 'pdf.split', 'Export every PDF page as an individual PDF.'],
        [
          'extract-pdf-pages',
          'Extract PDF Pages',
          'pdf.extractPages',
          'Create a new PDF from selected pages.',
        ],
        [
          'delete-pdf-pages',
          'Delete PDF Pages',
          'pdf.deletePages',
          'Remove selected pages from a PDF.',
        ],
        ['rotate-pdf', 'Rotate PDF', 'pdf.rotate', 'Rotate every page in a PDF.'],
        [
          'watermark-pdf',
          'Watermark PDF',
          'pdf.watermark',
          'Apply a text watermark to every PDF page.',
        ],
        [
          'number-pdf-pages',
          'Add PDF Page Numbers',
          'pdf.addPageNumbers',
          'Add page numbers to a PDF.',
        ],
        [
          'pdf-metadata',
          'Edit PDF Metadata',
          'pdf.editMetadata',
          'Set PDF title, author, subject, and keywords.',
        ],
        ['organize-pdf', 'Organize PDF Pages', 'pdf.organize', 'Reorder or duplicate PDF pages.'],
        [
          'alternate-mix-pdf',
          'Alternate & Mix PDF',
          'pdf.alternateMix',
          'Interleave pages from multiple PDFs.',
        ],
        ['crop-pdf', 'Crop PDF', 'pdf.crop', 'Trim PDF page margins without rasterizing content.'],
        ['resize-pdf', 'Resize PDF', 'pdf.resize', 'Fit PDF pages onto standard paper sizes.'],
        ['n-up-pdf', 'N-up PDF', 'pdf.nUp', 'Arrange two or four pages on each output sheet.'],
        [
          'header-footer-pdf',
          'PDF Header & Footer',
          'pdf.headerFooter',
          'Add custom header and footer labels to PDF pages.',
        ],
        [
          'bates-numbering-pdf',
          'Bates Numbering',
          'pdf.batesNumbering',
          'Apply sequential Bates identifiers to PDF pages.',
        ],
        [
          'flatten-pdf-forms',
          'Flatten PDF Forms',
          'pdf.flattenForms',
          'Make interactive PDF form fields read-only.',
        ],
      ] as const
    ).map(([slug, name, operation, description], index) => ({
      slug,
      name,
      category: 'PDF',
      engine: 'browser-pdf-lib',
      acceptedFormats: ['pdf'],
      outputFormats: ['pdf'],
      minimumPlan: SubscriptionPlanTier.FREE,
      anonymousEnabled: true,
      costUnits: 0,
      maxFileSizeBytes: BigInt(30 * 1024 * 1024),
      isPublished: true,
      isFeatured: index < 4,
      sortOrder: index + 1,
      seoMetadata: {
        title: `${name} Online — Private Browser Tool`,
        description,
        keywords: [name.toLowerCase(), 'browser pdf tool', 'private pdf utility'],
      },
      configJson: { operation, processingLocation: 'BROWSER' },
    })),
    {
      slug: 'word-to-pdf',
      name: 'Word to PDF',
      category: 'Document',
      engine: 'libreoffice',
      acceptedFormats: ['docx'],
      outputFormats: ['pdf'],
      minimumPlan: SubscriptionPlanTier.FREE,
      anonymousEnabled: true,
      costUnits: 1,
      maxFileSizeBytes: BigInt(25 * 1024 * 1024),
      isPublished: true,
      isFeatured: true,
      sortOrder: 19,
      seoMetadata: {
        title: 'Word to PDF Converter — DOCX to PDF Online',
        description: 'Convert Microsoft Word DOCX documents to PDF with the LibreOffice worker.',
        keywords: ['word to pdf', 'docx to pdf', 'convert word document'],
      },
    },
    {
      slug: 'pdf-to-docx',
      name: 'PDF to Word Converter',
      category: 'Document',
      engine: 'pdf-extractor',
      acceptedFormats: ['pdf'],
      outputFormats: ['docx'],
      minimumPlan: SubscriptionPlanTier.FREE,
      anonymousEnabled: true,
      costUnits: 1,
      maxFileSizeBytes: BigInt(10 * 1024 * 1024), // 10MB
      isPublished: true,
      isFeatured: true,
      sortOrder: 20,
      seoMetadata: {
        title: 'Free PDF to Word Converter Online — Editable DOCX Output',
        description:
          'Convert PDFs into editable Microsoft Word files while preserving page layout, text styling, images, and tables. OCR fallback supports scanned documents.',
        keywords: [
          'pdf to word',
          'convert pdf to docx',
          'pdf text extraction',
          'preserve pdf layout',
          'editable word converter',
        ],
      },
    },
    {
      slug: 'pdf-ocr',
      name: 'PDF OCR & Text Extractor',
      category: 'Document',
      engine: 'pdf-extractor',
      acceptedFormats: ['pdf'],
      outputFormats: ['txt'],
      minimumPlan: SubscriptionPlanTier.FREE,
      anonymousEnabled: true,
      costUnits: 1,
      maxFileSizeBytes: BigInt(10 * 1024 * 1024),
      isPublished: true,
      isFeatured: true,
      sortOrder: 21,
      seoMetadata: {
        title: 'Online PDF OCR & Text Extraction Tool',
        description:
          'Extract English text from digital and scanned PDF files into a downloadable text file.',
        keywords: ['pdf ocr', 'extract text from pdf', 'scanned pdf extractor'],
      },
    },
    {
      slug: 'pdf-to-markdown',
      name: 'PDF to Markdown Converter',
      category: 'Document',
      engine: 'pdf-extractor',
      acceptedFormats: ['pdf'],
      outputFormats: ['markdown'],
      minimumPlan: SubscriptionPlanTier.FREE,
      anonymousEnabled: true,
      costUnits: 1,
      maxFileSizeBytes: BigInt(10 * 1024 * 1024),
      isPublished: true,
      isFeatured: true,
      sortOrder: 22,
      seoMetadata: {
        title: 'PDF to Markdown Converter — Structured MD Extraction',
        description:
          'Extract digital or scanned PDF content into readable Markdown with headings, lists, and page structure.',
        keywords: ['pdf to markdown', 'pdf to md', 'extract pdf content'],
      },
    },
    {
      slug: 'pdf-to-images',
      name: 'PDF to Image Converter',
      category: 'Image',
      engine: 'pdf-extractor',
      acceptedFormats: ['pdf'],
      outputFormats: ['png', 'jpg'],
      minimumPlan: SubscriptionPlanTier.FREE,
      anonymousEnabled: true,
      costUnits: 1,
      maxFileSizeBytes: BigInt(30 * 1024 * 1024),
      isPublished: true,
      isFeatured: true,
      sortOrder: 23,
      seoMetadata: {
        title: 'PDF to PNG or JPG — High Compatibility Converter',
        description:
          'Render every PDF page as a high-resolution PNG or JPG with broad embedded-font support.',
        keywords: ['pdf to image', 'pdf to png', 'pdf to jpg'],
      },
      configJson: { operation: 'pdf.toImages', processingLocation: 'NATIVE' },
    },
    {
      slug: 'url-to-pdf',
      name: 'URL to PDF Web Capture',
      category: 'Web',
      engine: 'chromium',
      acceptedFormats: ['url'],
      outputFormats: ['pdf'],
      minimumPlan: SubscriptionPlanTier.FREE,
      anonymousEnabled: true,
      costUnits: 1,
      maxFileSizeBytes: BigInt(10 * 1024 * 1024),
      isPublished: true,
      isFeatured: true,
      sortOrder: 22,
      seoMetadata: {
        title: 'URL to PDF Converter — Save Web Pages as Clean PDFs',
        description: 'Capture a public webpage into a PDF using a real headless Chromium browser.',
        keywords: ['url to pdf', 'webpage to pdf', 'html webpage snapshot'],
      },
    },
    {
      slug: 'url-to-docx',
      name: 'URL to Word Converter',
      category: 'Web',
      engine: 'chromium',
      acceptedFormats: ['url'],
      outputFormats: ['docx'],
      minimumPlan: SubscriptionPlanTier.FREE,
      anonymousEnabled: true,
      costUnits: 1,
      maxFileSizeBytes: BigInt(10 * 1024 * 1024),
      isPublished: true,
      isFeatured: false,
      sortOrder: 23,
      seoMetadata: {
        title: 'Convert Webpages to Editable Word Documents (DOCX)',
        description:
          'Save blog posts, documentation, and articles from any URL directly into Microsoft Word format.',
        keywords: ['url to word', 'web to docx', 'article to word'],
      },
    },
    {
      slug: 'html-to-pdf',
      name: 'HTML to PDF Template Engine',
      category: 'Developer',
      engine: 'chromium',
      acceptedFormats: ['html', 'txt'],
      outputFormats: ['pdf'],
      minimumPlan: SubscriptionPlanTier.FREE,
      anonymousEnabled: true,
      costUnits: 1,
      maxFileSizeBytes: BigInt(10 * 1024 * 1024),
      isPublished: true,
      isFeatured: true,
      sortOrder: 24,
      seoMetadata: {
        title: 'HTML to PDF Converter — High Precision Rendering',
        description: 'Render HTML and CSS into a PDF using a headless Chromium browser.',
        keywords: ['html to pdf', 'convert html to pdf', 'pdf template generator'],
      },
    },
    {
      slug: 'markdown-to-pdf',
      name: 'Markdown to PDF Converter',
      category: 'Developer',
      engine: 'pandoc',
      acceptedFormats: ['markdown', 'md'],
      outputFormats: ['pdf'],
      minimumPlan: SubscriptionPlanTier.FREE,
      anonymousEnabled: true,
      costUnits: 1,
      maxFileSizeBytes: BigInt(10 * 1024 * 1024),
      isPublished: true,
      isFeatured: false,
      sortOrder: 25,
      seoMetadata: {
        title: 'Markdown to PDF Converter — GitHub Flavored Markdown',
        description:
          'Format and export Markdown documentation, technical specs, and notes into beautifully styled PDFs.',
        keywords: ['markdown to pdf', 'md to pdf', 'gfm pdf export'],
      },
    },
    {
      slug: 'image-to-pdf',
      name: 'Image to PDF Converter',
      category: 'Image',
      engine: 'image-worker',
      acceptedFormats: ['png', 'jpg', 'jpeg'],
      outputFormats: ['pdf'],
      minimumPlan: SubscriptionPlanTier.FREE,
      anonymousEnabled: true,
      costUnits: 1,
      maxFileSizeBytes: BigInt(10 * 1024 * 1024),
      isPublished: true,
      isFeatured: false,
      sortOrder: 26,
      seoMetadata: {
        title: 'Convert Images to PDF Online (PNG, JPG, JPEG)',
        description: 'Convert a PNG, JPG, or JPEG image into a PDF file.',
        keywords: ['image to pdf', 'jpg to pdf', 'png to pdf'],
      },
    },
    {
      slug: 'document-editor',
      name: 'Online Document Studio',
      category: 'Studio',
      engine: 'docx-generator',
      acceptedFormats: ['md', 'html', 'txt'],
      outputFormats: ['pdf', 'docx', 'html', 'markdown'],
      minimumPlan: SubscriptionPlanTier.FREE,
      anonymousEnabled: true,
      costUnits: 1,
      maxFileSizeBytes: BigInt(10 * 1024 * 1024),
      isPublished: true,
      isFeatured: true,
      sortOrder: 27,
      seoMetadata: {
        title: 'Online Rich Document Studio & Exporter',
        description:
          'Compose, format, and export documents directly to PDF, DOCX, and HTML in a modern rich-text workspace.',
        keywords: ['online document editor', 'rich text editor', 'document studio'],
      },
    },
  ];

  for (const tool of tools) {
    await prisma.tool.upsert({
      where: { slug: tool.slug },
      update: tool,
      create: tool,
    });
  }

  // Every other catalogue tool is seeded from the canonical registry, so the
  // API can execute it and the catalogue and database cannot drift apart.
  const handSeeded = new Set(tools.map((tool) => tool.slug));
  const ENGINE_BY_OPERATION: Record<string, string> = {
    'pptx.toPdf': 'libreoffice',
    'xlsx.toPdf': 'libreoffice',
  };
  const registryTools = listToolDefinitions().filter((tool) => !handSeeded.has(tool.slug));
  for (const [index, definition] of registryTools.entries()) {
    const capability = definition.capability;
    const maxBytes =
      capability.native.maxBytes || capability.node.maxBytes || capability.browser.maxBytes || 25 * 1024 * 1024;
    const engine =
      ENGINE_BY_OPERATION[definition.operation] ||
      (capability.preferred === 'BROWSER' ? 'browser' : 'pdf-ops');
    const row = {
      slug: definition.slug,
      name: definition.title,
      category: definition.category,
      engine,
      acceptedFormats: definition.inputTypes,
      outputFormats: definition.outputTypes,
      minimumPlan: SubscriptionPlanTier.FREE,
      anonymousEnabled: true,
      costUnits: 1,
      maxFileSizeBytes: BigInt(maxBytes),
      isPublished: definition.availability !== 'COMING_SOON',
      isFeatured: false,
      sortOrder: 100 + index,
      seoMetadata: { title: definition.title, description: definition.description },
    };
    await prisma.tool.upsert({ where: { slug: definition.slug }, update: row, create: row });
  }
  console.log(`✅ ${registryTools.length} registry tools seeded.`);

  // The API creates an internal "document-conversion" record for quota
  // accounting when a conversion matches no catalogue tool. Older versions
  // created it as published, which exposed it in the public tool directory.
  await prisma.tool.updateMany({
    where: { slug: 'document-conversion', isPublished: true },
    data: { isPublished: false },
  });

  console.log(`✅ ${tools.length} Launch tools seeded in registry.`);

  // ─── 3. Initial Software & Automation Products ───────────────

  const products = [
    {
      slug: 'apptoolkitlab-desktop-cli',
      name: 'AppToolkitLab CLI Pro Engine',
      tagline: 'High-throughput command-line document conversion & automation tool',
      description:
        'A cross-platform binary CLI for batch converting PDFs, URLs, Markdown, and HTML with hardware acceleration.',
      type: ProductType.SOFTWARE,
      isPublished: true,
      isFeatured: true,
      sortOrder: 1,
      prices: {
        create: [
          {
            currency: CurrencyCode.USD,
            amountMinorUnits: 2900, // $29.00
            provider: PaymentProvider.STRIPE,
          },
          {
            currency: CurrencyCode.INR,
            amountMinorUnits: 249900, // ₹2,499.00
            provider: PaymentProvider.RAZORPAY,
          },
        ],
      },
    },
    {
      slug: 'nextjs-saas-starter-kit',
      name: 'Enterprise Next.js SaaS Boilerplate',
      tagline: 'Production-ready Next.js 16 + NestJS + Stripe + Razorpay boilerplate',
      description:
        'Complete full-stack starter kit with authentication, dual payment routing, rate limiting, and PostgreSQL integration.',
      type: ProductType.SOFTWARE,
      isPublished: true,
      isFeatured: true,
      sortOrder: 2,
      prices: {
        create: [
          {
            currency: CurrencyCode.USD,
            amountMinorUnits: 4900, // $49.00
            provider: PaymentProvider.STRIPE,
          },
          {
            currency: CurrencyCode.INR,
            amountMinorUnits: 399900, // ₹3,999.00
            provider: PaymentProvider.RAZORPAY,
          },
        ],
      },
    },
  ];

  for (const prod of products) {
    const existing = await prisma.product.findUnique({ where: { slug: prod.slug } });
    if (!existing) {
      await prisma.product.create({
        data: prod,
      });
    }
  }

  console.log('✅ Initial software marketplace products seeded.');

  const blogStudio = await prisma.product.upsert({
    where: { slug: 'blog-studio-addon' },
    update: {
      name: 'Blog Studio',
      tagline: 'Research, generate, edit, and export high-quality articles',
      isPublished: true,
    },
    create: {
      slug: 'blog-studio-addon',
      name: 'Blog Studio',
      tagline: 'Research, generate, edit, and export high-quality articles',
      description:
        'A native AppToolkitLab SaaS workspace for staged AI research, article generation, SEO editing, usage tracking, and multi-format export.',
      type: ProductType.SAAS,
      isPublished: true,
      isFeatured: true,
      sortOrder: 10,
      metadataJson: { blogLimit: 40, creditLimit: 800, hostedCredentials: 'managed' },
    },
  });

  const blogDesktop = await prisma.product.upsert({
    where: { slug: 'blog-studio-desktop-windows' },
    // Not published here: `release:publish --publish` lists it once an installer
    // exists (checkout refuses products without a release). Re-seeding must not
    // unlist a product that is already on sale.
    update: { name: 'Blog Studio Desktop' },
    create: {
      slug: 'blog-studio-desktop-windows',
      name: 'Blog Studio Desktop',
      tagline: 'Standalone Windows article studio with your own AI provider key',
      description:
        'Windows x64 desktop edition with perpetual access to the purchased version, two machine activations, and twelve months of updates and support.',
      type: ProductType.SOFTWARE,
      isPublished: false,
      isFeatured: false,
      sortOrder: 11,
      metadataJson: { platform: 'windows-x64', maxActivations: 2, updatesMonths: 12 },
    },
  });

  for (const price of [
    {
      productId: blogStudio.id,
      currency: CurrencyCode.USD,
      amountMinorUnits: 1900,
      provider: PaymentProvider.STRIPE,
      providerPriceId: process.env.STRIPE_BLOG_STUDIO_PRICE_ID || null,
      billingType: BillingType.RECURRING,
      billingInterval: BillingInterval.MONTH,
    },
    {
      productId: blogStudio.id,
      currency: CurrencyCode.INR,
      amountMinorUnits: 159900,
      provider: PaymentProvider.RAZORPAY,
      providerPriceId: process.env.RAZORPAY_BLOG_STUDIO_PLAN_ID || null,
      billingType: BillingType.RECURRING,
      billingInterval: BillingInterval.MONTH,
    },
    {
      productId: blogDesktop.id,
      currency: CurrencyCode.USD,
      amountMinorUnits: 9900,
      provider: PaymentProvider.STRIPE,
      billingType: BillingType.ONE_TIME,
      billingInterval: null,
    },
    {
      productId: blogDesktop.id,
      currency: CurrencyCode.INR,
      amountMinorUnits: 829900,
      provider: PaymentProvider.RAZORPAY,
      billingType: BillingType.ONE_TIME,
      billingInterval: null,
    },
  ]) {
    await prisma.price.upsert({
      where: { productId_currency: { productId: price.productId, currency: price.currency } },
      update: price,
      create: price,
    });
  }

  // ─── Invoice Studio + Inventory (generic SaaS plans) ─────────
  // Limits: -1 = unlimited; a missing metric = not included. Prices are
  // placeholders for the owner to set. Plans are created once and never
  // overwritten, so prices or limits edited later are kept on re-seed.
  const invoiceStudio = await prisma.product.upsert({
    where: { slug: 'invoice-studio' },
    update: {},
    create: {
      slug: 'invoice-studio',
      name: 'Invoice Studio',
      tagline: 'Invoices in any language, with inventory built in',
      description:
        'Create GST and VAT-compliant invoices, quotations and credit notes in any language, and keep stock, suppliers and purchase orders in sync automatically.',
      type: ProductType.SAAS,
      isPublished: true,
      isFeatured: true,
      sortOrder: 12,
    },
  });
  const invoicePlans = [
    {
      key: 'free',
      name: 'Free',
      description: 'For freelancers and very small shops.',
      sortOrder: 0,
      isFree: true,
      limitsJson: { invoicesPerMonth: 20, businesses: 1, items: 100, warehouses: 1, seats: 1 },
      featuresJson: [],
      prices: [],
    },
    {
      key: 'pro',
      name: 'Pro',
      description: 'Unlimited invoices, purchasing and recurring billing.',
      sortOrder: 1,
      isFree: false,
      limitsJson: { invoicesPerMonth: -1, businesses: 2, items: 5000, warehouses: 3, seats: 3 },
      featuresJson: ['purchasing', 'recurring', 'remove_branding'],
      prices: [
        { currency: CurrencyCode.USD, interval: BillingInterval.MONTH, amountMinorUnits: 1200, provider: PaymentProvider.STRIPE },
        { currency: CurrencyCode.USD, interval: BillingInterval.YEAR, amountMinorUnits: 12000, provider: PaymentProvider.STRIPE },
        { currency: CurrencyCode.INR, interval: BillingInterval.MONTH, amountMinorUnits: 79900, provider: PaymentProvider.RAZORPAY },
        { currency: CurrencyCode.INR, interval: BillingInterval.YEAR, amountMinorUnits: 799000, provider: PaymentProvider.RAZORPAY },
      ],
    },
    {
      key: 'business',
      name: 'Business',
      description: 'Multiple branches, unlimited stock locations and larger teams.',
      sortOrder: 2,
      isFree: false,
      limitsJson: { invoicesPerMonth: -1, businesses: 10, items: -1, warehouses: -1, seats: 10 },
      featuresJson: ['purchasing', 'recurring', 'remove_branding'],
      prices: [
        { currency: CurrencyCode.USD, interval: BillingInterval.MONTH, amountMinorUnits: 2900, provider: PaymentProvider.STRIPE },
        { currency: CurrencyCode.USD, interval: BillingInterval.YEAR, amountMinorUnits: 29000, provider: PaymentProvider.STRIPE },
        { currency: CurrencyCode.INR, interval: BillingInterval.MONTH, amountMinorUnits: 219900, provider: PaymentProvider.RAZORPAY },
        { currency: CurrencyCode.INR, interval: BillingInterval.YEAR, amountMinorUnits: 2199000, provider: PaymentProvider.RAZORPAY },
      ],
    },
  ];
  for (const { prices, ...plan } of invoicePlans) {
    const existing = await prisma.saasPlan.findUnique({
      where: { productId_key: { productId: invoiceStudio.id, key: plan.key } },
    });
    if (existing) continue;
    await prisma.saasPlan.create({
      data: { ...plan, productId: invoiceStudio.id, prices: { create: prices } },
    });
  }
  console.log('✅ Invoice Studio plans seeded.');

  const configuredChatModel = process.env.AI_CHAT_MODEL || 'gpt-6-luna';
  const currentModelPrices = [
    { model: 'gpt-6-luna', input: 0.1, output: 0.5 },
    { model: 'gpt-6-sol', input: 2, output: 10 },
    { model: 'gpt-6-astra', input: 10, output: 50 },
  ];
  if (!currentModelPrices.some((price) => price.model === configuredChatModel)) {
    currentModelPrices.push({ model: configuredChatModel, input: 0.5, output: 2 });
  }
  for (const price of currentModelPrices) {
    await prisma.aiModelPrice.upsert({
      where: {
        provider_model_version: {
          provider: 'openai-compatible',
          model: price.model,
          version: 1,
        },
      },
      update: {
        inputPerMillionUsd: price.input,
        outputPerMillionUsd: price.output,
      },
      create: {
        provider: 'openai-compatible',
        model: price.model,
        version: 1,
        inputPerMillionUsd: price.input,
        outputPerMillionUsd: price.output,
        imageUsd: 0.04,
        effectiveFrom: new Date('2026-01-01T00:00:00.000Z'),
      },
    });
  }

  console.log('✅ Blog Studio SaaS, desktop catalog entries, and model pricing seeded.');
  console.log('🎉 Seeding completed successfully.');
}

main()
  .catch((e) => {
    console.error('❌ Seeding error:', e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
