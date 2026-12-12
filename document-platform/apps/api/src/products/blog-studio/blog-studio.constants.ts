import { queueConfiguration } from '@docconv/shared-types';

export const blogGenerationQueue = queueConfiguration('blog-studio-generation');
export const blogScrapeQueue = queueConfiguration('blog-scrape');
export const BLOG_STUDIO_QUEUE = blogGenerationQueue.name;
