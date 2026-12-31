import dbClient from '@/lib/dbClient';
import { listForSitemap } from '@/lib/secondHand/listings';
import { GetServerSideProps } from 'next';
import { INDEXABLE_LOCALES } from '@/pages/lib/constants';
import { getCanonicalUrl } from '@/pages/lib/seo';

function generateSiteMap(
  products: { id: string; slug: string | null; updatedAt: Date }[],
  categories: { id: string; slug: string | null; updatedAt: Date }[],
  secondHandListings: { slug: string; updatedAt: Date | string }[],
) {
  return `<?xml version="1.0" encoding="UTF-8"?>
   <urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
     <!-- Static Pages -->
     ${INDEXABLE_LOCALES.map((locale) => {
       return `
     <url>
       <loc>${getCanonicalUrl(locale, '')}</loc>
       <changefreq>daily</changefreq>
       <priority>1.0</priority>
     </url>
`;
     }).join('')}

     <!-- Sale page -->
     ${INDEXABLE_LOCALES.map((locale) => {
       return `
     <url>
       <loc>${getCanonicalUrl(locale, 'sale')}</loc>
       <changefreq>daily</changefreq>
       <priority>0.8</priority>
     </url>
`;
     }).join('')}

     <!-- Second-hand page -->
     ${INDEXABLE_LOCALES.map((locale) => {
       return `
     <url>
       <loc>${getCanonicalUrl(locale, 'second-hand')}</loc>
       <changefreq>daily</changefreq>
       <priority>0.8</priority>
     </url>
`;
     }).join('')}

     <!-- Category Product Landing Pages -->
     ${categories
       .map(({ slug, updatedAt }) => {
         return INDEXABLE_LOCALES.map((locale) => {
           return `
       <url>
           <loc>${getCanonicalUrl(locale, `product-category/${slug}`)}</loc>
           <lastmod>${updatedAt.toISOString()}</lastmod>
           <changefreq>daily</changefreq>
           <priority>0.8</priority>
       </url>`;
         }).join('');
       })
       .join('')}

     <!-- Products -->
     ${products
       .filter(({ slug }) => slug != null)
       .map(({ slug, updatedAt }) => {
         return INDEXABLE_LOCALES.map((locale) => {
           return `
        <url>
            <loc>${getCanonicalUrl(locale, `product/${slug}`)}</loc>
            <lastmod>${updatedAt.toISOString()}</lastmod>
            <changefreq>daily</changefreq>
            <priority>0.9</priority>
        </url>`;
         }).join('');
       })
       .join('')}

     <!-- Second-hand listings -->
     ${secondHandListings
       .filter(({ slug }) => slug != null)
       .map(({ slug, updatedAt }) => {
         const lastmod =
           updatedAt instanceof Date
             ? updatedAt.toISOString()
             : new Date(updatedAt).toISOString();
         return INDEXABLE_LOCALES.map((locale) => {
           return `
        <url>
            <loc>${getCanonicalUrl(locale, `second-hand/${slug}`)}</loc>
            <lastmod>${lastmod}</lastmod>
            <changefreq>daily</changefreq>
            <priority>0.9</priority>
        </url>`;
         }).join('');
       })
       .join('')}
 
   </urlset>
 `;
}

export const getServerSideProps: GetServerSideProps = async ({ res }) => {
  const products = await dbClient.product.findMany({
    where: { deletedAt: null },
    select: {
      id: true,
      slug: true,
      updatedAt: true,
    },
  });

  const categories = await dbClient.category.findMany({
    where: { deletedAt: null },
    select: {
      id: true,
      slug: true,
      updatedAt: true,
    },
  });

  const secondHandListings = await listForSitemap();

  const sitemap = generateSiteMap(products, categories, secondHandListings);

  res.setHeader('Content-Type', 'text/xml');
  res.setHeader(
    'Cache-Control',
    'public, s-maxage=86400, stale-while-revalidate=59',
  );
  // send the XML to the browser
  res.write(sitemap);
  res.end();

  return {
    props: {},
  };
};

export default function SiteMap(): null {
  // required by Next.js but never rendered (response handled in getServerSideProps).
  return null;
}
